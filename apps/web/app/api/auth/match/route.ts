import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSession } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';
import {
    validateCsrf,
    parseSessionToken,
    issueMatchSession,
    getCapabilitiesForScope,
    type SessionScope,
} from '@3077/server/sessionV2';

const authMatchSchema = z
    .object({
        matchId: z.string().trim().min(1).max(200),
        as: z.enum(['match', 'spectator']).optional(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        if (!validateCsrf(request)) {
            return NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 });
        }

        const auth = await requireSession(request, { scope: 'app' });
        const appToken = parseSessionToken(request);
        if (!auth || !appToken) {
            return NextResponse.json({ error: 'Valid app session required' }, { status: 401 });
        }

        const parsed = await parseJsonBody(request, authMatchSchema);
        if (!parsed.ok) return parsed.response;
        const { matchId, as } = parsed.data;
        const asRole = as === 'spectator' ? 'spectator' : 'match';

        const { token, session, ticket } = await issueMatchSession({
            appSessionToken: appToken,
            matchId,
            scope: asRole,
        });

        const capabilities = getCapabilitiesForScope(session.scope as SessionScope);

        // T3-A4: Never overwrite `__Host-ludo_session` (the 7-day app cookie) with a match/spectator cookie.
        // Deliver match/spectator credentials strictly in the JSON response body.
        return NextResponse.json({
            matchId: session.match_id,
            scope: session.scope,
            seatColor: session.seat_color,
            token, // Token for in-band join frame or bearer
            ticket, // Single-use ticket for wss upgrade URL (?ticket=...)
            expiresAt: session.expires_at,
            idleExpiresAt: session.idle_expires_at,
            capabilities,
        });
    } catch (error) {
        const msg = (error as Error).message;
        const status =
            msg.includes('not a participant') || msg.includes('Spectating is disabled')
                ? 403
                : msg.includes('not found')
                  ? 404
                  : msg.includes('Invalid match ID')
                    ? 400
                    : 401;
        return NextResponse.json({ error: msg }, { status });
    }
}
