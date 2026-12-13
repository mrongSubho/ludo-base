import { NextResponse } from 'next/server';
import { z } from 'zod';
import { parseJsonBody } from '@/lib/apiValidation';
import {
    validateCsrf,
    verifyAndConsumeChallenge,
    issueAppSession,
    getCapabilitiesForScope,
} from '@3077/server/sessionV2';

const authVerifySchema = z
    .object({
        challengeId: z.string().trim().min(1).max(200),
        signature: z.string().trim().min(1).max(4096),
        wallet: z.string().trim().min(1).max(128),
        message: z.string().min(1).max(4096),
        chainId: z.number().int().positive().optional(),
        deviceId: z.string().max(256).optional().nullable(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        if (!validateCsrf(request)) {
            return NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 });
        }

        const parsed = await parseJsonBody(request, authVerifySchema);
        if (!parsed.ok) return parsed.response;

        const { challengeId, signature, wallet, message, chainId, deviceId } = parsed.data;

        // Verify and consume the challenge
        const verification = await verifyAndConsumeChallenge({
            challengeId: String(challengeId),
            signature: String(signature),
            wallet: String(wallet),
            message: String(message),
            chainId: typeof chainId === 'number' ? chainId : undefined,
            requestHost: request.headers.get('host') || '',
        });

        if (!verification.ok) {
            return NextResponse.json(
                { error: verification.error || 'Authentication failed', code: verification.code },
                { status: 401 },
            );
        }

        // Issue app session
        const { token, session, cookieHeader } = await issueAppSession({
            wallet: String(wallet),
            deviceId: deviceId ? String(deviceId) : null,
        });

        const capabilities = getCapabilitiesForScope('app');

        const response = NextResponse.json({
            wallet: session.wallet_address,
            sessionId: session.id,
            token, // Provided for webview/bearer capability probe fallback
            scope: session.scope,
            expiresAt: session.expires_at,
            idleExpiresAt: session.idle_expires_at,
            capabilities,
        });

        // Set __Host-ludo_session cookie
        response.headers.append('Set-Cookie', cookieHeader);

        return response;
    } catch (error) {
        console.error('[auth/verify] error', error);
        return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
}
