import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSessionWallet, requireAppSession, serviceDb } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';

const profilePostSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        username: z.string().max(120).optional().nullable(),
        avatarUrl: z.string().max(600).optional().nullable(),
        isPublic: z.boolean().optional(),
        allowRequests: z.boolean().optional(),
    })
    .passthrough();
import { getClanTagsForWallets } from '@3077/server/clan/clanService';
import { pickRandomPilotAvatar, resolveAvatarDef } from '@3077/protocol/avatars';

const SAFE_AVATAR_RE = /^(?:r2:avatars\/[a-zA-Z0-9._/-]+|\/(?:avatars|emotes|api\/media\/avatars)\/[a-zA-Z0-9._/-]+)$/;
const ALLOWED_AVATAR_HOSTS = new Set([
    'ludobase.live',
    'www.ludobase.live',
    'imagedelivery.net',
    'i.imgur.com',
    'ipfs.io',
    'avatars.githubusercontent.com',
    'lh3.googleusercontent.com',
]);

function isSafeAvatarUrl(raw: string): boolean {
    if (!raw || raw.length > 500 || raw.includes('..') || raw.includes('\\')) return false;
    if (raw.startsWith('avatar:')) return Boolean(resolveAvatarDef(raw));
    if (SAFE_AVATAR_RE.test(raw)) return true;
    try {
        const u = new URL(raw);
        return u.protocol === 'https:' && ALLOWED_AVATAR_HOSTS.has(u.hostname.toLowerCase());
    } catch {
        return false;
    }
}
import { filterProfanity } from '@3077/server/moderation';

/**
 * GET /api/profile?walletAddress=0x…
 * Own-profile read through the service role. This is the coins path: the
 * baseline players column grant does NOT include `coins` (or `peer_id`), so
 * anon reads go silently empty under default-deny. Session-gated, own row only.
 */
export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const expectedWallet = searchParams.get('walletAddress') || undefined;
        const wallet = await requireSessionWallet(request, { scope: 'app', expectedWallet });
        if (!wallet) return NextResponse.json({ error: 'Invalid profile session' }, { status: 401 });

        const db = serviceDb();
        const baseCols = 'wallet_address, username, avatar_url, lxp, rxp, coins, status, classic_played, power_played, ai_played, total_wins, total_games, rank_tier, last_played_at, created_at';
        let { data, error } = await db.from('players')
            .select(`${baseCols}, is_public, allow_requests`)
            .eq('wallet_address', wallet)
            .maybeSingle();

        // Fallback if privacy columns haven't been pushed to the remote DB yet
        if (error && /is_public|allow_requests|column/i.test(error.message)) {
            const fallback = await db.from('players')
                .select(baseCols)
                .eq('wallet_address', wallet)
                .maybeSingle();
            if (fallback.error) return NextResponse.json({ error: fallback.error.message }, { status: 500 });
            data = fallback.data
                ? { ...fallback.data, is_public: true, allow_requests: true }
                : null;
            error = null;
        }

        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        if (!data) return NextResponse.json({ error: 'Profile not found' }, { status: 404 });

        const clanMap = await getClanTagsForWallets([wallet]);
        const clanInfo = clanMap[wallet.toLowerCase()];
        return NextResponse.json({
            ...data,
            is_public: data.is_public !== false,
            allow_requests: data.allow_requests !== false,
            clan_tag: clanInfo?.tag ?? null,
            clan_id: clanInfo?.clanId ?? null,
            clan_name: clanInfo?.name ?? null,
        });
    } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, profilePostSchema);
        if (!parsed.ok) return parsed.response;
        const { walletAddress, sessionId, username, avatarUrl, isPublic, allowRequests } = parsed.data;
        const authenticatedWallet =
            (await requireSessionWallet(request, { scope: 'app', expectedWallet: walletAddress })) ||
            (await requireAppSession(walletAddress, sessionId));
        if (!authenticatedWallet) return NextResponse.json({ error: 'Invalid profile session' }, { status: 401 });

        const db = serviceDb();
        const updates: Record<string, string | boolean | null> = {};
        if (username !== undefined) updates.username = username === null ? null : filterProfanity(String(username).trim()).slice(0, 80);
        if (avatarUrl !== undefined) {
            const trimmedAvatar = avatarUrl === null ? '' : String(avatarUrl).trim();
            if (trimmedAvatar.length > 0) {
                if (!isSafeAvatarUrl(trimmedAvatar)) {
                    return NextResponse.json({ error: 'Invalid or disallowed avatar URL' }, { status: 400 });
                }
                updates.avatar_url = trimmedAvatar.slice(0, 500);
            } else {
                const { data: existingPlayer } = await db
                    .from('players')
                    .select('avatar_url')
                    .eq('wallet_address', authenticatedWallet)
                    .maybeSingle();
                if (!existingPlayer?.avatar_url || !String(existingPlayer.avatar_url).trim()) {
                    updates.avatar_url = pickRandomPilotAvatar();
                }
            }
        }
        if (typeof isPublic === 'boolean') updates.is_public = isPublic;
        if (typeof allowRequests === 'boolean') updates.allow_requests = allowRequests;
        if (Object.keys(updates).length === 0) return NextResponse.json({ success: true });

        if (typeof updates.username === 'string' && updates.username.length > 0) {
            const { data: clash } = await db.from('players').select('wallet_address')
                .ilike('username', updates.username).neq('wallet_address', authenticatedWallet).limit(1);
            if (clash?.length) return NextResponse.json({ error: 'That name is taken' }, { status: 409 });
        }
        // Upsert (not update): first-time saves must create the row, and a
        // bare update would report success with 0 rows written.
        const { error } = await db.from('players')
            .upsert({ wallet_address: authenticatedWallet, ...updates }, { onConflict: 'wallet_address' });
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        return NextResponse.json({ success: true });
    } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
}
