/**
 * Wave 10.1 — Hourly onchain-vs-Postgres solvency & reserve check.
 *
 * Compares live CHIPS balances and onchain accounting buckets on `ACTIVE_CHAIN`
 * against `public.solvency_snapshot()` in Postgres and emits a critical
 * `P0_SOLVENCY_DRIFT` alert via `src/opsAlert.ts` on any shortfall.
 */

import { createPublicClient, http, isAddress } from 'viem';
import { ACTIVE_CHAIN, ACTIVE_CHAIN_ID, verifyRpcUrl } from '../lib/chains';
import { CHIPS_ERC20_ABI } from '../lib/chips';
import { emitOpsAlert } from './opsAlert';
import type { RpcInvoker } from './reconciler';

const E18 = BigInt('1000000000000000000');

const ARENA_VAULT_SOLVENCY_ABI = [
  { type: 'function', name: 'accruedRake', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
] as const;

const CLAN_CLAIM_SOLVENCY_ABI = [
  { type: 'function', name: 'totalActiveWarEscrow', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'totalClanTreasury', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'totalSettledWarClaimPool', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'vaultReserveBalance', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
] as const;

const MISSION_SOLVENCY_ABI = [
  { type: 'function', name: 'minReserve', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
] as const;

function wholeToWei(v: unknown): bigint {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n) || n <= 0) return BigInt(0);
  return BigInt(Math.floor(n)) * E18;
}

export interface SolvencyCheckResult {
  ok: boolean;
  skipped?: boolean;
  drifts: string[];
}

export async function runHourlySolvencyCheck(
  env: Record<string, string | undefined>,
  rpcCaller: RpcInvoker,
): Promise<SolvencyCheckResult> {
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const chipsAddr = env.NEXT_PUBLIC_CHIPS_ADDRESS || process.env.NEXT_PUBLIC_CHIPS_ADDRESS;

  if (!supabaseUrl || !serviceKey || !chipsAddr || !isAddress(chipsAddr)) {
    return { ok: true, skipped: true, drifts: [] };
  }

  const snapRes = await rpcCaller(supabaseUrl, serviceKey, 'solvency_snapshot');
  if (!snapRes.ok) {
    await emitOpsAlert(env, {
      severity: 'warning',
      scope: 'solvency_check',
      detailKey: 'snapshot_rpc_failed',
      title: 'Solvency snapshot RPC failed',
      message: `solvency_snapshot() returned HTTP ${snapRes.status}`,
      metadata: { detail: snapRes.text.slice(0, 200) },
    });
    return { ok: false, drifts: ['snapshot_rpc_failed'] };
  }

  let snap: Record<string, unknown> = {};
  try {
    snap = JSON.parse(snapRes.text) as Record<string, unknown>;
  } catch {
    return { ok: false, drifts: ['invalid_snapshot_json'] };
  }

  const rpcUrl = verifyRpcUrl(ACTIVE_CHAIN_ID) || undefined;
  const client = createPublicClient({ chain: ACTIVE_CHAIN, transport: http(rpcUrl) });
  const chips = chipsAddr as `0x${string}`;
  const drifts: string[] = [];

  const readChipsBal = async (addr: `0x${string}`): Promise<bigint> =>
    client.readContract({
      address: chips,
      abi: CHIPS_ERC20_ABI,
      functionName: 'balanceOf',
      args: [addr],
    });

  // 1. ArenaVault solvency
  const vaultAddr = env.NEXT_PUBLIC_ARENA_VAULT_ADDRESS || process.env.NEXT_PUBLIC_ARENA_VAULT_ADDRESS;
  if (vaultAddr && isAddress(vaultAddr)) {
    try {
      const [bal, accruedRake] = await Promise.all([
        readChipsBal(vaultAddr),
        client.readContract({ address: vaultAddr, abi: ARENA_VAULT_SOLVENCY_ABI, functionName: 'accruedRake' }),
      ]);
      const pgLiab = wholeToWei(snap.arena_vault_liabilities);
      const required = accruedRake + pgLiab;
      if (bal < required) {
        drifts.push(`ArenaVault shortfall: onchain=${bal} < required=${required} (rake=${accruedRake}, pg=${pgLiab})`);
      }
    } catch (err) {
      drifts.push(`ArenaVault read error: ${(err as Error).message}`);
    }
  }

  // 2. ClanClaim bucket isolation & Postgres parity
  const clanAddr = env.NEXT_PUBLIC_CLAN_CLAIM_ADDRESS || process.env.NEXT_PUBLIC_CLAN_CLAIM_ADDRESS;
  if (clanAddr && isAddress(clanAddr)) {
    try {
      const [bal, escrow, treasury, claimPool, reserve] = await Promise.all([
        readChipsBal(clanAddr),
        client.readContract({ address: clanAddr, abi: CLAN_CLAIM_SOLVENCY_ABI, functionName: 'totalActiveWarEscrow' }),
        client.readContract({ address: clanAddr, abi: CLAN_CLAIM_SOLVENCY_ABI, functionName: 'totalClanTreasury' }),
        client.readContract({ address: clanAddr, abi: CLAN_CLAIM_SOLVENCY_ABI, functionName: 'totalSettledWarClaimPool' }),
        client.readContract({ address: clanAddr, abi: CLAN_CLAIM_SOLVENCY_ABI, functionName: 'vaultReserveBalance' }),
      ]);
      const sumBuckets = escrow + treasury + claimPool + reserve;
      if (bal < sumBuckets) {
        drifts.push(`ClanClaim bucket shortfall: onchain=${bal} < buckets=${sumBuckets}`);
      }
      const pgTreasury = wholeToWei(snap.clan_treasury_sum);
      if (treasury < pgTreasury) {
        drifts.push(`ClanClaim treasury drift: onchain=${treasury} < pg=${pgTreasury}`);
      }
    } catch (err) {
      drifts.push(`ClanClaim read error: ${(err as Error).message}`);
    }
  }

  // 3. MissionSystem reserve floor
  const missionAddr = env.NEXT_PUBLIC_MISSION_SYSTEM_ADDRESS || process.env.NEXT_PUBLIC_MISSION_SYSTEM_ADDRESS;
  if (missionAddr && isAddress(missionAddr)) {
    try {
      const [bal, minReserve] = await Promise.all([
        readChipsBal(missionAddr),
        client.readContract({ address: missionAddr, abi: MISSION_SOLVENCY_ABI, functionName: 'minReserve' }),
      ]);
      if (bal < minReserve) {
        drifts.push(`MissionSystem below minReserve: onchain=${bal} < minReserve=${minReserve}`);
      }
    } catch (err) {
      drifts.push(`MissionSystem read error: ${(err as Error).message}`);
    }
  }

  if (drifts.length > 0) {
    await emitOpsAlert(env, {
      severity: 'critical',
      scope: 'P0_SOLVENCY_DRIFT',
      detailKey: 'hourly_solvency',
      title: 'Onchain vs Postgres solvency drift detected',
      message: drifts.join(' | '),
      metadata: { chainId: ACTIVE_CHAIN_ID, driftCount: drifts.length },
    });
    return { ok: false, drifts };
  }

  return { ok: true, drifts: [] };
}
