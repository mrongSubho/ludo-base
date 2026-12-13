/* eslint-disable @typescript-eslint/no-explicit-any -- lint burn-down quarantine 2026-09-23 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { parseJsonBody } from '@/lib/apiValidation';

const liveChatPostSchema = z
    .object({
        wallet: z.string().optional(),
        sessionId: z.string().optional(),
        content: z.string().optional(),
        roomCode: z.string().max(24).optional().nullable(),
        roomOpen: z.boolean().optional(),
        traceId: z.string().max(128).optional(),
    })
    .passthrough();
import { supabase } from '@3077/client/supabase';
import { requireSessionWallet, requireAppSession, ensurePlayerRow } from '@3077/server/serverAuth';
import { MAX_CHAT_LEN } from '@3077/engine/constants';
import { filterProfanity, getBlockedWallets } from '@3077/server/moderation';
import { sendError, classifyWriteError, SEND_ERROR_STATUS } from '@3077/web3/sendErrors';
import { extractTraceId, formatServerTiming } from '@3077/client/latencyTrace';
import { broadcastArenaDirectoryDelta } from '@3077/server/realtime/serverBroadcast';

const LIMIT = 20;
const SLOW_MODE_S = 10;
const PRUNE_KEEP = 300;

// Service role for room upserts (anon holds no UPDATE policy by design).
// Fail loudly when the service key is missing — never silently fall back to
// anon (Phase 1: loud 500s instead of silent empty results / duplicate floods).
// Lazy singleton: module eval at build time must not require secrets.
let _service: SupabaseClient | null = null;
function svc(): SupabaseClient {
    if (_service) return _service;
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error('Supabase service role is not configured');
    _service = createClient(url, key);
    return _service;
}

// GET /api/live-chat?country=US&limit=20 — newest-first, returned oldest-first.
export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const country = (searchParams.get('country') || '').toUpperCase().slice(0, 2);
    const limit = Math.max(1, Math.min(parseInt(searchParams.get('limit') || String(LIMIT), 10) || LIMIT, 50));

    try {
        let query = supabase
            .from('live_chat')
            .select('id, sender_id, username, avatar_url, content, country, created_at, room_code, room_open')
            .order('created_at', { ascending: false })
            .limit(limit);
        if (country) query = query.eq('country', country);
        let { data, error } = await query;
        if (error && (error.code === '42703' || String(error.message || '').includes('room_code'))) {
            // Pre-migration DB: legacy columns only.
            let legacy = supabase
                .from('live_chat')
                .select('id, sender_id, username, avatar_url, content, country, created_at')
                .order('created_at', { ascending: false })
                .limit(limit);
            if (country) legacy = legacy.eq('country', country);
            const retry = await legacy;
            data = retry.data as typeof data;
            error = retry.error;
        }
        if (error) throw error;
        let rows = [...(data || [])].reverse();
        try {
            const viewer = await requireSessionWallet(request, { scope: 'app' });
            if (viewer) {
                const blocked = await getBlockedWallets(svc(), viewer);
                if (blocked.size > 0) {
                    rows = rows.filter((row: any) => !blocked.has(String(row?.sender_id || '').toLowerCase()));
                }
            }
        } catch {
            /* unauthenticated viewers still see public feed */
        }
        return NextResponse.json(rows);
    } catch (err) {
        console.error('[live-chat] GET failed:', err);
        return NextResponse.json(sendError('db_read'), { status: 500 });
    }
}

