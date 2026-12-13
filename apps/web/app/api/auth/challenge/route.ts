import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAuthChallenge } from '@3077/server/sessionV2';
import { clientIp } from '@3077/server/rateLimit';
import { parseJsonBody } from '@/lib/apiValidation';

const challengeSchema = z
    .object({
        walletAddress: z.string().trim().max(128).optional().nullable(),
        chainId: z.number().int().positive().optional(),
        domain: z.string().trim().max(255).optional().nullable(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, challengeSchema);
        if (!parsed.ok) return parsed.response;
        const { walletAddress, chainId, domain } = parsed.data;

        const host = request.headers.get('host') || 'play.ludobase.live';
        const userAgent = request.headers.get('user-agent');
        const ip = clientIp(request);

        const challenge = await createAuthChallenge({
            walletAddress: walletAddress ? String(walletAddress) : null,
            host,
            domain: domain ? String(domain) : null,
            userAgent,
            ip,
            chainId: typeof chainId === 'number' ? chainId : undefined,
        });

        return NextResponse.json(challenge);
    } catch (error) {
        console.error('[auth/challenge] error', error);
        return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
}
