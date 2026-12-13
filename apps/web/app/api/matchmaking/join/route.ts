/* eslint-disable @typescript-eslint/no-explicit-any -- legacy RPC response casts; tracked burn-down */
 
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAppSession, requireSessionWallet, serviceDb } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';

const mmJoinSchema = z
    .object({
        playerId: z.string().trim().min(1).max(128),
        sessionId: z.string().optional(),
        gameMode: z.string().trim().min(1).max(32),
        matchType: z.string().trim().min(1).max(16),
        wager: z.union([z.number(), z.string()]).optional(),
        wagerMin: z.union([z.number(), z.string()]).optional().nullable(),
        wagerMax: z.union([z.number(), z.string()]).optional().nullable(),
        roomCode: z.string().max(24).optional().nullable(),
        slotsNeeded: z.number().optional().nullable(),
        partyWallets: z.array(z.string()).max(4).optional(),
        isHybrid: z.boolean().optional(),
        ranked: z.boolean().optional(),
        idempotencyKey: z.string().max(128).optional(),
        traceId: z.string().max(128).optional(),
    })
    .passthrough();
import { rateKey, rateLimitHeaders } from '@3077/server/rateLimit';
import { checkRateLimitShared } from '@3077/server/rateLimitShared';
import { complianceErrorResponse, requirePaidPlayCompliance } from '@/lib/compliance';
import { extractTraceId, formatServerTiming } from '@3077/client/latencyTrace';
import { broadcastArenaDirectoryDelta, broadcastMatchFoundSignals } from '@3077/server/realtime/serverBroadcast';

/**
 * Attach the caller's ticket validation_token to a direct-match response.
 * The RPCs never mint tokens, so without this the fast path dispatches
 * `undefined` while the poll path delivers owner-checked tokens — guests
 * would then fail the room-secret gate on private lobbies. Mint-on-read is
 * safe here: service role, session-bound caller, own ticket row only.
 */
async function withCallerToken(db: any, playerId: string, data: any) {
    if (!data || data.status !== 'matched' || !data.match_id) return data;
    if (data.validation_token) return data;
    try {
        const { data: ticket } = await db
            .from('matchmaking_queue')
            .select('id, validation_token')
            .eq('player_id', playerId)
            .eq('match_id', data.match_id)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
        if (!ticket) return data;
        if (ticket.validation_token) return { ...data, validation_token: ticket.validation_token };
        // Check if a sibling ticket for this match already has a validation_token
        const { data: sibling } = await db
            .from('matchmaking_queue')
            .select('validation_token')
            .eq('match_id', data.match_id)
            .not('validation_token', 'is', null)
            .limit(1)
            .maybeSingle();
        const minted = sibling?.validation_token ?? [...crypto.getRandomValues(new Uint8Array(16))]
            .map(b => b.toString(16).padStart(2, '0')).join('');
        // Guarded single-mint: persist across ALL tickets for this match atomically
        // so both Host and Guest always share the identical validation token.
        await db
            .from('matchmaking_queue')
            .update({ validation_token: minted })
            .eq('match_id', data.match_id)
            .is('validation_token', null);

        const { data: winner } = await db
            .from('matchmaking_queue')
            .select('validation_token')
            .eq('match_id', data.match_id)
            .not('validation_token', 'is', null)
            .limit(1)
            .maybeSingle();
        return { ...data, validation_token: winner?.validation_token ?? minted };
    } catch (err) {
        // Token is best-effort hardening: open rooms join fine without it.
        console.warn('⚠️ [Matchmaking] Token mint skipped:', (err as Error).message);
        return data;
    }
}

