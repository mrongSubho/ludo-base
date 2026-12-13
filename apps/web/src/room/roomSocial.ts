/**
 * Social frame validation & sanitization for MatchRoomCore (Wave 5.1).
 * Handles CHAT (including M2 2v2 team-chat gating), EMOTE, PROJECTILE, and REMATCH.
 */

import { filterProfanity } from '@3077/tokens/profanity';
import type { RoomErrorCode } from '@3077/protocol/roomCodes';
import type { PlayerColor } from '@3077/engine/core';

export type SocialType = 'EMOTE' | 'CHAT' | 'REMATCH' | 'PROJECTILE';

const VALID_PROJECTILE_IDS = new Set(['emp-bomb', 'holo-ghost', 'cryo-balloon', 'plasma-pie']);
const VALID_COLORS = new Set(['green', 'red', 'yellow', 'blue']);
const VALID_REMATCH_KINDS = new Set(['propose', 'accept', 'decline', 'started', 'cancel']);

export type SanitizeSocialResult =
  | { ok: true; socialType: SocialType; payload: Record<string, unknown>; isTeamChat: boolean }
  | { ok: false; skip?: true; code?: RoomErrorCode; error?: string };

export function validateAndSanitizeSocialFrame(params: {
  frame: Record<string, unknown>;
  seatColor: PlayerColor;
  seatWallet?: string;
  is2v2: boolean;
  nowMs: number;
}): SanitizeSocialResult {
  const { frame, seatColor, seatWallet, is2v2, nowMs } = params;
  const socialType = frame.socialType;
  if (
    socialType !== 'EMOTE' &&
    socialType !== 'CHAT' &&
    socialType !== 'REMATCH' &&
    socialType !== 'PROJECTILE'
  ) {
    return { ok: false, code: 'MALFORMED_FRAME', error: 'Invalid socialType' };
  }

  const raw =
    frame.payload && typeof frame.payload === 'object' && !Array.isArray(frame.payload)
      ? (frame.payload as Record<string, unknown>)
      : {};
  const socialId = typeof raw.socialId === 'string' && raw.socialId ? raw.socialId.slice(0, 64) : undefined;
  const senderName =
    typeof raw.senderName === 'string' && raw.senderName.trim()
      ? filterProfanity(raw.senderName.trim()).slice(0, 32)
      : undefined;

  let sanitized: Record<string, unknown>;
  if (socialType === 'CHAT') {
    const cleanText = filterProfanity(String(raw.text || '').trim()).slice(0, 120);
    if (!cleanText) return { ok: false, skip: true };
    if (raw.audience === 'team' && !is2v2) {
      return { ok: false, code: 'MALFORMED_FRAME', error: 'Team chat is only available in 2v2 matches' };
    }
    sanitized = {
      text: cleanText,
      color: seatColor,
      ...(seatWallet ? { actor: seatWallet } : {}),
      ...(senderName ? { senderName } : {}),
      ...(socialId ? { socialId } : {}),
      audience: raw.audience === 'team' ? 'team' : 'all',
      t: nowMs,
    };
  } else if (socialType === 'EMOTE') {
    const emoteId = String(raw.emoteId || 'gl').slice(0, 24);
    const customText =
      typeof raw.customText === 'string'
        ? filterProfanity(raw.customText.trim()).slice(0, 32)
        : undefined;
    const rawAssetUrl = typeof raw.assetUrl === 'string' ? raw.assetUrl.slice(0, 120) : '';
    const assetUrl =
      rawAssetUrl.startsWith('/emotes/') &&
      !rawAssetUrl.includes('..') &&
      !rawAssetUrl.includes('//') &&
      /^\/emotes\/[a-zA-Z0-9._/-]+$/.test(rawAssetUrl)
        ? rawAssetUrl
        : undefined;
    sanitized = {
      emoteId,
      color: seatColor,
      ...(seatWallet ? { actor: seatWallet } : {}),
      ...(senderName ? { senderName } : {}),
      ...(socialId ? { socialId } : {}),
      ...(customText ? { customText } : {}),
      ...(assetUrl ? { assetUrl } : {}),
      t: nowMs,
    };
  } else if (socialType === 'PROJECTILE') {
    const pid = raw.projectileId;
    const toColor = raw.toColor;
    if (
      typeof pid !== 'string' ||
      !VALID_PROJECTILE_IDS.has(pid) ||
      typeof toColor !== 'string' ||
      !VALID_COLORS.has(toColor) ||
      toColor === seatColor
    ) {
      return { ok: false, code: 'MALFORMED_FRAME', error: 'Invalid projectile payload' };
    }
    sanitized = {
      id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 48) : `${nowMs}-${seatColor}`,
      projectileId: pid,
      fromColor: seatColor,
      toColor,
      ...(seatWallet ? { actor: seatWallet } : {}),
      ...(socialId ? { socialId } : {}),
      t: nowMs,
    };
  } else {
    if (typeof raw.kind !== 'string' || !VALID_REMATCH_KINDS.has(raw.kind)) {
      return { ok: false, code: 'MALFORMED_FRAME', error: 'Invalid rematch kind' };
    }
    sanitized = {
      kind: raw.kind,
      ...(typeof raw.proposalId === 'string' ? { proposalId: raw.proposalId.slice(0, 80) } : {}),
      ...(typeof raw.matchId === 'string' ? { matchId: raw.matchId.slice(0, 80) } : {}),
      ...(typeof raw.newMatchId === 'string' ? { newMatchId: raw.newMatchId.slice(0, 80) } : {}),
      ...(typeof raw.roomCode === 'string' ? { roomCode: raw.roomCode.slice(0, 24) } : {}),
      color: seatColor,
      ...(seatWallet ? { wallet: seatWallet, actor: seatWallet } : {}),
      ...(socialId ? { socialId } : {}),
      t: nowMs,
    };
  }

  return {
    ok: true,
    socialType,
    payload: sanitized,
    isTeamChat: socialType === 'CHAT' && sanitized.audience === 'team',
  };
}
