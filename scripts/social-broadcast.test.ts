import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hashToken } from '@3077/server/sessionV2';
import { ROOM_PROTOCOL_VERSION } from '@3077/protocol/roomProtocol';
import { CYBER_ORB_PACK, encodeChatDraft, insertDraftEmote, type ChatDraftEmote } from '@3077/tokens/emotes';
import { MatchRoomCore } from '../apps/web/src/room/MatchRoomCore';

class MockWebSocket {
    public messages: string[] = [];
    public readyState = 1;
    private attachment: unknown = null;

    serializeAttachment(value: unknown) {
        this.attachment = JSON.parse(JSON.stringify(value));
    }

    deserializeAttachment(): unknown {
        return this.attachment ? JSON.parse(JSON.stringify(this.attachment)) : null;
    }

    send(data: string) {
        this.messages.push(data);
    }

    close() {
        this.readyState = 3;
    }

    parsed(): Array<Record<string, unknown>> {
        return this.messages.map((m) => JSON.parse(m) as Record<string, unknown>);
    }
}

test('MatchRoomCore handles guest/host t=social frames, stamps color, filters profanity, and enforces rate/role limits', async () => {
    const matchId = '22222222-3333-4444-5555-666666666666';
    const walletA = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const walletB = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const walletSpec = '0xdddddddddddddddddddddddddddddddddddddddd';
    const ticketA = 'ticket-social-a';
    const ticketB = 'ticket-social-b';
    const ticketSpec = 'ticket-social-spec';
    const [hashA, hashB, hashSpec] = await Promise.all([
        hashToken(ticketA),
        hashToken(ticketB),
        hashToken(ticketSpec),
    ]);

    const mockDbSessions = new Map<string, { wallet_address: string; scope: string; match_id: string; seat_color?: string }>([
        [hashA, { wallet_address: walletA, scope: 'match', match_id: matchId, seat_color: 'green' }],
        [hashB, { wallet_address: walletB, scope: 'match', match_id: matchId, seat_color: 'yellow' }],
        [hashSpec, { wallet_address: walletSpec, scope: 'spectator', match_id: matchId }],
    ]);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
        const url = String(input);
        if (url.includes('/rest/v1/match_states')) {
            return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (url.includes('/rest/v1/matches')) {
            return new Response(JSON.stringify([{ match_shape: '1v1', game_mode: 'classic' }]), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            });
        }
        if (url.includes('/rest/v1/match_seats')) {
            return new Response(
                JSON.stringify([
                    { color: 'green', wallet_address: walletA, seat_index: 0 },
                    { color: 'yellow', wallet_address: walletB, seat_index: 1 },
                ]),
                { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
        }
        if (url.includes('/rest/v1/sessions')) {
            const m = url.match(/token_hash=eq\.([a-f0-9]+)/);
            const row = m?.[1] ? mockDbSessions.get(m[1]) : undefined;
            return new Response(
                JSON.stringify(row ? [{ ...row, expires_at: new Date(Date.now() + 60_000).toISOString() }] : []),
                { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
        }
        if (url.includes('/rest/v1/rpc/match_commit_action')) {
            return new Response(JSON.stringify({ ok: true, seq: 0 }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            });
        }
        return new Response('Not found', { status: 404 });
    };

    try {
        const storageMap = new Map<string, unknown>();
        const connectedSockets: MockWebSocket[] = [];
        const mockCtx = {
            storage: {
                get: async (k: string) => storageMap.get(k),
                put: async (k: string, v: unknown) => {
                    storageMap.set(k, v);
                },
                delete: async (k: string) => {
                    storageMap.delete(k);
                },
                setAlarm: async () => {},
            },
            getWebSockets: () => connectedSockets as unknown as WebSocket[],
            acceptWebSocket: (ws: unknown) => {
                connectedSockets.push(ws as MockWebSocket);
            },
        };

        const room = new MatchRoomCore(mockCtx as never, {
            NEXT_PUBLIC_SUPABASE_URL: 'https://test-supabase.mock',
            SUPABASE_SERVICE_ROLE_KEY: 'test-service-key',
        });

        const sockA = new MockWebSocket();
        const sockB = new MockWebSocket();
        const sockSpec = new MockWebSocket();

        for (const [sock, ticket] of [
            [sockA, ticketA],
            [sockB, ticketB],
            [sockSpec, ticketSpec],
        ] as const) {
            (globalThis as unknown as Record<string, unknown>).WebSocketPair = class {
                0 = new MockWebSocket();
                1 = sock;
            };
            await room.fetch(
                new Request(`https://ludobase.com/api/room/${matchId}/ws?ticket=${ticket}`, {
                    headers: { Upgrade: 'websocket' },
                }),
            );
        }

        // 1. Guest (yellow) sends CHAT pretending to be green with profanity
        await room.webSocketMessage(
            sockB as unknown as WebSocket,
            JSON.stringify({
                v: ROOM_PROTOCOL_VERSION,
                t: 'social',
                socialType: 'CHAT',
                payload: { text: 'fuck that roll, classic move', color: 'green' },
            }),
        );

        const chatOnA = sockA.parsed().find((m) => m.t === 'social' && m.socialType === 'CHAT');
        assert.ok(chatOnA, 'Host sockA must receive guest CHAT broadcast');
        assert.equal(chatOnA.fromColor, 'yellow');
        const chatPayload = chatOnA.payload as Record<string, unknown>;
        assert.equal(chatPayload.color, 'yellow');
        assert.equal(chatPayload.text, '**** that roll, classic move');
        assert.equal(
            sockB.parsed().some((m) => m.t === 'social' && m.socialType === 'CHAT'),
            false,
            'Sender socket must not receive echo duplicate',
        );
        assert.ok(
            sockSpec.parsed().some((m) => m.t === 'social' && m.socialType === 'CHAT'),
            'Spectator receives seat social reactions',
        );

        // 2. Guest throws a projectile toward green (attempting to spoof fromColor)
        await room.webSocketMessage(
            sockB as unknown as WebSocket,
            JSON.stringify({
                v: ROOM_PROTOCOL_VERSION,
                t: 'social',
                socialType: 'PROJECTILE',
                payload: { projectileId: 'emp-bomb', fromColor: 'red', toColor: 'green' },
            }),
        );

        const projOnA = sockA.parsed().find((m) => m.t === 'social' && m.socialType === 'PROJECTILE');
        assert.ok(projOnA, 'Host sockA must receive PROJECTILE broadcast');
        assert.equal((projOnA.payload as Record<string, unknown>).fromColor, 'yellow');
        assert.equal((projOnA.payload as Record<string, unknown>).toColor, 'green');

        // 3. Reaction cooldown triggers RATE_LIMITED when guest bursts EMOTE < 800ms after PROJECTILE
        await room.webSocketMessage(
            sockB as unknown as WebSocket,
            JSON.stringify({
                v: ROOM_PROTOCOL_VERSION,
                t: 'social',
                socialType: 'EMOTE',
                payload: { emoteId: 'gl' },
            }),
        );
        const rateRej = sockB.parsed().find((m) => m.t === 'rejected' && m.code === 'RATE_LIMITED');
        assert.ok(rateRej, 'Rapid reaction inside 800ms cooldown must be RATE_LIMITED');

        // 4. Spectator cannot emit t='social' frames (must carry scope:'social' so socket is not torn down)
        await room.webSocketMessage(
            sockSpec as unknown as WebSocket,
            JSON.stringify({
                v: ROOM_PROTOCOL_VERSION,
                t: 'social',
                socialType: 'EMOTE',
                payload: { emoteId: 'gl' },
            }),
        );
        const specRej = sockSpec.parsed().find((m) => m.t === 'rejected' && m.code === 'NOT_AUTHORIZED');
        assert.ok(specRej, 'Spectator social frame must fail with NOT_AUTHORIZED');
        assert.equal(specRej.scope, 'social', 'Social rejections must tag scope: social');

        // 5. App-cookie upgrade followed by in-band match ticket upgrades role to seat & enables social + 1-emote 120-char chat
        const ticketApp = 'ticket-app-cookie-upgrade';
        const hashApp = await hashToken(ticketApp);
        mockDbSessions.set(hashApp, { wallet_address: walletB, scope: 'app', match_id: matchId });
        const sockUpgrade = new MockWebSocket();
        (globalThis as unknown as Record<string, unknown>).WebSocketPair = class {
            0 = new MockWebSocket();
            1 = sockUpgrade;
        };
        await room.fetch(
            new Request(`https://ludobase.com/api/room/${matchId}/ws`, {
                headers: {
                    Upgrade: 'websocket',
                    Cookie: `ludo_session=${ticketApp}`,
                },
            }),
        );
        await room.webSocketMessage(
            sockUpgrade as unknown as WebSocket,
            JSON.stringify({
                v: ROOM_PROTOCOL_VERSION,
                t: 'join',
                as: 'seat',
                token: ticketB,
            }),
        );
        const joinedFrame = sockUpgrade.parsed().find((m) => m.t === 'joined' && m.role === 'seat');
        assert.ok(joinedFrame, 'In-band seat token must upgrade app-cookie socket from spectator to seat');

        const oneEmoteMsg = '[[ludo-emote:/emotes/cyber-orb/orb-glitch.svg|⚡]] gg squad';
        assert.ok(oneEmoteMsg.length <= 120, 'Single-emote chat fits cleanly inside 120-char server cap');
        await room.webSocketMessage(
            sockUpgrade as unknown as WebSocket,
            JSON.stringify({
                v: ROOM_PROTOCOL_VERSION,
                t: 'social',
                socialType: 'CHAT',
                payload: { text: oneEmoteMsg, socialId: 'soc-rich-1' },
            }),
        );
        const richBroadcast = sockA.parsed().find((m) => m.t === 'social' && (m.payload as Record<string, unknown>)?.socialId === 'soc-rich-1');
        assert.ok(richBroadcast, 'Upgraded seat socket must broadcast 1-emote chat to other seats');
        assert.equal((richBroadcast.payload as Record<string, unknown>).text, oneEmoteMsg);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('insertDraftEmote enforces 1 emote per message and <= 120 encoded chars when maxEmotes=1', () => {
    const e1 = CYBER_ORB_PACK.items[0];
    const e2 = CYBER_ORB_PACK.items[1];
    let value = 'gg ';
    let emotes: ChatDraftEmote[] = [];
    const first = insertDraftEmote(e1, value, emotes, 80, 120, 1);
    value = first.value;
    emotes = first.emotes;
    assert.equal(emotes.length, 1);

    const second = insertDraftEmote(e2, value, emotes, 80, 120, 1);
    assert.equal(second.emotes.length, 1, 'Second emote must be blocked when maxEmotes=1');
    assert.equal(second.value, value);
    assert.ok(encodeChatDraft(second.value, second.emotes).length <= 120);
});

test('Client social broadcast, CyberStickers normalization, TeamUp Squad Comms & UI layout invariants', () => {
    const root = process.cwd();
    const ctxSrc = readFileSync(join(root, 'apps/web/hooks/TeamUpContext.tsx'), 'utf8');
    const bcastIdx = ctxSrc.indexOf('const broadcastSocial = useCallback');
    assert.ok(bcastIdx > 0, 'broadcastSocial must exist in TeamUpContext');
    const bcastBlock = ctxSrc.slice(bcastIdx, bcastIdx + 1600);
    assert.doesNotMatch(bcastBlock, /if\s*\(!isHost\)\s*return/);
    assert.match(ctxSrc, /processedSocialIdsRef/, 'TeamUpContext must deduplicate dual-path social deliveries via socialId');
    assert.match(ctxSrc, /dispatchInboundSocial/, 'TeamUpContext must normalize social timestamps on receipt');

    const rcSrc = readFileSync(join(root, 'packages/client/src/netcode/roomClient.ts'), 'utf8');
    assert.match(rcSrc, /this\.role !== 'seat'/, 'RoomClient.sendSocial must guard on joined seat role');
    assert.match(rcSrc, /scope !== 'social'/, 'RoomClient must not tear down match WS on social rejections');

    const panelSrc = [
        'apps/web/app/components/TeamUpMatchPanel.tsx',
        'apps/web/app/components/teamup/TeamSeatViews.tsx',
        'apps/web/app/components/teamup/JoinCodeView.tsx',
        'apps/web/app/components/teamup/InvitePopupSheet.tsx',
        'apps/web/app/components/teamup/SquadCommsSheet.tsx',
    ]
        .map((rel) => readFileSync(join(root, rel), 'utf8'))
        .join('\n');
    assert.match(panelSrc, /grid-cols-3/, '4P rivals box must lay out 3 seats in a single row');
    assert.match(panelSrc, /PilotAvatar/, 'TeamUp seats must render PilotAvatar for avatar:pilot-* cutouts');
    assert.doesNotMatch(panelSrc, /Copy invite link/, 'Standalone Copy invite link removed from main header');
    assert.match(panelSrc, /EmoteTray/, 'TeamUp lobby must embed shared EmoteTray');
    assert.match(panelSrc, /RichChatField/, 'TeamUp lobby must embed shared RichChatField');
    assert.match(panelSrc, /privacyNotice/, 'TeamUp privacy toggles must surface short confirmation popups');
    assert.match(panelSrc, /hasUnreadChat/, 'TeamUp footer Chat button must track unread messages with a notification dot');
    assert.match(panelSrc, /aria-label="Close squad comms"/, 'TeamUp Squad Comms drawer must include a top-right close icon');
    assert.match(panelSrc, /sizeMode/, 'TeamUp player cards must scale smartly with available lobby space');
    assert.match(panelSrc, /LuClipboardPaste/, 'TeamUp Join Code view must include a paste icon button');
    assert.match(panelSrc, /LuCopy/, 'TeamUp room code pill must render a copy icon');
    assert.doesNotMatch(panelSrc, /Copy code ·/, 'TeamUp room code pill must show code + copy icon without Copy code text');

    const boardSrc =
        readFileSync(join(root, 'apps/web/app/components/Board.tsx'), 'utf8') +
        '\n' +
        readFileSync(join(root, 'apps/web/hooks/useBoardRematch.ts'), 'utf8') +
        '\n' +
        readFileSync(join(root, 'apps/web/hooks/useBoardSocialEvents.ts'), 'utf8');
    assert.doesNotMatch(boardSrc, /broadcastAction\(\s*'(?:EMOTE|CHAT|REMATCH)'/);
    assert.match(boardSrc, /broadcastSocial\('EMOTE'/);
    assert.match(boardSrc, /broadcastSocial\('CHAT'/);
    assert.match(boardSrc, /broadcastSocial\('REMATCH'/);
    assert.match(boardSrc, /broadcastSocial\('PROJECTILE'/);

    const overlaysSrc = readFileSync(join(root, 'apps/web/app/components/BoardOverlays.tsx'), 'utf8');
    assert.doesNotMatch(overlaysSrc, /chat-bubble-glyph/, 'BoardOverlays must not render extra glyph icon next to chat/emote messages');

    const pageSrc = readFileSync(join(root, 'apps/web/app/page.tsx'), 'utf8');
    assert.match(pageSrc, /broadcastSocial\('REMATCH'/);

    const packs = JSON.parse(readFileSync(join(root, 'apps/web/public/emotes/packs.json'), 'utf8')) as Array<{ id: string }>;
    assert.equal(packs.some((p) => p.id === 'pepe' || p.id === 'uma'), false);

    const stickerSrc = readFileSync(join(root, 'apps/web/app/components/emotes/CyberStickers.tsx'), 'utf8');
    assert.match(stickerSrc, /normalizeStickerId/);
    assert.match(stickerSrc, /useReducedMotion/);
});
