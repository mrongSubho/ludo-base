/**
 * `@3077/mobile` Workspace & Polyfill Smoke Test Suite (`apps/mobile/src/__tests__/mobile-smoke.test.ts`).
 *
 * Verifies Phase 4 exit criteria:
 *  1. `@3077/engine` deterministic layout, hop cadence, stack clusters, Snakes Bézier & TactileGestureController
 *  2. `@3077/tokens` deployment palettes & dice breakout physics
 *  3. `@3077/protocol` (`zod` v4, `ConfigBuckets[1005]` version gate, purchase intent signing payload)
 *  4. `@3077/web3` (`viem` + `ox` + `txSimulator` pre-flight decoding + Base Sepolia `84532` calldata builders)
 *  5. `@3077/client` (`configurePlatformAdapters` + `walletMode` registry + `RoomClient` iOS/Android handshake)
 *  6. Universal Dual-Modal Wallet Guard (`ingame` requires biometric unlock; `external` NEVER prompts Ludo biometrics)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { keccak256, toBytes } from 'viem';
import { assignCornersForShape } from '@3077/engine/boardLayout';
import { computeSnakesCubicBezier, SNAKES_ALL_LINKS } from '@3077/engine/engine/snakes';
import { computeHopCadence, computeYardSlotCoord } from '@3077/engine/tokenMovement';
import { computeStackPlacement } from '@3077/engine/stackLayout';
import { TactileGestureController } from '@3077/engine/tactilePress';
import { DEPLOY_THEMES } from '@3077/tokens/deployThemeTokens';
import { computeBreakoutTrajectory } from '@3077/tokens/diceVisuals';
import { DEFAULT_CONFIG_BUCKETS } from '@3077/protocol/configTypes';
import { isClientVersionSupported } from '@3077/protocol/roomProtocol';
import { buildPurchaseIntentMessage } from '@3077/protocol/purchaseIntent';
import { configurePublicEnv } from '@3077/protocol/env';
import { ACTIVE_CHAIN_ID } from '@3077/web3/chains';
import { getInitialTelemetry } from '@3077/web3/txSimulator';
import { configurePlatformAdapters } from '@3077/client/platformAdapters';
import { RoomClient } from '@3077/client/netcode/roomClient';
import { readWalletMode, writeWalletMode } from '@3077/client/walletMode';
import {
  evaluateDualModalGuard,
  shouldRequireBiometricUnlock,
} from '../wallet/dualModalPolicy';
import {
  buildApproveChipsCall,
  buildClaimArenaVaultRewardCall,
  buildClaimHubManyCall,
  buildClaimMissionSystemCall,
  buildDepositArenaVaultCall,
  buildDepositClanWarStakeCall,
  buildFundClanTreasuryCall,
  buildJoinPoolCall,
  buildMarketplacePaymentCall,
  isSpectatorBetWindowOpen,
} from '../wallet/onchainActions';

const MOCK_ADDR = '0x1111111111111111111111111111111111111111' as const;
const MOCK_TARGET = '0x2222222222222222222222222222222222222222' as const;

describe('@3077/mobile — Phase 4 Cross-Package & On-Chain Parity Smoke Suite', () => {
  it('drives @3077/engine geometry, Snakes Bézier splines, hop cadence, and tactile controller', () => {
    const corners = assignCornersForShape('1v1', 'classic');
    assert.ok(corners.green && corners.yellow);
    assert.notEqual(corners.green, corners.yellow);

    const yard = computeYardSlotCoord('BL', 0, 'standard', 4);
    assert.ok(Number.isFinite(yard.r) && Number.isFinite(yard.c));

    const hop = computeHopCadence(4, false, '3077');
    assert.ok(hop.totalWalkMs > 0 && hop.totalWalkMs <= 1300);

    const stack = computeStackPlacement(
      [
        { color: 'green', index: 0 },
        { color: 'yellow', index: 1 },
      ],
      { color: 'green', index: 0 },
      { controllableColor: 'green' },
    );
    assert.equal(stack.scale, 0.62);

    assert.equal(SNAKES_ALL_LINKS.length, 14);
    for (const link of SNAKES_ALL_LINKS) {
      const segs = computeSnakesCubicBezier(link);
      assert.ok(segs.length >= 1);
    }

    const gesture = new TactileGestureController<string>();
    const down = gesture.pointerDown({
      target: 'roll-btn',
      pointerId: 1,
      profile: 'hero',
      restingRect: { left: 0, top: 0, right: 100, bottom: 48 },
      clientX: 50,
      clientY: 24,
    });
    assert.equal(down, 'press-in');
    const up = gesture.pointerUp(1, 50, 24);
    assert.equal(up.effect, 'spring-out');
  });

  it('shares @3077/tokens palettes, @3077/protocol version gates, and purchase intents', () => {
    assert.equal(DEPLOY_THEMES.arena.hex, '#00E5FF');
    const traj = computeBreakoutTrajectory('BL', '3077');
    assert.equal(traj.dirX, 1);
    assert.equal(traj.dirY, -1);

    const minMap = DEFAULT_CONFIG_BUCKETS[1005].minClientVersion;
    assert.equal(isClientVersionSupported('ios', '0.1.0', minMap), true);
    assert.equal(isClientVersionSupported('android', '0.1.0', minMap), true);
    assert.equal(isClientVersionSupported('ios', '0.0.1', minMap), false);

    const intent = buildPurchaseIntentMessage({
      buyer: MOCK_ADDR,
      itemIds: ['dice-3077-rail'],
      totalChips: 500,
      requestId: 'req-001',
      issuedAt: '2026-12-13T00:00:00.000Z',
    });
    assert.match(intent, /total: 500 CHIPS/);
  });

  it('enforces Universal Dual-Modal Wallet Guard (ingame biometric vs external zero-lock)', () => {
    assert.equal(shouldRequireBiometricUnlock('ingame'), true);
    assert.equal(shouldRequireBiometricUnlock('external'), false);
    assert.equal(shouldRequireBiometricUnlock(null), false);

    const ingameDecision = evaluateDualModalGuard('ingame', 'Sign Match Ticket');
    assert.equal(ingameDecision.requiresLocalBiometric, true);
    assert.equal(ingameDecision.signingSurface, 'cdp-embedded-smart-account');

    const externalDecision = evaluateDualModalGuard('external', 'Sign Match Ticket');
    assert.equal(externalDecision.requiresLocalBiometric, false);
    assert.equal(externalDecision.signingSurface, 'external-wallet-app');
    assert.equal(externalDecision.promptLabel, null);
  });

  it('encodes all 6 Base Sepolia on-chain verticals and decodes pre-flight telemetry', () => {
    configurePublicEnv({
      CHIPS_ADDRESS: MOCK_TARGET,
      MATCH_POOL_ADDRESS: MOCK_TARGET,
      ARENA_VAULT_ADDRESS: MOCK_TARGET,
      CLAN_CLAIM_ADDRESS: MOCK_TARGET,
      CLAIM_HUB_ADDRESS: MOCK_TARGET,
      MISSION_SYSTEM_ADDRESS: MOCK_TARGET,
    });

    assert.equal(ACTIVE_CHAIN_ID, 84532);

    const approveTx = buildApproveChipsCall({ spender: MOCK_TARGET, wholeChips: 250 });
    const approveTelemetry = getInitialTelemetry({
      to: approveTx.to,
      data: approveTx.data,
      value: approveTx.value,
    });
    assert.equal(approveTelemetry.isVerifiedCore, true);
    assert.equal(approveTelemetry.approvalSafety, 'safe');

    const unknownApproveTx = buildApproveChipsCall({ spender: MOCK_ADDR, wholeChips: 250 });
    const unknownTelemetry = getInitialTelemetry({
      to: unknownApproveTx.to,
      data: unknownApproveTx.data,
      value: unknownApproveTx.value,
    });
    assert.equal(unknownTelemetry.approvalSafety, 'warning');

    const joinPoolTx = buildJoinPoolCall({ matchId: 'match-1', roomCode: 'ABCD' });
    assert.ok(joinPoolTx.data.startsWith('0x'));

    const depositVaultTx = buildDepositArenaVaultCall({ wholeChips: 500 });
    const vaultTelemetry = getInitialTelemetry({
      to: depositVaultTx.to,
      data: depositVaultTx.data,
      value: depositVaultTx.value,
    });
    assert.equal(vaultTelemetry.isVerifiedCore, true);

    const claimVaultTx = buildClaimArenaVaultRewardCall({
      issued: {
        id: 'claim-1',
        arenaVaultContract: MOCK_ADDR,
        chainId: 84532,
        voucher: {
          claimId: keccak256(toBytes('claim-1')),
          recipient: MOCK_ADDR,
          amount: '100000000000000000000',
          claimType: 1,
          nonce: '1',
          deadline: String(Math.floor(Date.now() / 1000) + 3600),
        },
        signature: ('0x' + '11'.repeat(65)) as `0x${string}`,
      },
    });
    assert.ok(claimVaultTx.data.startsWith('0x'));

    const missionTx = buildClaimMissionSystemCall({
      missionIdBytes32: keccak256(toBytes('daily_first_win')),
    });
    assert.ok(missionTx.data.startsWith('0x'));

    const claimHubTx = buildClaimHubManyCall({
      poolIds: [keccak256(toBytes('pool-1'))],
    });
    assert.ok(claimHubTx.data.startsWith('0x'));

    const clanTreasuryTx = buildFundClanTreasuryCall({
      clanId: keccak256(toBytes('clan-alpha')),
      wholeChips: 300,
    });
    const clanWarTx = buildDepositClanWarStakeCall({
      warId: keccak256(toBytes('war-1')),
      clanId: keccak256(toBytes('clan-alpha')),
      wholeChips: 300,
    });
    assert.ok(clanTreasuryTx.data.startsWith('0x') && clanWarTx.data.startsWith('0x'));

    assert.equal(isSpectatorBetWindowOpen(Date.now() + 10_000, Date.now()), true);
    assert.equal(isSpectatorBetWindowOpen(Date.now() - 1_000, Date.now()), false);

    const usdcPayTx = buildMarketplacePaymentCall({
      currency: 'USDC',
      treasuryRecipient: MOCK_ADDR,
      amountHuman: '2.50',
    });
    assert.ok(usdcPayTx.data.startsWith('0x'));
  });

  it('wires native StorageAdapter + WebSocketFactory into @3077/client and RoomClient', () => {
    const kv = new Map<string, string>();
    const sentFrames: Array<Record<string, unknown>> = [];

    configurePlatformAdapters({
      storage: {
        getItem: (k) => kv.get(k) ?? null,
        setItem: (k, v) => {
          kv.set(k, v);
        },
        removeItem: (k) => {
          kv.delete(k);
        },
      },
      createWebSocket: () => {
        const sock = {
          readyState: 1,
          onopen: null as (() => void) | null,
          onmessage: null,
          onerror: null,
          onclose: null,
          send: (raw: string) => {
            sentFrames.push(JSON.parse(raw) as Record<string, unknown>);
          },
          close: () => {},
        };
        setTimeout(() => sock.onopen?.(), 0);
        return sock;
      },
    });

    writeWalletMode('ingame');
    assert.equal(readWalletMode(), 'ingame');
    writeWalletMode('external');
    assert.equal(readWalletMode(), 'external');

    const room = new RoomClient({
      matchId: 'mobile-smoke-room',
      inBandToken: 'mobile-match-token',
      clientPlatform: 'android',
      clientVersion: '0.1.0',
      onState: () => {},
    });
    room.connect();

    return new Promise<void>((resolve) => {
      setTimeout(() => {
        room.disconnect();
        assert.equal(sentFrames.length, 1);
        assert.equal(sentFrames[0].t, 'join');
        assert.equal(sentFrames[0].clientPlatform, 'android');
        assert.equal(sentFrames[0].clientVersion, '0.1.0');
        resolve();
      }, 20);
    });
  });
});
