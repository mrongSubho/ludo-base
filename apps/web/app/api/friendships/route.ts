import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSessionWallet, requireAppSession, serviceDb, ensurePlayerRow } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';

const friendshipsPostSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        action: z.enum(['accept', 'remove', 'request']),
        friendshipId: z.string().optional(),
        target: z.string().optional(),
    })
    .passthrough();
import { getBlockedWallets, isBlockedBetween } from '@3077/server/moderation';
import { supabase } from '@3077/client/supabase';

export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const expectedWallet = searchParams.get('walletAddress') || undefined;
        const wallet = await requireSessionWallet(request, { scope: 'app', expectedWallet });
        if (!wallet) return NextResponse.json({ error: 'Invalid session' }, { status: 401 });

        const db = serviceDb();
        const walletLower = wallet.toLowerCase();
        const [asUser, asFriend] = await Promise.all([
            db.from('friendships')
                .select('id, status, user_address, friend_address, created_at')
                .eq('user_address', walletLower)
                .in('status', ['accepted', 'pending']),
            db.from('friendships')
                .select('id, status, user_address, friend_address, created_at')
                .eq('friend_address', walletLower)
                .in('status', ['accepted', 'pending']),
        ]);
        const error = asUser.error || asFriend.error;
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        const rows = [...(asUser.data || []), ...(asFriend.data || [])];
        rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

        const addresses = [...new Set(rows.flatMap((row) => [row.user_address, row.friend_address]).map((a) => String(a).toLowerCase()))];
        const { data: players, error: playersError } = addresses.length
            ? await db.from('players')
                .select('wallet_address, username, avatar_url, total_wins, status, last_played_at, current_room_code')
                .in('wallet_address', addresses)
            : { data: [], error: null };
        if (playersError) return NextResponse.json({ error: playersError.message }, { status: 500 });
        const profiles = new Map((players || []).map((player) => [String(player.wallet_address).toLowerCase(), player]));

        const fallbackProfile = (addr: string) => ({
            wallet_address: addr,
            username: null,
            avatar_url: null,
            total_wins: 0,
            status: 'Offline',
            last_played_at: null,
            current_room_code: null,
        });

        const blockedSet = await getBlockedWallets(db, walletLower);
        // T4-14-M3: Strip live presence (current_room_code, last_played_at, status) for non-accepted requests.
        const sanitizePendingProfile = <T extends { status: string | null; last_played_at: string | null; current_room_code: string | null }>(
            p: T,
            isAccepted: boolean,
        ): T =>
            isAccepted
                ? p
                : { ...p, status: 'Offline', last_played_at: null, current_room_code: null };
        const result = rows
            .filter((row) => {
                const other =
                    String(row.user_address).toLowerCase() === walletLower
                        ? String(row.friend_address).toLowerCase()
                        : String(row.user_address).toLowerCase();
                return !blockedSet.has(other);
            })
            .map((row) => {
                const isAccepted = row.status === 'accepted';
                const reqProfile = profiles.get(String(row.user_address).toLowerCase()) || fallbackProfile(row.user_address);
                const recProfile = profiles.get(String(row.friend_address).toLowerCase()) || fallbackProfile(row.friend_address);
                return {
                    ...row,
                    requester: sanitizePendingProfile(reqProfile, isAccepted),
                    receiver: sanitizePendingProfile(recProfile, isAccepted),
                };
            });
        return NextResponse.json({
            accepted: result.filter((row) => row.status === 'accepted'),
            incoming: result.filter((row) => row.status === 'pending' && String(row.friend_address).toLowerCase() === walletLower),
            outgoing: result.filter((row) => row.status === 'pending' && String(row.user_address).toLowerCase() === walletLower),
        });
    } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, friendshipsPostSchema);
        if (!parsed.ok) return parsed.response;
        const { walletAddress, sessionId, action, friendshipId, target } = parsed.data;
        const wallet =
            (await requireSessionWallet(request, { scope: 'app', expectedWallet: walletAddress })) ||
            (await requireAppSession(walletAddress, sessionId));
        if (!wallet) return NextResponse.json({ error: 'Invalid session' }, { status: 401 });
        const db = serviceDb();
        if (action === 'accept') {
            if (!friendshipId) return NextResponse.json({ error: 'Missing friendshipId' }, { status: 400 });
            const { data: pendingRow } = await db
                .from('friendships')
                .select('id, user_address')
                .eq('id', friendshipId)
                .eq('friend_address', wallet)
                .eq('status', 'pending')
                .maybeSingle();
            if (pendingRow?.user_address && (await isBlockedBetween(db, wallet, String(pendingRow.user_address)))) {
                return NextResponse.json({ error: 'Cannot accept friend request from a blocked user' }, { status: 403 });
            }
            const { error } = await db.from('friendships').update({ status: 'accepted' })
                .eq('id', friendshipId).eq('friend_address', wallet).eq('status', 'pending');
            if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        } else if (action === 'remove') {
            // SEC-13: scope the delete to a row the caller is actually part of.
            // `.eq('id', friendshipId)` alone let any session-holder delete ANY
            // friendship in the table by guessing an id — including between two
            // other people. Both directions are checked explicitly rather than
            // with an interpolated `.or()` (SEC-08).
            let otherUser = '';
            if (friendshipId) {
                const { data: row } = await db
                    .from('friendships')
                    .select('id, user_address, friend_address')
                    .eq('id', friendshipId)
                    .maybeSingle();
                const mine = row && (
                    String(row.user_address).toLowerCase() === wallet
                    || String(row.friend_address).toLowerCase() === wallet
                );
                if (!mine) {
                    return NextResponse.json({ error: 'Not your friendship' }, { status: 403 });
                }
                otherUser = (String(row.user_address).toLowerCase() === wallet
                    ? String(row.friend_address)
                    : String(row.user_address)
                ).toLowerCase();
                const { error } = await db.from('friendships').delete().eq('id', friendshipId);
                if (error) {
                    console.error('[friendships] remove failed', JSON.stringify({ code: error.code, message: error.message, hint: error.hint }));
                    return NextResponse.json({ error: 'Could not remove friendship' }, { status: 500 });
                }
            } else {
                const friend = String(target || '').toLowerCase();
                if (!/^0x[a-f0-9]{40}$/.test(friend)) return NextResponse.json({ error: 'Invalid target' }, { status: 400 });
                otherUser = friend;
                const [asUser, asFriend] = await Promise.all([
                    db.from('friendships').delete()
                        .eq('user_address', wallet).eq('friend_address', friend),
                    db.from('friendships').delete()
                        .eq('user_address', friend).eq('friend_address', wallet),
                ]);
                const err = asUser.error || asFriend.error;
                if (err) {
                    console.error('[friendships] remove failed', JSON.stringify({ code: err.code, message: err.message, hint: err.hint }));
                    return NextResponse.json({ error: 'Could not remove friendship' }, { status: 500 });
                }
            }

            // Friend removal cascades: entirely delete DM conversation history and messages
            if (otherUser) {
                const [lo, hi] = wallet < otherUser ? [wallet, otherUser] : [otherUser, wallet];
                await Promise.all([
                    db.from('conversations').delete().eq('user_a', lo).eq('user_b', hi),
                    db.from('messages').delete().eq('sender_id', wallet).eq('receiver_id', otherUser),
                    db.from('messages').delete().eq('sender_id', otherUser).eq('receiver_id', wallet),
                ]).catch((cascadeErr) => {
                    console.error('[friendships] conversation cleanup failed', cascadeErr);
                });

                // Nudge both users' inbox channels to refresh conversations immediately
                try {
                    void supabase.channel(`dm-inbox-${wallet}`).send({ type: 'broadcast', event: 'message', payload: {} });
                    void supabase.channel(`dm-inbox-${otherUser}`).send({ type: 'broadcast', event: 'message', payload: {} });
                } catch { /* best-effort */ }
            }
            return NextResponse.json({ success: true });
        } else if (action === 'request') {
            const friend = String(target || '').toLowerCase();
            const senderWallet = wallet.toLowerCase();
            if (!/^0x[a-f0-9]{40}$/.test(friend) || friend === senderWallet) return NextResponse.json({ error: 'Invalid target' }, { status: 400 });
            if (await isBlockedBetween(db, senderWallet, friend)) {
                return NextResponse.json({ error: 'Cannot send friend request to a blocked user' }, { status: 403 });
            }

            // Check existing relationship state in both directions
            const [fwd, rev] = await Promise.all([
                db.from('friendships').select('id, status').eq('user_address', senderWallet).eq('friend_address', friend).maybeSingle(),
                db.from('friendships').select('id, status').eq('user_address', friend).eq('friend_address', senderWallet).maybeSingle(),
            ]);

            // Already accepted friends in either direction
            if (fwd.data?.status === 'accepted' || rev.data?.status === 'accepted') {
                // If there's an unnecessary pending duplicate, clean it up
                if (fwd.data?.status === 'pending') await db.from('friendships').delete().eq('id', fwd.data.id);
                if (rev.data?.status === 'pending') await db.from('friendships').delete().eq('id', rev.data.id);
                return NextResponse.json({ success: true, status: 'accepted' });
            }

            // Reverse request already exists: accept it directly
            if (rev.data?.status === 'pending') {
                await db.from('friendships').update({ status: 'accepted' }).eq('id', rev.data.id);
                return NextResponse.json({ success: true, status: 'accepted' });
            }

            // Forward request already pending
            if (fwd.data?.status === 'pending') {
                return NextResponse.json({ success: true, status: 'pending' });
            }

            // Respect target player's privacy preference (`allow_requests = false`)
            const { data: targetPrefs, error: prefsErr } = await db
                .from('players')
                .select('allow_requests')
                .eq('wallet_address', friend)
                .maybeSingle();
            if (!prefsErr && targetPrefs && targetPrefs.allow_requests === false) {
                return NextResponse.json(
                    { error: 'This pilot is not accepting friend requests' },
                    { status: 403 },
                );
            }

            // Fresh wallets have no players row yet — provision both sender & target before the
            // FK-checked upsert so friending new users doesn't 500.
            const provSenderErr = await ensurePlayerRow(senderWallet);
            if (provSenderErr) return NextResponse.json({ error: provSenderErr }, { status: 400 });
            const provErr = await ensurePlayerRow(friend);
            if (provErr) return NextResponse.json({ error: provErr }, { status: 400 });
            const { error } = await db.from('friendships').upsert({
                user_address: senderWallet, friend_address: friend, status: 'pending',
            }, { onConflict: 'user_address,friend_address' });
            if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        } else return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
        return NextResponse.json({ success: true });
    } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
}
