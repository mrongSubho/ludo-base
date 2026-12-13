/* eslint-disable @typescript-eslint/no-unused-vars -- lint burn-down quarantine 2026-09-23 */
import { NextResponse } from 'next/server';
import { normalizeWallet } from '@3077/protocol/validation/wallet';
import { getCircuitBreaker } from '@3077/web3/circuitBreaker';

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const raw = searchParams.get('wallet');

    if (!raw) return NextResponse.json({ error: 'No wallet provided' }, { status: 400 });

    // SEC-23: validate BEFORE the upstream call. `wallet` was interpolated into
    // a Neynar URL verbatim, so a crafted value could append query parameters or
    // a second address and make this endpoint request something else with our
    // API key.
    const wallet = normalizeWallet(raw);
    if (!wallet) return NextResponse.json({ error: 'Invalid wallet address' }, { status: 400 });

    const breaker = getCircuitBreaker('external:neynar', {
        failureThreshold: 4,
        cooldownMs: 60_000,
    });
    const gate = breaker.acquire();
    if (!gate.allowed) {
        return NextResponse.json(
            { error: 'Farcaster upstream temporarily unavailable', code: 'CIRCUIT_OPEN' },
            {
                status: 503,
                headers: { 'Retry-After': String(Math.max(1, Math.ceil(gate.retryAfterMs / 1000))) },
            },
        );
    }

    try {
        const response = await fetch(
            `https://api.neynar.com/v2/farcaster/user/bulk-by-address?addresses=${encodeURIComponent(wallet)}`, {
            headers: {
                'accept': 'application/json',
                'api_key': process.env.NEYNAR_API_KEY || ''
            },
            signal: AbortSignal.timeout(8_000),
        });
        if (response.status >= 500 || response.status === 429) {
            breaker.recordFailure(new Error(`Neynar HTTP ${response.status}`));
            return NextResponse.json({ error: 'Farcaster upstream error' }, { status: 502 });
        }
        breaker.recordSuccess();
        const data = await response.json();

        // Extract the user found for this wallet (Case-Insensitive)
        const lowWallet = wallet;
        const userKey = Object.keys(data).find(k => k.toLowerCase() === lowWallet);
        const user = userKey ? data[userKey]?.[0] : null;

        if (user) {
            return NextResponse.json({
                fid: user.fid,
                displayName: user.display_name,
                username: user.username,
                avatarUrl: user.pfp_url
            });
        }
        return NextResponse.json({ error: 'No Farcaster profile found' }, { status: 404 });
    } catch (error) {
        breaker.recordFailure(error);
        return NextResponse.json({ error: 'API failure' }, { status: 500 });
    }
}
