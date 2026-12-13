import { NextResponse } from 'next/server';
import { z } from 'zod';
import { allowedAuthDomains, buildSiweMessage, APP_SESSION_TTL_MS } from '@3077/web3/sessionProof';
import { parseChainId, DEFAULT_CHAIN_ID } from '@3077/web3/chains';
import { verifyPersonalSign } from '@3077/web3/walletVerify';
import { pickRandomPilotAvatar } from '@3077/protocol/avatars';
import { issueAppSession, validateCsrf } from '@3077/server/sessionV2';
import { serviceDb } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';

const siweVerifySchema = z
    .object({
        domain: z.string().trim().min(1).max(255),
        address: z.string().trim().min(1).max(128),
        nonce: z.string().trim().min(1).max(256),
        issuedAt: z.string().trim().min(1).max(128),
        expirationTime: z.string().trim().min(1).max(128),
        signature: z.string().trim().min(1).max(4096),
        chainId: z.union([z.number(), z.string()]).optional(),
        message: z.string().max(4096).optional(),
    })
    .passthrough();

/**
 * SIWE app session for chat / profile / settings.
 * NOT for match moves (those use match_sessions / move-auth).
 *
 * Unified on Session v2 (`sessions` table) with atomic nonce consumption via
 * `siwe_used_nonces` (handling Postgres 23505 -> 409) so cookie and returned
 * `sessionId` carry the exact same revocable token.
 */
export async function POST(request: Request) {
    try {
        if (!validateCsrf(request)) {
            return NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 });
        }

        const parsed = await parseJsonBody(request, siweVerifySchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;
        const { domain, address, nonce, issuedAt, expirationTime, signature } = body;
        // Dual-chain gate: explicit chain ids must be allowlisted (84532/8453).
        // Absent = mainnet default (existing sessions keep verifying).
        if (body.chainId !== undefined && parseChainId(body.chainId) === null) {
            return NextResponse.json({ error: 'Unsupported chain' }, { status: 400 });
        }
        const chainId = parseChainId(body.chainId) ?? DEFAULT_CHAIN_ID;
        if (nonce.length < 8 || /[\r\n\s]/.test(nonce)) {
            return NextResponse.json({ error: 'Invalid nonce format' }, { status: 400 });
        }
        const nowMs = Date.now();
        const issuedMs = new Date(issuedAt).getTime();
        const expMs = new Date(expirationTime).getTime();
        if (!Number.isFinite(issuedMs) || !Number.isFinite(expMs)) {
            return NextResponse.json({ error: 'Invalid timestamp' }, { status: 400 });
        }
        if (issuedMs > nowMs + 60_000 || nowMs - issuedMs > 5 * 60_000) {
            return NextResponse.json({ error: 'Sign-in timestamp expired' }, { status: 400 });
        }
        if (expMs <= nowMs) {
            return NextResponse.json({ error: 'Already expired' }, { status: 400 });
        }
        if (expMs > nowMs + APP_SESSION_TTL_MS + 60_000) {
            return NextResponse.json({ error: 'Expiration too far' }, { status: 400 });
        }

        // SEC-21 (1): the domain must be one we are actually serving.
        const host = request.headers.get('host') || '';
        const allowed = allowedAuthDomains(host);
        if (!allowed.has(String(domain).toLowerCase())) {
            console.warn('[siwe] rejected domain', JSON.stringify({ domain, host }));
            return NextResponse.json({ error: 'Domain not allowed' }, { status: 401 });
        }

        const message = buildSiweMessage({
            domain,
            address,
            issuedAt,
            expirationTime,
            nonce,
            chainId,
        });
        if (body.message && body.message !== message) {
            return NextResponse.json({ error: 'Message mismatch' }, { status: 401 });
        }

        // 6492-aware: plain ecrecover for EOAs, universal-validator
        // (1271 + counterfactual 6492) for smart accounts on the message chain.
        const verdict = await verifyPersonalSign({
            address: String(address),
            message,
            signature,
            chainId,
        });
        if (!verdict.ok) {
            const error = verdict.code === 'ecrecover-invalid' ? 'Invalid signature' : 'Signer mismatch';
            return NextResponse.json({ error, code: verdict.code }, { status: 401 });
        }
        const recovered = String(address).toLowerCase();

        const db = serviceDb();
        // Provision player row idempotently before issuing session
        const { error: playerError } = await db
            .from('players')
            .upsert(
                { wallet_address: recovered, avatar_url: pickRandomPilotAvatar() },
                { onConflict: 'wallet_address', ignoreDuplicates: true },
            );
        if (playerError) {
            console.error('[siwe] player provision failed', JSON.stringify({
                code: playerError.code, message: playerError.message, hint: playerError.hint,
            }));
            return NextResponse.json({ error: 'Could not provision profile' }, { status: 500 });
        }

        // SEC-21 (2) + M6: Atomic single-use nonce claim via primary-key insert.
        // Also check legacy app_sessions so pre-migration nonces cannot be replayed.
        const { data: legacyNonce } = await db
            .from('app_sessions')
            .select('id')
            .eq('nonce', String(nonce))
            .limit(1);
        if (legacyNonce && legacyNonce.length > 0) {
            return NextResponse.json({ error: 'Nonce already used' }, { status: 409 });
        }

        const { error: nonceErr } = await (db as unknown as {
            from: (t: string) => { insert: (v: Record<string, unknown>) => Promise<{ error: { code?: string; message?: string } | null }> };
        })
            .from('siwe_used_nonces')
            .insert({ nonce: String(nonce), wallet_address: recovered });

        if (nonceErr) {
            if (nonceErr.code === '23505') {
                return NextResponse.json({ error: 'Nonce already used' }, { status: 409 });
            }
            console.error('[siwe] nonce claim failed', JSON.stringify({
                code: nonceErr.code, message: nonceErr.message,
            }));
            return NextResponse.json({ error: 'Could not create session' }, { status: 500 });
        }

        // Revoke any legacy app_sessions rows so prior legacy sessions cannot outlive re-login.
        await db
            .from('app_sessions')
            .update({ revoked_at: new Date().toISOString() })
            .eq('wallet_address', recovered)
            .is('revoked_at', null);

        // Issue one canonical Session v2 token used by both JSON response and HttpOnly cookie.
        const { token, session, cookieHeader } = await issueAppSession({ wallet: recovered });

        const response = NextResponse.json({
            success: true,
            token,
            sessionId: token,
            expiresAt: session.expires_at,
            idleExpiresAt: session.idle_expires_at,
            wallet: recovered,
        });
        response.headers.append('Set-Cookie', cookieHeader);
        return response;
    } catch (err) {
        console.error('[siwe] unhandled', (err as Error)?.stack || String(err));
        return NextResponse.json({ error: 'Sign-in failed' }, { status: 500 });
    }
}
