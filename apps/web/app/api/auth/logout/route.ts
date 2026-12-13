import { NextResponse } from 'next/server';
import { requireSession } from '@3077/server/serverAuth';
import {
    validateCsrf,
    parseSessionToken,
    revokeSessionByToken,
    buildClearCookieHeaders,
} from '@3077/server/sessionV2';

export async function POST(request: Request) {
    try {
        if (!validateCsrf(request)) {
            return NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 });
        }

        // Validate session if present
        const session = await requireSession(request);
        const token = parseSessionToken(request);
        if (token) {
            await revokeSessionByToken(token, session?.wallet ?? null);
        }

        const response = NextResponse.json({ success: true });
        for (const header of buildClearCookieHeaders()) {
            response.headers.append('Set-Cookie', header);
        }
        return response;
    } catch (error) {
        console.error('[auth/logout] error', error);
        return NextResponse.json({ error: 'Logout failed' }, { status: 500 });
    }
}
