/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireSession, requireAppSession } from '@3077/server/serverAuth';
import { parseJsonBody } from '@/lib/apiValidation';

const warFixtureSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        fixtureId: z.string().trim().min(1).max(128),
        scheduledAt: z.string().optional(),
        action: z.string().optional(),
    })
    .passthrough();
import { checkRateLimit, rateKey, rateLimitHeaders } from '@3077/server/rateLimit';
import { getWarFixtures, scheduleFixtureTime } from '@3077/server/clan/clanWarService';
import { ClanServiceError } from '@3077/server/clan/clanService';
import { lobbyRpcResponse, notifyRoomLobbySync, runLobbyRpc } from '@/lib/lobby/lobbyServer';

export async function GET(request: Request) {
    try {
        const session = await requireSession(request, 'app');
        if (!session?.wallet) {
            return NextResponse.json({ error: 'Unauthorized: valid app session required' }, { status: 401 });
        }

        const { searchParams } = new URL(request.url);
        const warId = searchParams.get('warId');
        if (!warId) return NextResponse.json({ error: 'warId parameter required' }, { status: 400 });

        const fixtures = await getWarFixtures(warId);
        return NextResponse.json({ fixtures });
    } catch (err: any) {
        console.error('[clans:war:fixture:GET]', err);
        return NextResponse.json({ error: err.message || 'Failed to fetch war fixtures' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, warFixtureSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;
        const authed =
            (await requireSession(request, 'app'))?.wallet ||
            (body.walletAddress && body.sessionId ? await requireAppSession(body.walletAddress, body.sessionId) : null);

        if (!authed) {
            return NextResponse.json({ error: 'Unauthorized: valid app session required' }, { status: 401 });
        }

        const limit = checkRateLimit(rateKey('clans:war:fixture', authed), 30, 60_000);
        if (!limit.ok) {
            return NextResponse.json(
                { error: 'Too many fixture requests', retryAfter: limit.retryAfterSec },
                { status: 429, headers: rateLimitHeaders(limit) },
            );
        }

        const { fixtureId, scheduledAt, action } = body;
        if (!fixtureId) {
            return NextResponse.json({ error: 'fixtureId required' }, { status: 400 });
        }

        if (action === 'deploy') {
            const deployRes = await runLobbyRpc('clan_war_get_or_create_match', {
                p_actor: authed,
                p_fixture_id: String(fixtureId),
            });
            if (deployRes.ok && deployRes.matchId) {
                await notifyRoomLobbySync(String(deployRes.matchId));
            }
            return lobbyRpcResponse(deployRes);
        }

        if (action !== 'confirm' && !scheduledAt) {
            return NextResponse.json({ error: 'scheduledAt required when proposing a time' }, { status: 400 });
        }

        const fixture = await scheduleFixtureTime({
            fixtureId,
            actorWallet: authed,
            scheduledAt,
            action: action === 'confirm' ? 'confirm' : 'propose',
        });

        return NextResponse.json({
            success: true,
            fixture,
            message: fixture.status === 'scheduled_agreed' ? 'Fixture time agreed bilaterally' : 'Schedule proposal sent to opponent',
        });
    } catch (err: any) {
        if (err instanceof ClanServiceError) {
            return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
        }
        console.error('[clans:war:fixture:POST]', err);
        return NextResponse.json({ error: err.message || 'Fixture update failed' }, { status: 500 });
    }
}
