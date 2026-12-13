/**
 * Full On-Chain Parity Builders & API Actions (`apps/mobile/src/wallet/onchainActions.ts`).
 *
 * Implements Locked Decision #4: Base Sepolia (`84532`) parity across:
 *   1. CHIPS MatchPool (`approve`, `joinPool`, `claimMatch`, `refundJoin`)
 *   2. ArenaVault (`depositVault`, `claimReward`, `claimBatch`)
 *   3. Merkle & Mission Claims (`MissionSystem.claimMission`, `MissionClaim.claim`,
 *      `SeasonClaim.claim`, `LegacyClaim.claim`, `ClaimHub.claimMany`)
 *   4. Clans (`depositWarStake`, `fundTreasury`, `settleWar`)
 *   5. Spectator Betting (parimutuel window check + `/api/spectator-bets` placement)
 *   6. Marketplace (CHIPS signed `purchaseIntent` + on-chain USDC / ETH settlement)
 */

import { encodeFunctionData, parseEther, parseUnits, type Address, type Hex } from 'viem';
import {
  ARENA_VAULT_ABI,
  CHIPS_ERC20_ABI,
  CLAIM_HUB_ABI,
  CLAN_CLAIM_DEPOSIT_ABI,
  LEGACY_CLAIM_ABI,
  MATCH_POOL_ABI,
  SEASON_CLAIM_ABI,
  arenaVaultAddress,
  chipsAddress,
  claimHubAddress,
  clanClaimAddress,
  derivePoolId,
  legacyClaimAddress,
  matchPoolAddress,
  seasonClaimAddress,
} from '@3077/web3/chips';
import { ACTIVE_CHAIN_ID } from '@3077/web3/chains';
import { usdcAddress } from '@3077/web3/marketplacePrices';
import { MISSION_SYSTEM_ABI, missionSystemAddress } from '@3077/web3/missionSystem';
import {
  MISSION_CLAIM_ABI,
  missionClaimAddress,
  type MissionVoucher,
} from '@3077/web3/missionVoucher';
import { DATA_SUFFIX } from '@3077/web3/builderCode';
import { buildPurchaseIntentMessage } from '@3077/protocol/purchaseIntent';
import type { IssuedVaultVoucher } from '@3077/protocol/arena/types';
import { buildMobileApiHeaders, resolveApiBaseUrl } from './mobileApiHeaders';

export interface PreparedContractTx {
  to: Address;
  data: Hex;
  value: bigint;
  chainId: number;
  summary: string;
}

function requireTargetAddress(addr: Address | undefined, label: string): Address {
  if (!addr) {
    throw new Error(`${label} contract address is not configured for chain ${ACTIVE_CHAIN_ID}`);
  }
  return addr;
}

function withBuilderTag(calldata: Hex): Hex {
  if (!DATA_SUFFIX) return calldata;
  return `${calldata}${DATA_SUFFIX.slice(2)}` as Hex;
}

// ─── 1. CHIPS ERC-20 & MatchPool ────────────────────────────────────────────

