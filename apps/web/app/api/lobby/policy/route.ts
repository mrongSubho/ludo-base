import { NextResponse } from 'next/server';

export async function POST() {
    return NextResponse.json(
        {
            error: 'Retired endpoint: lobby join policies are now managed transactionally via /api/lobby/create and /api/lobby/options.',
            code: 'RETIRED_ENDPOINT',
        },
        { status: 410 },
    );
}
