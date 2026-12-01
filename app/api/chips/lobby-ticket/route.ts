import { NextResponse } from 'next/server';

/**
 * Retired in S5: MatchPool lobby ticket minting is replaced by ArenaVault escrow
 * + server-owned MatchRoom lobbies (`arena_vault_commit_match`). Historical
 * MatchPool prize claims remain available via ClaimHub.
 */
export async function POST() {
    return NextResponse.json(
        {
            error: 'Retired endpoint: new matches use ArenaVault server-owned escrow.',
            code: 'RETIRED_ENDPOINT',
        },
        { status: 410 },
    );
}