export function buildApproveChipsCall(params: {
  spender: Address;
  wholeChips: number;
  targetOverride?: Address;
}): PreparedContractTx {
  const to = params.targetOverride ?? requireTargetAddress(chipsAddress(), 'CHIPS');
  const amountWei = parseUnits(String(Math.max(0, Math.floor(params.wholeChips))), 18);
  const raw = encodeFunctionData({
    abi: CHIPS_ERC20_ABI,
    functionName: 'approve',
    args: [params.spender, amountWei],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: `Approve ${params.wholeChips} CHIPS`,
  };
}

export function buildJoinPoolCall(params: {
  matchId: string;
  roomCode: string;
  poolAddressOverride?: Address;
}): PreparedContractTx {
  const to = params.poolAddressOverride ?? requireTargetAddress(matchPoolAddress(), 'MatchPool');
  const poolId = derivePoolId({
    chainId: ACTIVE_CHAIN_ID,
    matchId: params.matchId,
    roomCode: params.roomCode,
  });
  const raw = encodeFunctionData({
    abi: MATCH_POOL_ABI,
    functionName: 'joinPool',
    args: [poolId],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: `Join CHIPS Pool (${params.roomCode})`,
  };
}

export function buildClaimMatchPoolCall(params: {
  poolId: Hex;
  poolAddressOverride?: Address;
}): PreparedContractTx {
  const to = params.poolAddressOverride ?? requireTargetAddress(matchPoolAddress(), 'MatchPool');
  const raw = encodeFunctionData({
    abi: MATCH_POOL_ABI,
    functionName: 'claimMatch',
    args: [params.poolId],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: 'Claim MatchPool Prize',
  };
}

export function buildRefundJoinPoolCall(params: {
  poolId: Hex;
  poolAddressOverride?: Address;
}): PreparedContractTx {
  const to = params.poolAddressOverride ?? requireTargetAddress(matchPoolAddress(), 'MatchPool');
  const raw = encodeFunctionData({
    abi: MATCH_POOL_ABI,
    functionName: 'refundJoin',
    args: [params.poolId],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: 'Refund Unstarted Pool Stake',
  };
}

// ─── 2. ArenaVault ──────────────────────────────────────────────────────────

export function buildDepositArenaVaultCall(params: {
  wholeChips: number;
  vaultAddressOverride?: Address;
}): PreparedContractTx {
  const to = params.vaultAddressOverride ?? requireTargetAddress(arenaVaultAddress(), 'ArenaVault');
  const amountWei = parseUnits(String(Math.max(1, Math.floor(params.wholeChips))), 18);
  const raw = encodeFunctionData({
    abi: ARENA_VAULT_ABI,
    functionName: 'depositVault',
    args: [amountWei],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: `Deposit ${params.wholeChips} CHIPS into ArenaVault`,
  };
}

export function buildClaimArenaVaultRewardCall(params: {
  issued: IssuedVaultVoucher;
  vaultAddressOverride?: Address;
}): PreparedContractTx {
  const to = params.vaultAddressOverride ?? requireTargetAddress(arenaVaultAddress(), 'ArenaVault');
  const v = params.issued.voucher;
  const raw = encodeFunctionData({
    abi: ARENA_VAULT_ABI,
    functionName: 'claimReward',
    args: [
      {
        claimId: v.claimId as Hex,
        recipient: v.recipient as Address,
        amount: BigInt(v.amount),
        claimType: v.claimType,
        nonce: BigInt(v.nonce),
        deadline: BigInt(v.deadline),
      },
      params.issued.signature as Hex,
    ],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: 'Claim ArenaVault Reward',
  };
}

export function buildClaimArenaVaultBatchCall(params: {
  items: readonly IssuedVaultVoucher[];
  vaultAddressOverride?: Address;
}): PreparedContractTx {
  const to = params.vaultAddressOverride ?? requireTargetAddress(arenaVaultAddress(), 'ArenaVault');
  const raw = encodeFunctionData({
    abi: ARENA_VAULT_ABI,
    functionName: 'claimBatch',
    args: [
      params.items.map((item) => ({
        claimId: item.voucher.claimId as Hex,
        recipient: item.voucher.recipient as Address,
        amount: BigInt(item.voucher.amount),
        claimType: item.voucher.claimType,
        nonce: BigInt(item.voucher.nonce),
        deadline: BigInt(item.voucher.deadline),
      })),
      params.items.map((item) => item.signature as Hex),
    ],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: `Batch Claim ${params.items.length} ArenaVault Rewards`,
  };
}

// ─── 3. Merkle, MissionSystem, MissionClaim & ClaimHub ──────────────────────

export function buildClaimMissionSystemCall(params: {
  missionIdBytes32: Hex;
  targetOverride?: Address;
}): PreparedContractTx {
  const to =
    params.targetOverride ??
    requireTargetAddress(missionSystemAddress() as Address | undefined, 'MissionSystem');
  const raw = encodeFunctionData({
    abi: MISSION_SYSTEM_ABI,
    functionName: 'claimMission',
    args: [params.missionIdBytes32],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: 'Claim Mission CHIPS Reward',
  };
}

export function buildClaimMissionVoucherCall(params: {
  voucher: MissionVoucher;
  signature: Hex;
  targetOverride?: Address;
}): PreparedContractTx {
  const to =
    params.targetOverride ??
    requireTargetAddress(missionClaimAddress() as Address | undefined, 'MissionClaim');
  const v = params.voucher;
  const raw = encodeFunctionData({
    abi: MISSION_CLAIM_ABI,
    functionName: 'claim',
    args: [v.wallet, v.missionId, v.amount, v.periodId, v.deadline, v.nonce, params.signature],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: 'Redeem Signed Mission Voucher',
  };
}

export function buildClaimSeasonMerkleCall(params: {
  epoch: bigint;
  amountWei: bigint;
  proof: readonly Hex[];
  targetOverride?: Address;
}): PreparedContractTx {
  const to = params.targetOverride ?? requireTargetAddress(seasonClaimAddress(), 'SeasonClaim');
  const raw = encodeFunctionData({
    abi: SEASON_CLAIM_ABI,
    functionName: 'claim',
    args: [params.epoch, params.amountWei, [...params.proof]],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: `Claim Season ${params.epoch.toString()} Merkle Reward`,
  };
}

export function buildClaimLegacyMerkleCall(params: {
  chipsAmountWei: bigint;
  proof: readonly Hex[];
  targetOverride?: Address;
}): PreparedContractTx {
  const to = params.targetOverride ?? requireTargetAddress(legacyClaimAddress(), 'LegacyClaim');
  const raw = encodeFunctionData({
    abi: LEGACY_CLAIM_ABI,
    functionName: 'claim',
    args: [params.chipsAmountWei, [...params.proof]],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: 'Claim Legacy Snapshot CHIPS',
  };
}

export function buildClaimHubManyCall(params: {
  poolIds: readonly Hex[];
  targetOverride?: Address;
}): PreparedContractTx {
  const to = params.targetOverride ?? requireTargetAddress(claimHubAddress(), 'ClaimHub');
  const raw = encodeFunctionData({
    abi: CLAIM_HUB_ABI,
    functionName: 'claimMany',
    args: [[...params.poolIds]],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: `Claim ${params.poolIds.length} Match Pools via ClaimHub`,
  };
}

// ─── 4. Clans (War Stake, Treasury Funding & War Settlement) ────────────────

export function buildDepositClanWarStakeCall(params: {
  warId: Hex;
  clanId: Hex;
  wholeChips: number;
  targetOverride?: Address;
}): PreparedContractTx {
  const to = params.targetOverride ?? requireTargetAddress(clanClaimAddress(), 'ClanClaim');
  const amountWei = parseUnits(String(Math.max(1, Math.floor(params.wholeChips))), 18);
  const raw = encodeFunctionData({
    abi: CLAN_CLAIM_DEPOSIT_ABI,
    functionName: 'depositWarStake',
    args: [params.warId, params.clanId, amountWei],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: `Stake ${params.wholeChips} CHIPS for Clan War`,
  };
}

export function buildFundClanTreasuryCall(params: {
  clanId: Hex;
  wholeChips: number;
  targetOverride?: Address;
}): PreparedContractTx {
  const to = params.targetOverride ?? requireTargetAddress(clanClaimAddress(), 'ClanClaim');
  const amountWei = parseUnits(String(Math.max(1, Math.floor(params.wholeChips))), 18);
  const raw = encodeFunctionData({
    abi: CLAN_CLAIM_DEPOSIT_ABI,
    functionName: 'fundTreasury',
    args: [params.clanId, amountWei],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: `Fund Clan Treasury with ${params.wholeChips} CHIPS`,
  };
}

export function buildSettleClanWarCall(params: {
  warId: Hex;
  winningClanId: Hex;
  protocolRakeWei: bigint;
  winningTreasuryCutWei: bigint;
  targetOverride?: Address;
}): PreparedContractTx {
  const to = params.targetOverride ?? requireTargetAddress(clanClaimAddress(), 'ClanClaim');
  const raw = encodeFunctionData({
    abi: CLAN_CLAIM_DEPOSIT_ABI,
    functionName: 'settleWar',
    args: [
      params.warId,
      params.winningClanId,
      params.protocolRakeWei,
      params.winningTreasuryCutWei,
    ],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: 'Settle Clan War Payouts',
  };
}

// ─── 5. Spectator Betting (Parimutuel Window + API Placement) ───────────────

export function isSpectatorBetWindowOpen(
  deadlineAtMs: number | null | undefined,
  serverNowMs: number = Date.now(),
): boolean {
  if (typeof deadlineAtMs !== 'number' || !Number.isFinite(deadlineAtMs)) {
    return false;
  }
  return deadlineAtMs - serverNowMs > 500;
}

export async function placeMobileSpectatorBet(params: {
  appToken: string;
  matchId: string;
  roomCode: string;
  predictedColor: 'green' | 'yellow' | 'blue' | 'red';
  wagerChips: number;
  idempotencyKey?: string;
}): Promise<{ ok: boolean; betId?: string; error?: string }> {
  const baseUrl = resolveApiBaseUrl();
  const requestId = params.idempotencyKey ?? globalThis.crypto.randomUUID();
  const res = await fetch(`${baseUrl}/api/spectator-bets`, {
    method: 'POST',
    headers: buildMobileApiHeaders(params.appToken),
    body: JSON.stringify({
      matchId: params.matchId,
      roomCode: params.roomCode,
      predictedWinner: params.predictedColor,
      amount: Math.max(1, Math.floor(params.wagerChips)),
      idempotencyKey: requestId,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    betId?: string;
    id?: string;
    error?: string;
  };
  if (!res.ok) {
    return { ok: false, error: json.error || `Bet failed (${res.status})` };
  }
  return { ok: true, betId: json.betId ?? json.id };
}

// ─── 6. Marketplace (Signed CHIPS Purchase Intent + USDC / ETH Settlement) ─

export function buildMarketplacePaymentCall(params: {
  currency: 'CHIPS' | 'USDC' | 'ETH';
  treasuryRecipient: Address;
  amountHuman: string;
  chipsTokenOverride?: Address;
  usdcTokenOverride?: Address;
}): PreparedContractTx {
  if (params.currency === 'ETH') {
    const value = parseEther(params.amountHuman);
    return {
      to: params.treasuryRecipient,
      data: '0x',
      value,
      chainId: ACTIVE_CHAIN_ID,
      summary: `Pay ${params.amountHuman} ETH for Marketplace Item`,
    };
  }

  if (params.currency === 'USDC') {
    const to = params.usdcTokenOverride ?? (usdcAddress() as Address);
    const units = parseUnits(params.amountHuman, 6);
    const raw = encodeFunctionData({
      abi: CHIPS_ERC20_ABI,
      functionName: 'transfer',
      args: [params.treasuryRecipient, units],
    });
    return {
      to,
      data: withBuilderTag(raw),
      value: BigInt(0),
      chainId: ACTIVE_CHAIN_ID,
      summary: `Pay ${params.amountHuman} USDC for Marketplace Item`,
    };
  }

  const to = params.chipsTokenOverride ?? requireTargetAddress(chipsAddress(), 'CHIPS');
  const units = parseUnits(params.amountHuman, 18);
  const raw = encodeFunctionData({
    abi: CHIPS_ERC20_ABI,
    functionName: 'transfer',
    args: [params.treasuryRecipient, units],
  });
  return {
    to,
    data: withBuilderTag(raw),
    value: BigInt(0),
    chainId: ACTIVE_CHAIN_ID,
    summary: `Pay ${params.amountHuman} CHIPS for Marketplace Item`,
  };
}

export async function submitMobileChipsPurchaseIntent(params: {
  appToken: string;
  buyer: Address;
  itemIds: string[];
  totalChips: number;
  signMessage: (message: string) => Promise<Hex>;
}): Promise<{ ok: boolean; error?: string }> {
  const requestId = globalThis.crypto.randomUUID();
  const issuedAt = new Date().toISOString();
  const message = buildPurchaseIntentMessage({
    buyer: params.buyer,
    itemIds: params.itemIds,
    totalChips: params.totalChips,
    requestId,
    issuedAt,
  });
  const signature = await params.signMessage(message);

  const baseUrl = resolveApiBaseUrl();
  const res = await fetch(`${baseUrl}/api/marketplace/purchase`, {
    method: 'POST',
    headers: buildMobileApiHeaders(params.appToken),
    body: JSON.stringify({
      buyer: params.buyer,
      itemIds: params.itemIds,
      totalChips: params.totalChips,
      requestId,
      issuedAt,
      signature,
    }),
  });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok) {
    return { ok: false, error: json.error || `Purchase failed (${res.status})` };
  }
  return { ok: true };
}
