import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAuthChallenge } from '@/lib/sessionV2';
import { clientIp } from '@/lib/rateLimit';
import { parseJsonBody } from '@/lib/apiValidation';

const challengeSchema = z
    .object({
        walletAddress: z.string().trim().max(128).optional().nullable(),
        chainId: z.number().int().positive().optional(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, challengeSchema);
        if (!parsed.ok) return parsed.response;
        const { walletAddress, chainId } = parsed.data;

        const host = request.headers.get('host') || 'play.ludobase.live';
        const userAgent = request.headers.get('user-agent');
        const ip = clientIp(request);

        const challenge = await createAuthChallenge({
            walletAddress: walletAddress ? String(walletAddress) : null,
            host,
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
