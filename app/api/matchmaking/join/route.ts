/* eslint-disable @typescript-eslint/no-explicit-any -- legacy RPC response casts; tracked burn-down */
 
import { NextResponse } from 'next/server';
import { requireAppSession, requireSessionWallet, serviceDb } from '@/lib/serverAuth';
import { rateKey, rateLimitHeaders } from '@/lib/rateLimit';
import { checkRateLimitShared } from '@/lib/rateLimitShared';
import { complianceErrorResponse, requirePaidPlayCompliance } from '@/lib/compliance';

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
    try {
        const supabase = serviceDb();
        const body = await request.json() as {
            playerId: string;
            sessionId: string;
            gameMode: string;
            matchType: string;
            wager: number;
            wagerMin: number;
            wagerMax: number;
            roomCode: string;
            slotsNeeded: number;
            partyWallets?: string[];
            isHybrid: boolean;
            ranked?: boolean;
            idempotencyKey?: string;
        };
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
        const ALLOWED_MODES = new Set(['classic', 'power', 'quick']);
        const ALLOWED_TYPES = new Set(['1v1', '2v2', '4P']);
        if (!ALLOWED_MODES.has(gameMode) || !ALLOWED_TYPES.has(matchType)) {
            return NextResponse.json({ error: 'Invalid gameMode or matchType' }, { status: 400 });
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

            if (error) {
                const msg = error.message || '';
                console.error('❌ [Matchmaking] Hybrid RPC Error:', msg);
                const status = msg.includes('VAULT_COMMIT_INCOMPLETE') || msg.includes('INSUFFICIENT_VAULT') ? 402 : 500;
                return NextResponse.json({ error: msg }, { status });
            }

            console.log('✅ [Matchmaking] Hybrid RPC Result:', data);
            const hybridResult = await withCallerToken(supabase, playerId, data);
            if (hybridResult?.status === 'matched' && hybridResult.match_id) {
                const guest = String(hybridResult.guest_id || '').toLowerCase();
                if (guest) {
                    void supabase.channel(`matchm-player-${guest}`).send({
                        type: 'broadcast',
                        event: 'match-found',
                        payload: { matchId: hybridResult.match_id }
                    }).catch(() => {});
                }
                await supabase
                    .from('match_outbox')
                    .update({ status: 'completed', completed_at: new Date().toISOString() })
                    .eq('dedup_key', `match_found_hint:${hybridResult.match_id}`);
            }
            return NextResponse.json(hybridResult);
        }

        // Atomic queue join + symmetric match formation + ArenaVault stake commit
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
        if (resultData?.status === 'matched' && Array.isArray(resultData.participants) && resultData.match_id) {
            for (const p of resultData.participants) {
                const addr = String(p || '').toLowerCase();
                if (addr && addr !== playerId.toLowerCase()) {
                    void supabase.channel(`matchm-player-${addr}`).send({
                        type: 'broadcast',
                        event: 'match-found',
                        // Non-authoritative hint only: never carry secrets or roster truth
                        payload: { matchId: resultData.match_id }
                    }).catch(() => {});
                }
            }
            await supabase
                .from('match_outbox')
                .update({ status: 'completed', completed_at: new Date().toISOString() })
                .eq('dedup_key', `match_found_hint:${resultData.match_id}`);
        }
        return NextResponse.json(resultData);
    } catch (err: any) {
        console.error('❌ [Matchmaking] Unexpected error:', err);
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}
