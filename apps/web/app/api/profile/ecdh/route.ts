import { NextResponse } from 'next/server';
import { z } from 'zod';
import { buildEcdhMessage, ecdhKeyFingerprint, isFreshIssuedAt } from '@3077/protocol/matchProof';
import { parseJsonBody } from '@/lib/apiValidation';

const ecdhPostSchema = z
    .object({
        walletAddress: z.string().trim().min(1).max(128),
        publicKey: z.record(z.string(), z.unknown()),
        issuedAt: z.string().trim().min(1).max(128),
        message: z.string().min(1).max(4096),
        signature: z.string().min(1).max(4096),
    })
    .passthrough();
import { verifyPersonalSign } from '@3077/web3/walletVerify';
import { requireSessionWallet, serviceDb, ensurePlayerRow } from '@3077/server/serverAuth';
import { canonicalizeP256Jwk } from '@3077/protocol/validation/ecdhJwk';
import type { Json } from '@3077/protocol/database.types';

/** Recipient ECDH pubkey lookup for DM sealing (service role: ecdh_pubkey is server-only). */
export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const target = (searchParams.get('wallet') || '').toLowerCase();
        if (!/^0x[a-f0-9]{40}$/.test(target)) {
            return NextResponse.json({ error: 'Invalid wallet' }, { status: 400 });
        }
        const expectedWallet = searchParams.get('walletAddress') || undefined;
        const requester = await requireSessionWallet(request, { scope: 'app', expectedWallet });
        if (!requester) return NextResponse.json({ error: 'Invalid session' }, { status: 401 });
        const { data, error } = await serviceDb().from('players')
            .select('ecdh_pubkey').eq('wallet_address', target).maybeSingle();
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        return NextResponse.json({ publicKey: (data?.ecdh_pubkey as unknown) ?? null });
    } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        // T3-A8: Require authenticated app session matching walletAddress before RPC/DB work.
        const sessionWallet = await requireSessionWallet(request, { scope: 'app' });
        if (!sessionWallet) {
            return NextResponse.json({ error: 'Session required' }, { status: 401 });
        }
        const parsed = await parseJsonBody(request, ecdhPostSchema);
        if (!parsed.ok) return parsed.response;
        const { walletAddress, publicKey, issuedAt, message, signature } = parsed.data;
        if (!walletAddress || !publicKey || !issuedAt || !message || !signature || !isFreshIssuedAt(issuedAt)) {
            return NextResponse.json({ error: 'Missing or expired key proof' }, { status: 401 });
        }
        if (String(walletAddress).toLowerCase() !== sessionWallet) {
            return NextResponse.json({ error: 'Session wallet mismatch' }, { status: 403 });
        }
        // Recompute the fingerprint server-side: the signed text binds the
        // key without ever displaying the raw blob in the wallet popup.
        const expected = buildEcdhMessage(String(walletAddress), await ecdhKeyFingerprint(publicKey), issuedAt);
        if (message !== expected) return NextResponse.json({ error: 'Message mismatch' }, { status: 401 });
        // 6492-aware (EOA ecrecover + 1271/6492 validator on Base 8453).
        // Same broken primitive caused the ECDH half of the signing storm.
        const verdict = await verifyPersonalSign({
            address: String(walletAddress),
            message,
            signature,
        });
        if (!verdict.ok) {
            const error = verdict.code === 'ecrecover-invalid' ? 'Invalid signature' : 'Signer mismatch';
            return NextResponse.json({ error, code: verdict.code }, { status: 401 });
        }
        const recovered = String(walletAddress).toLowerCase();
        // SEC-25: rebuild the key from the four accepted fields. The posted
        // object used to be persisted verbatim, so `{ ..., d }` wrote the
        // private scalar to players.ecdh_pubkey and GET handed it back out.
        const canonical = canonicalizeP256Jwk(publicKey);
        if (!canonical.ok) {
            return NextResponse.json({ error: canonical.error }, { status: 400 });
        }
        // T3-C11: Verify the JWK point actually lies on the P-256 curve before storing.
        try {
            await crypto.subtle.importKey(
                'jwk',
                canonical.key,
                { name: 'ECDH', namedCurve: 'P-256' },
                true,
                [],
            );
        } catch {
            return NextResponse.json({ error: 'Invalid P-256 public key point' }, { status: 400 });
        }

        const provErr = await ensurePlayerRow(recovered);
        if (provErr) {
            console.error('[ecdh] player provision failed', recovered, provErr);
            return NextResponse.json({ error: 'Could not provision player profile' }, { status: 500 });
        }

        // Service role: players writes are default-deny; proof is the wallet
        // signature above. Only the canonical key is stored.
        const { error } = await serviceDb().from('players').upsert(
            {
                wallet_address: recovered,
                // ecdh_pubkey is jsonb; CanonicalP256Jwk is a closed interface,
                // so it is widened once, here, rather than given an index
                // signature everywhere it is used.
                ecdh_pubkey: canonical.key as unknown as Json,
            },
            { onConflict: 'wallet_address' },
        );
        if (error) {
            console.error('[ecdh] upsert failed', JSON.stringify({ code: error.code, message: error.message, hint: error.hint }));
            return NextResponse.json({ error: 'Key could not be stored' }, { status: 500 });
        }
        return NextResponse.json({ success: true });
    } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 400 });
    }
}