export async function POST(request: Request) {
    const apiStart = performance.now();
    try {
        const supabase = serviceDb();
        const parsed = await parseJsonBody(request, mmJoinSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data as any;
        const traceId = extractTraceId(request, body.traceId);
        let playerId = body.playerId;
        const {
            sessionId,
            gameMode,
            matchType,
            wager,
            wagerMin,
            wagerMax,
            roomCode,
            slotsNeeded,
            partyWallets,
            isHybrid,
            ranked,
        } = body;
        const idempotencyKey =
            request.headers.get('x-idempotency-key') ||
            request.headers.get('idempotency-key') ||
            body.idempotencyKey ||
            undefined;

        if (!playerId || !gameMode || !matchType) {
            return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
        }
        const ALLOWED_MODES = new Set(['classic', 'power', 'quicky', 'snakes', 'ctf']);
        const ALLOWED_TYPES = new Set(['1v1', '2v2', '4P']);
        if (!ALLOWED_MODES.has(gameMode) || !ALLOWED_TYPES.has(matchType)) {
            return NextResponse.json({ error: 'Invalid gameMode or matchType' }, { status: 400 });
        }
        if (gameMode === 'snakes' && matchType === '2v2') {
            return NextResponse.json({ error: 'Snakes & Ladders supports 1v1 and 4P only' }, { status: 400 });
        }

        const numericWager = Number(wager ?? 0);
        if (!Number.isFinite(numericWager) || numericWager < 0) {
            return NextResponse.json({ error: 'Invalid wager amount' }, { status: 400 });
        }
        // S2 Paid/free isolation gate before reaching SQL
        if (
            (numericWager === 0 && ((wagerMin !== undefined && Number(wagerMin) > 0) || (wagerMax !== undefined && Number(wagerMax) > 0))) ||
            (numericWager > 0 && wagerMin !== undefined && Number(wagerMin) === 0)
        ) {
            return NextResponse.json(
                { error: 'Paid and free queue bands cannot mix.', code: 'WAGER_ISOLATION_VIOLATION' },
                { status: 400 },
            );
        }

        const wallet =
            (await requireSessionWallet(request, { scope: 'app', expectedWallet: playerId })) ||
            (await requireAppSession(playerId, sessionId));
        if (!wallet) return NextResponse.json({ error: 'Invalid session' }, { status: 401 });
        playerId = wallet;

        const shared = await checkRateLimitShared(rateKey('mm:join', wallet), 30, 60_000);
        if (!shared.ok) {
            return NextResponse.json(
                { error: 'Too many matchmaking requests', retryAfter: shared.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(shared) },
            );
        }

        const effectiveWager = Math.max(
            0,
            ...[numericWager, wagerMin, wagerMax].map((v) => Number(v || 0)).filter((n) => Number.isFinite(n)),
        );
        if (effectiveWager > 0) {
            const compliance = await requirePaidPlayCompliance(request, wallet, 'paidPools');
            if (!compliance.ok) {
                return complianceErrorResponse(compliance);
            }
        }

        console.log('📡 [Matchmaking] Player joining queue...', {
            playerId,
            gameMode,
            matchType,
            wager: numericWager,
            roomCode,
            isHybrid,
            ranked: Boolean(ranked),
        });

        // Hybrid party fill: transactional SQL RPC (mm_join_hybrid).
        if (isHybrid) {
            const cleanPartyWallets = Array.isArray(partyWallets)
                ? Array.from(
                      new Set(
                          partyWallets
                              .map((w) => String(w || '').trim().toLowerCase())
                              .filter((w) => /^0x[0-9a-f]{40}$/.test(w)),
                      ),
                  )
                : [];
            const normalizedSlotsNeeded =
                typeof slotsNeeded === 'number' && Number.isFinite(slotsNeeded) && slotsNeeded > 0
                    ? Math.floor(slotsNeeded)
                    : undefined;
            const dbStart = performance.now();
            const { data, error } = await supabase.rpc('mm_join_hybrid', {
                p_player_id: playerId,
                p_game_mode: gameMode,
                p_match_type: matchType,
                p_wager: numericWager,
                p_wager_min: wagerMin ?? undefined,
                p_wager_max: wagerMax ?? undefined,
                p_room_code: roomCode || undefined,
                ...(normalizedSlotsNeeded !== undefined ? { p_slots_needed: normalizedSlotsNeeded } : {}),
                ...(cleanPartyWallets.length > 0 ? { p_party_wallets: cleanPartyWallets } : {}),
                p_ranked: Boolean(ranked),
                ...(idempotencyKey ? { p_idempotency_key: idempotencyKey } : {}),
            });
            const dbMs = performance.now() - dbStart;

            if (error) {
                const msg = error.message || '';
                console.error('❌ [Matchmaking] Hybrid RPC Error:', msg);
                const status = msg.includes('VAULT_COMMIT_INCOMPLETE') || msg.includes('INSUFFICIENT_VAULT') ? 402 : 500;
                return NextResponse.json({ error: msg }, { status });
            }

            console.log('✅ [Matchmaking] Hybrid RPC Result:', data);
            const hybridResult = await withCallerToken(supabase, playerId, data);
            const sentAt = Date.now();
            if (hybridResult?.status === 'matched' && hybridResult.match_id) {
                const others = Array.isArray(hybridResult.participants)
                    ? hybridResult.participants.map((p: unknown) => String(p || '').toLowerCase()).filter((w: string) => w && w !== playerId.toLowerCase())
                    : hybridResult.guest_id
                        ? [String(hybridResult.guest_id).toLowerCase()]
                        : [];
                void broadcastMatchFoundSignals(others, {
                    matchId: String(hybridResult.match_id),
                    roomCode: typeof hybridResult.room_code === 'string' ? hybridResult.room_code : undefined,
                    traceId,
                    sentAt,
                });
                void broadcastArenaDirectoryDelta({
                    event: 'room_started',
                    matchId: String(hybridResult.match_id),
                    roomCode: typeof hybridResult.room_code === 'string' ? hybridResult.room_code : roomCode || undefined,
                    lifecycleStatus: 'joining',
                    gameMode,
                    matchShape: matchType,
                    entryFee: numericWager,
                    traceId,
                    sentAt,
                });
                await supabase
                    .from('match_outbox')
                    .update({ status: 'completed', completed_at: new Date().toISOString() })
                    .eq('dedup_key', `match_found_hint:${hybridResult.match_id}`);
            } else {
                void broadcastArenaDirectoryDelta({
                    event: 'queue_changed',
                    roomCode: roomCode || undefined,
                    gameMode,
                    matchShape: matchType,
                    entryFee: numericWager,
                    traceId,
                    sentAt,
                });
            }
            const apiMs = performance.now() - apiStart;
            return NextResponse.json(
                { ...hybridResult, traceId },
                {
                    headers: {
                        'X-Trace-Id': traceId,
                        'Server-Timing': formatServerTiming({ db: dbMs, api: apiMs }),
                    },
                },
            );
        }

        // Atomic queue join + symmetric match formation + ArenaVault stake commit
        const dbStart = performance.now();
        const { data, error } = await supabase.rpc('mm_join_queue', {
            p_player_id: playerId,
            p_game_mode: gameMode,
            p_match_type: matchType,
            p_wager: numericWager,
            p_wager_min: wagerMin ?? undefined,
            p_wager_max: wagerMax ?? undefined,
            p_ranked: Boolean(ranked),
            ...(idempotencyKey ? { p_idempotency_key: idempotencyKey } : {}),
        });
        const dbMs = performance.now() - dbStart;

        if (error) {
            const msg = error.message || '';
            console.error('❌ [Matchmaking] RPC Error:', msg);
            if (msg.includes('INSUFFICIENT_VAULT')) {
                return NextResponse.json({ error: 'Insufficient Match Vault balance', code: 'INSUFFICIENT_VAULT' }, { status: 402 });
            }
            if (msg.includes('VAULT_COMMIT_INCOMPLETE') || msg.includes('MATCH_ALREADY_COMMITTED')) {
                return NextResponse.json({ error: 'Stake reservation unavailable for match', code: 'VAULT_COMMIT_INCOMPLETE' }, { status: 409 });
            }
            return NextResponse.json({ error: msg }, { status: 500 });
        }

        console.log('✅ [Matchmaking] RPC Result:', data);
        const resultData = await withCallerToken(supabase, playerId, data);
        const sentAt = Date.now();
        if (resultData?.status === 'matched' && Array.isArray(resultData.participants) && resultData.match_id) {
            const others = resultData.participants
                .map((p: unknown) => String(p || '').toLowerCase())
                .filter((addr: string) => addr && addr !== playerId.toLowerCase());
            const broadcastOk = await broadcastMatchFoundSignals(others, {
                matchId: String(resultData.match_id),
                roomCode: typeof resultData.room_code === 'string' ? resultData.room_code : undefined,
                traceId,
                sentAt,
            });
            void broadcastArenaDirectoryDelta({
                event: 'room_started',
                matchId: String(resultData.match_id),
                roomCode: typeof resultData.room_code === 'string' ? resultData.room_code : undefined,
                lifecycleStatus: 'joining',
                gameMode,
                matchShape: matchType,
                entryFee: numericWager,
                traceId,
                sentAt,
            });
            if (broadcastOk) {
                await supabase
                    .from('match_outbox')
                    .update({ status: 'completed', completed_at: new Date().toISOString() })
                    .eq('dedup_key', `match_found_hint:${resultData.match_id}`);
            } else {
                const { enqueueOutboxMessage } = await import('@3077/server/outboxEnqueue');
                void enqueueOutboxMessage({
                    dedupKey: `match_found_hint:${resultData.match_id}`,
                    operationType: 'match_found_hint',
                    matchId: String(resultData.match_id),
                    payload: {
                        match_id: resultData.match_id,
                        room_code: resultData.room_code,
                        participants: others,
                    },
                });
            }
        } else {
            void broadcastArenaDirectoryDelta({
                event: 'queue_changed',
                gameMode,
                matchShape: matchType,
                entryFee: numericWager,
                traceId,
                sentAt,
            });
        }
        const apiMs = performance.now() - apiStart;
        return NextResponse.json(
            { ...resultData, traceId },
            {
                headers: {
                    'X-Trace-Id': traceId,
                    'Server-Timing': formatServerTiming({ db: dbMs, api: apiMs }),
                },
            },
        );
    } catch (err: any) {
        console.error('❌ [Matchmaking] Unexpected error:', err);
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}
