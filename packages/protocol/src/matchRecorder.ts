/**
 * Records a match result and updates the winner's statistics via the secure API.
 * The caller must wallet-sign the canonical payload; the API verifies the signature.
 */
import { buildMatchRecordMessage } from './matchProof';

export type SignMessageFn = (message: string) => Promise<string>;

export async function recordMatchResult(
    winnerAddress: string | null,
    roomCode: string,
    gameMode: string,
    participants: string[],
    matchId: string | undefined,
    signMessage: SignMessageFn,
    /**
     * Per-player capture counts (wallet -> opponent tokens sent home). Included in
     * the signed payload so the server can report daily_capture_2 /
     * weekly_capture_10; omit (or pass an empty map) on clients that cannot
     * compute it and those missions simply do not progress.
     */
    captures?: Record<string, number>
) {
    const issuedAt = new Date().toISOString();
    const wager = 0; // coin awards from this path are XP/history only; wager pot is separate
    const message = buildMatchRecordMessage({
        winnerAddress,
        roomCode,
        gameMode,
        participants,
        wager,
        matchId: matchId || null,
        issuedAt,
        captures,
    });

    console.log('📡 [MatchRecorder] Sending signed request...', { winnerAddress, roomCode, gameMode, participants, matchId });

    try {
        const signature = await signMessage(message);

        const sessionStore = (
            globalThis as unknown as {
                sessionStorage?: {
                    getItem(k: string): string | null;
                    removeItem(k: string): void;
                };
            }
        ).sessionStorage;

        const fixtureId = sessionStore?.getItem('ludo_active_fixture_id') || undefined;
        const warId = sessionStore?.getItem('ludo_active_war_id') || undefined;

        const response = await fetch('/api/match/record', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                winnerAddress,
                roomCode,
                gameMode,
                participants,
                matchId,
                wager,
                captures,
                message,
                signature,
                issuedAt,
                fixtureId,
                warId,
            }),
        });

        const data = (await response.json()) as { error?: string };

        if (!response.ok) {
            console.error('❌ [MatchRecorder] API Error:', data.error);
            return { success: false, error: data.error };
        }

        try {
            sessionStore?.removeItem('ludo_active_fixture_id');
            sessionStore?.removeItem('ludo_active_war_id');
        } catch {
            /* ignore */
        }

        return { success: true };
    } catch (err) {
        console.error('❌ [MatchRecorder] Network/signing error:', err);
        return { success: false, error: err };
    }
}