// POST /api/live-chat { wallet, content, roomCode?, roomOpen? }
// Fresh shouts: 10s slow-mode. Room announces (roomCode present): upserted
// into ONE row per room (seat fills rewrite it, start/close flips room_open
// instead of deleting) and bypass slow-mode — the client throttles to 10s.
// Guests (guest_ ids) may announce; identity falls back to Guest XXXX.
export async function POST(request: Request) {
    const apiStart = performance.now();
    try {
        const parsed = await parseJsonBody(request, liveChatPostSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;
        const traceId = extractTraceId(request, body.traceId);
        const rawWallet = (body.wallet || '').toLowerCase();
        // DB-16: the route cap is the shared constant, equal to the
        // `live_chat.content` DB CHECK — one constant, not two numbers.
        const content = filterProfanity((body.content || '').slice(0, MAX_CHAT_LEN).trim());
        const roomCode = typeof body.roomCode === 'string' && /^[A-Z0-9]{6}$/i.test(body.roomCode.trim())
            ? body.roomCode.trim().toUpperCase()
            : null;
        const roomOpen = body.roomOpen !== false;

        if (!content) {
            return NextResponse.json(sendError('validation', 'empty content'), { status: 400 });
        }

        // T3-C8: Require an authenticated app session for ALL live-chat writes (closes unauthenticated guest_* bypass).
        const sessionWallet =
            (await requireSessionWallet(request, { scope: 'app', expectedWallet: rawWallet || undefined })) ||
            (body.sessionId && rawWallet ? await requireAppSession(rawWallet, body.sessionId) : null);
        if (!sessionWallet) {
            return NextResponse.json(sendError('auth', 'Sign in to post in live chat'), { status: 401 });
        }
        const wallet = sessionWallet.toLowerCase();
        const isGuestId = wallet.startsWith('guest_');

        // live_chat.sender_id references players(wallet_address). A wallet with no
        // players row — every fresh social-login smart account — makes the insert
        // fail with a foreign-key violation, which surfaced as a bare
        // "Failed to send" and a silent no-op in the UI. Provision first, per the
        // contract on ensurePlayerRow. Idempotent.
        const provisionErr = await ensurePlayerRow(wallet);
        if (provisionErr) {
            console.error('[live-chat] could not provision sender:', provisionErr);
            return NextResponse.json(sendError('db_write', provisionErr), { status: 500 });
        }

        // Slow-mode applies to fresh shouts only — room state syncs bypass it.
        // Service-backed: live_chat has no anon SELECT policy under default-deny.
        if (!roomCode) {
            const { data: last } = await svc()
                .from('live_chat')
                .select('created_at')
                .eq('sender_id', wallet)
                .order('created_at', { ascending: false })
                .limit(1);
            const lastAt = last?.[0]?.created_at ? new Date(last[0].created_at).getTime() : 0;
            const waitLeft = Math.ceil((SLOW_MODE_S * 1000 - (Date.now() - lastAt)) / 1000);
            if (waitLeft > 0) {
                return NextResponse.json({ ...sendError('rate_limited'), waitLeft }, { status: 429 });
            }
        }

        // Identity snapshot (trust the DB, not the client). Exact .eq avoids wildcard injection.
        const { data: profile } = await supabase
            .from('players')
            .select('username, avatar_url')
            .eq('wallet_address', wallet)
            .maybeSingle();
        const username = (profile?.username && !profile.username.startsWith('0x'))
            ? profile.username
            : isGuestId
                ? `Guest ${wallet.slice(-4).toUpperCase()}`
                : `User ${wallet.slice(0, 6).toUpperCase()}`;

        // Country from the edge (Cloudflare). 'XX' = unknown (local dev included).
        const country = (
            request.headers.get('cf-ipcountry') ||
            (process.env.NODE_ENV !== 'production' ? request.headers.get('x-vercel-ip-country') : null) ||
            'XX'
        ).toUpperCase().slice(0, 2);

        const FULL_COLS = 'id, sender_id, username, avatar_url, content, country, created_at, room_code, room_open';

        // Room announce: verify caller owns/participates in this roomCode before announcing or removing it.
        if (roomCode) {
            const { data: ownedMatch } = await svc()
                .from('matches')
                .select('id, room_owner, participants')
                .eq('room_code', roomCode)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();
            const ownerMatch = String(ownedMatch?.room_owner || '').toLowerCase() === wallet;
            const participantMatch = Array.isArray(ownedMatch?.participants) &&
                ownedMatch.participants.some((p: unknown) => String(p || '').toLowerCase() === wallet);
            if (!ownedMatch || (!ownerMatch && !participantMatch)) {
                return NextResponse.json(sendError('auth', 'Not authorized to announce this room'), { status: 403 });
            }
            const dbStart = performance.now();
            try {
                const { data: upserted, error: rpcErr } = await svc().rpc('live_chat_upsert_room_announce', {
                    p_sender: wallet,
                    p_room_code: roomCode,
                    p_content: content,
                    p_room_open: roomOpen,
                    p_country: country,
                });
                if (!rpcErr && upserted) {
                    const dbMs = performance.now() - dbStart;
                    void broadcastArenaDirectoryDelta({
                        event: roomOpen ? 'room_upsert' : 'room_removed',
                        roomCode,
                        traceId,
                    });
                    const apiMs = performance.now() - apiStart;
                    return NextResponse.json(upserted, {
                        headers: {
                            'X-Trace-Id': traceId,
                            'Server-Timing': formatServerTiming({ db: dbMs, api: apiMs }),
                        },
                    });
                }
            } catch {
                // Fall through to legacy multi-step path below
            }

            const roomRow = { sender_id: wallet, username, avatar_url: profile?.avatar_url || null, content, country, room_code: roomCode, room_open: roomOpen };
            const missingCols = (e: any) => e?.code === '42703' || String(e?.message || '').includes('room_code');
            try {
                const { data: existing } = await svc()
                    .from('live_chat')
                    .select('id')
                    .eq('sender_id', wallet)
                    .eq('room_code', roomCode)
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .maybeSingle();
                if (existing?.id) {
                    const { data: updated, error: updErr } = await svc()
                        .from('live_chat')
                        .update({ content, room_open: roomOpen, created_at: new Date().toISOString() })
                        .eq('id', existing.id)
                        .select(FULL_COLS)
                        .single();
                    if (updErr) throw updErr;
                    void broadcastArenaDirectoryDelta({
                        event: roomOpen ? 'room_upsert' : 'room_removed',
                        roomCode,
                        traceId,
                    });
                    return NextResponse.json(updated, {
                        headers: { 'X-Trace-Id': traceId, 'Server-Timing': formatServerTiming({ api: performance.now() - apiStart }) },
                    });
                }
                const { data: planted, error: plantErr } = await svc()
                    .from('live_chat')
                    .insert(roomRow)
                    .select(FULL_COLS)
                    .single();
                if (plantErr) throw plantErr;
                void broadcastArenaDirectoryDelta({
                    event: roomOpen ? 'room_upsert' : 'room_removed',
                    roomCode,
                    traceId,
                });
                return NextResponse.json(planted, {
                    headers: { 'X-Trace-Id': traceId, 'Server-Timing': formatServerTiming({ api: performance.now() - apiStart }) },
                });
            } catch (e: any) {
                // Pre-migration table: degraded static card (one per announce).
                if (missingCols(e)) {
                    try {
                        const { data: legacy, error: legErr } = await supabase
                            .from('live_chat')
                            .insert({ sender_id: wallet, username, avatar_url: profile?.avatar_url || null, content, country })
                            .select('id, sender_id, username, avatar_url, content, country, created_at')
                            .single();
                        if (legErr) throw legErr;
                        return NextResponse.json(legacy);
                    } catch {
                        throw e;
                    }
                }
                // Update denied (no service key) or any other failure: return
                // the live row untouched. NEVER insert a duplicate — one bad
                // announce must not flood the feed with stale clones.
                try {
                    const { data: current } = await supabase
                        .from('live_chat')
                        .select('id, sender_id, username, avatar_url, content, country, created_at')
                        .eq('sender_id', wallet)
                        .order('created_at', { ascending: false })
                        .limit(1)
                        .maybeSingle();
                    if (current) return NextResponse.json(current);
                } catch {
                    /* fall through to 500 */
                }
                throw e;
            }
        }

        // Fresh shouts go through the service role: live_chat has no anon
        // INSERT policy under default-deny. Missing key fails loud (500).
        const { data: inserted, error } = await svc()
            .from('live_chat')
            .insert({
                sender_id: wallet,
                username,
                avatar_url: profile?.avatar_url || null,
                content,
                country,
            })
            .select('id, sender_id, username, avatar_url, content, country, created_at')
            .single();
        if (error) throw error;

        // Opportunistic prune: keep only the newest rows so the table
        // self-cleans without a cron job. Service role: anon holds no DELETE.
        try {
            const { data: keep } = await svc()
                .from('live_chat')
                .select('created_at')
                .order('created_at', { ascending: false })
                .limit(1)
                .range(PRUNE_KEEP - 1, PRUNE_KEEP - 1);
            const cutoff = keep?.[0]?.created_at;
            if (cutoff) {
                await svc().from('live_chat').delete().lt('created_at', cutoff);
            }
        } catch {
            /* prune is best-effort */
        }

        return NextResponse.json(inserted);
    } catch (err) {
        console.error('[live-chat] POST failed:', err);
        const { code, detail } = classifyWriteError(err);
        return NextResponse.json(sendError(code, detail), { status: SEND_ERROR_STATUS[code] || 500 });
    }
}
