import { NextResponse } from 'next/server';
import { serviceDb, requireSession } from '@3077/server/serverAuth';
import { sanitizeGameStateForWire } from '@3077/engine/wireSanitize';
import type { GameState, PlayerColor } from '@3077/engine/types';

/**
 * GET /api/match/state?matchId=…
 * Public snapshot read for spectators and reconnecting players. match_states has no anon SELECT
 * policy (server-only under default-deny), and live match state is
 * spectator-visible by design — so it reads through the service role.
 * When authenticated with a match session, the player's own power hand is preserved while
 * opponent hands and hidden board power types are strictly redacted (PW-1).
 */
export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const matchId = searchParams.get('matchId');
        if (!matchId) return NextResponse.json({ error: 'matchId is required' }, { status: 400 });

        const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (!UUID_RE.test(matchId)) {
            return NextResponse.json({ error: 'Invalid matchId' }, { status: 400 });
        }

        // T2-A11: Verify the match actually exists in Postgres BEFORE touching the DO
        // so random UUID probes cannot spin up unbounded Durable Objects.
        const db = serviceDb();
        const [{ data: matchRow, error: matchErr }, { data, error }] = await Promise.all([
            db.from('matches').select('id, metadata').eq('id', matchId).maybeSingle(),
            db.from('match_states').select('seq, state, color_corner, player_seats').eq('match_id', matchId).maybeSingle(),
        ]);
        if (matchErr) throw matchErr;
        if (error) throw error;
        if (!matchRow && !data) {
            return NextResponse.json({ error: 'Match not found', code: 'MATCH_NOT_FOUND' }, { status: 404 });
        }

        // Wave 8.2: Read live un-flushed state from MatchRoom DO when running in
        // Cloudflare Workers so spectators & hard reloads see zero checkpoint lag.
        let doSnapshot: { seq: number; state: GameState } | null = null;
        const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
        if (serviceKey) {
            try {
                const { getCloudflareContext } = await import('@opennextjs/cloudflare');
                const cfEnv = (await getCloudflareContext({ async: true })).env as unknown as {
                    MATCH_ROOM?: {
                        idFromName(name: string): unknown;
                        get(id: unknown): { fetch(req: Request): Promise<Response> };
                    };
                };
                if (cfEnv?.MATCH_ROOM) {
                    const stub = cfEnv.MATCH_ROOM.get(cfEnv.MATCH_ROOM.idFromName(matchId));
                    const res = await stub.fetch(
                        new Request(`https://room.internal/api/room/${encodeURIComponent(matchId)}/snapshot`, {
                            headers: { Authorization: `Bearer ${serviceKey}` },
                        }),
                    );
                    if (res.ok) {
                        const body = (await res.json().catch(() => null)) as { ok?: boolean; seq?: number; state?: GameState } | null;
                        if (body?.ok && body.state && typeof body.seq === 'number') {
                            doSnapshot = { seq: body.seq, state: body.state };
                        }
                    }
                }
            } catch {
                // Non-CF runtime or transient DO error — fall back to Postgres match_states
            }
        }

        if (!data && !doSnapshot) return NextResponse.json({ error: 'Match not found', code: 'MATCH_NOT_FOUND' }, { status: 404 });

        const effectiveSeq = doSnapshot && (!data || doSnapshot.seq >= (data.seq ?? 0)) ? doSnapshot.seq : data!.seq;
        const effectiveState = (doSnapshot && (!data || doSnapshot.seq >= (data.seq ?? 0)) ? doSnapshot.state : data!.state) as unknown as GameState;
        const effectiveColorCorner = data?.color_corner ?? effectiveState?.initialBoardConfig?.colorCorner ?? null;
        const effectivePlayerSeats = data?.player_seats ?? effectiveState?.initialBoardConfig?.players ?? null;

        // PW-1: Resolve viewer session if provided to allow player to see their own hand,
        // while masking all other players' power types (and masking all for spectators).
        let viewerColor: string | undefined = undefined;
        try {
            const session =
                (await requireSession(request, { scope: 'match', matchId })) ||
                (await requireSession(request, { scope: 'app' }));
            if (session?.wallet && effectivePlayerSeats) {
                const lowWallet = session.wallet.toLowerCase();
                if (Array.isArray(effectivePlayerSeats)) {
                    for (const rawSeat of effectivePlayerSeats as Array<{ color?: string; wallet?: string; walletAddress?: string }>) {
                        const seatColor = rawSeat?.color;
                        const seatWallet = rawSeat?.wallet ?? rawSeat?.walletAddress;
                        if (seatColor && seatWallet && seatWallet.toLowerCase() === lowWallet) {
                            viewerColor = seatColor;
                            break;
                        }
                    }
                } else {
                    const seats = effectivePlayerSeats as Record<string, { kind?: string; wallet?: string; walletAddress?: string }>;
                    for (const [seatColor, seat] of Object.entries(seats)) {
                        if (
                            (seat?.wallet && seat.wallet.toLowerCase() === lowWallet) ||
                            (seat?.walletAddress && seat.walletAddress.toLowerCase() === lowWallet)
                        ) {
                            viewerColor = seatColor;
                            break;
                        }
                    }
                }
            }
        } catch {
            // Unauthenticated spectator: viewerColor remains undefined, all hands masked
        }

        // T2-A19: Enforce allowInspect: false for non-seated spectators.
        const meta = (matchRow?.metadata && typeof matchRow.metadata === 'object' ? matchRow.metadata : {}) as Record<string, unknown>;
        if (meta.allowInspect === false && !viewerColor) {
            return NextResponse.json({ error: 'Spectating is disabled for this match', code: 'SPECTATING_DISABLED' }, { status: 403 });
        }

        // ENG-07 & PW-1: power-tile types are authority-only; opponent hands are redacted.
        // `state` is jsonb in the schema; the wire sanitizer wants the GameState shape.
        return NextResponse.json({
            seq: effectiveSeq,
            color_corner: effectiveColorCorner,
            state: sanitizeGameStateForWire(effectiveState, viewerColor as PlayerColor),
        });
    } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
}
