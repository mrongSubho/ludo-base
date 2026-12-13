import { NextResponse } from "next/server";
import { z } from "zod";
import type { Address, Hex } from "viem";
import { parseJsonBody } from "@/lib/apiValidation";
import {
    edgeSign,
    parseRequestedChainId,
    payoutPlanHash,
    settleDigest,
    abandonDigest,
    ABANDON_REASON,
} from "@3077/web3/chipsSettle";
import { ACTIVE_CHAIN_ID } from "@3077/web3/chains";
import { TEAM_ID } from "@3077/engine/constants";
import { matchPoolAddress } from "@3077/web3/chips";
import { requireAppSession, serviceDb } from "@3077/server/serverAuth";
import {
    AFK_STALE_MS,
    AFK_STRIKES_REQUIRED,
    POOL_STATUS,
    PoolAuthorityError,
    assertSettleable,
    deriveSettlePlan,
    settleNonceFor,
    readPoolSummary,
    requireAuthority,
    resolveDeadline,
} from "@3077/server/poolAuthority";

const settleProposeSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        chainId: z.union([z.number(), z.string()]).optional(),
        poolId: z.string().trim().min(1).max(200),
        winners: z.array(z.string()).optional(),
        winnerAddresses: z.array(z.string()).optional(),
        split: z.string().optional(),
        deadline: z.union([z.string(), z.number()]).optional(),
    })
    .passthrough();

const abandonSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        chainId: z.union([z.number(), z.string()]).optional(),
        poolId: z.string().trim().min(1).max(200),
        accusedSeat: z.string().trim().min(1).max(128),
        reason: z.string().optional(),
    })
    .passthrough();

/**
 * POST /api/chips/settle/propose
 * Builds the canonical settle payload and returns the Edge co-signature (Mode A).
 * Host signs client-side with the same digest; anyone may submit settlePool.
 */
export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, settleProposeSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;
        const {
            walletAddress,
            sessionId,
            chainId: chainRaw,
            poolId,
            winners: winnersRaw,
            winnerAddresses,
            split,
        } = body;

        const winners = (Array.isArray(winnerAddresses) && winnerAddresses.length > 0)
            ? winnerAddresses
            : (Array.isArray(winnersRaw) ? winnersRaw : []);

        if (!poolId || !Array.isArray(winners) || winners.length === 0) {
            return NextResponse.json({ error: "Missing settle fields" }, { status: 400 });
        }

        // ── Auth ──────────────────────────────────────────────────────────
        // The caller must be the pool authority recorded ON-CHAIN. Previously
        // the only gate was "any valid session" and `authority` was taken from
        // the request body, so anyone could nominate themselves as host; and
        // because MatchPool.settlePool has no msg.sender check and skips the
        // host signature entirely in Mode B, a valid session was enough to
        // take 100% of the prize fund plus the slashed host bond (SEC-04).
        const wallet = await requireAppSession(walletAddress, sessionId);
        if (!wallet) {
            return NextResponse.json({ error: "Invalid session" }, { status: 401 });
        }

        const chainId = parseRequestedChainId(chainRaw ?? ACTIVE_CHAIN_ID);
        const pool = matchPoolAddress();
        if (!pool) {
            return NextResponse.json({ error: "MatchPool not configured" }, { status: 503 });
        }

        // ── Server-owned state ────────────────────────────────────────────
        const summary = await readPoolSummary(String(poolId), chainId);
        requireAuthority(summary, wallet);
        assertSettleable(summary);

        // Derive & verify winners against authoritative match_states so a dishonest host
        // cannot co-sign a settlement before the match finishes or name themselves winner.
        const verifiedWinners = await verifyAuthoritativePoolWinners(
            String(poolId),
            winners.map((w: unknown) => String(w).toLowerCase()),
        );

        const plan = deriveSettlePlan(
            summary,
            verifiedWinners,
            split === "podium" || split === "team" ? split : "auto",
        );

        const deadline = resolveDeadline(summary, body?.deadline);
        const nonce = settleNonceFor(summary);

        const params = {
            poolId: String(poolId) as Hex,
            plan,
            nonce,
            deadline,
            authority: summary.authority,
        };

        const digest = settleDigest(params, pool, chainId);
        const edgeSig = await edgeSign(digest);

        const wirePlan = plan.map((p) => ({
            addr: p.addr,
            amount: p.amount.toString(),
        }));

        return NextResponse.json({
            poolId: params.poolId,
            planHash: payoutPlanHash(plan),
            nonce: params.nonce.toString(),
            deadline: params.deadline.toString(),
            authority: params.authority,
            digest,
            edgeSig,
            /** Host signs the same digest (EIP-712 / eth_sign raw). */
            hostSignsDigest: digest,
            chainId,
            matchPool: pool,
            plan: wirePlan,
            // Informational only: Mode B is derived from block.timestamp by the
            // contract, not chosen by the caller.
            modeB: false,
        });
    } catch (err) {
        if (err instanceof PoolAuthorityError) {
            return NextResponse.json({ error: err.message }, { status: err.status });
        }
        console.error("settle/propose error", err);
        return NextResponse.json(
            { error: err instanceof Error ? err.message : "settle propose failed" },
            { status: 500 },
        );
    }
}

/**
 * POST /api/chips/abandon
 * Edge-only abandon evidence (HIGH-2: Edge-only = full refund, no burn).
 */
export async function PUT(request: Request) {
    try {
        const parsed = await parseJsonBody(request, abandonSchema);
        if (!parsed.ok) return parsed.response;
        const { walletAddress, sessionId, chainId: chainRaw, poolId, accusedSeat, reason } =
            parsed.data;

        // ── Auth ──────────────────────────────────────────────────────────
        // This handler had NO authentication at all. MatchPool.submitAbandon
        // requires only an edge signature, so any anonymous caller could obtain
        // one and cancel a Locked wagered pool, refunding the host bond without
        // slashing it (SEC-03).
        const wallet = await requireAppSession(walletAddress, sessionId);
        if (!wallet) {
            return NextResponse.json({ error: "Invalid session" }, { status: 401 });
        }

        const chainId = parseRequestedChainId(chainRaw ?? ACTIVE_CHAIN_ID);
        const pool = matchPoolAddress();
        if (!pool) {
            return NextResponse.json({ error: "MatchPool not configured" }, { status: 503 });
        }

        // ── Server-owned state ────────────────────────────────────────────
        const summary = await readPoolSummary(String(poolId), chainId);
        const authority = requireAuthority(summary, wallet);

        if (summary.status !== POOL_STATUS.Locked) {
            throw new PoolAuthorityError(
                `pool must be Locked to abandon (status ${summary.status})`,
                409,
            );
        }

        const accused = String(accusedSeat).toLowerCase() as Address;
        if (accused === authority.toLowerCase()) {
            throw new PoolAuthorityError("cannot abandon the authority seat", 403);
        }

        const evidence = await deriveAbandonEvidence(String(poolId), accused, summary.settleBy);

        // SEC-03c: the declared cause is part of the signed payload, and the
        // contract enforces its precondition (AFK strikes) against it. An AFK
        // abandon is only signed once the strike threshold is genuinely met, so
        // there is never a reason that fails on-chain.
        if (evidence.afkStrikes < AFK_STRIKES_REQUIRED) {
            throw new PoolAuthorityError(
                `accused seat has ${evidence.afkStrikes} strike(s); ${AFK_STRIKES_REQUIRED} required for an AFK abandon`,
                400,
            );
        }

        const params = {
            poolId: String(poolId) as Hex,
            accusedSeat: accused,
            reason: ABANDON_REASON.AfkDisconnect,
            seqAtDisconnect: evidence.seqAtDisconnect,
            afkStrikes: evidence.afkStrikes,
            deadline: evidence.deadline,
        };
        const digest = abandonDigest(params, pool, chainId);
        const edgeSig = await edgeSign(digest);

        return NextResponse.json({
            reason: reason === "dual" ? "dual" : "edge-only",
            digest,
            edgeSig,
            hostSig: null,
            burnSplit: false,
            params: {
                poolId: params.poolId,
                accusedSeat: params.accusedSeat,
                reason: ABANDON_REASON.AfkDisconnect,
                seqAtDisconnect: params.seqAtDisconnect.toString(),
                afkStrikes: params.afkStrikes,
                deadline: params.deadline.toString(),
            },
        });
    } catch (err) {
        if (err instanceof PoolAuthorityError) {
            return NextResponse.json({ error: err.message }, { status: err.status });
        }
        console.error("abandon sign error", err);
        return NextResponse.json(
            { error: err instanceof Error ? err.message : "abandon sign failed" },
            { status: 500 },
        );
    }
}

/**
 * Derive abandon evidence from our own state rather than the request body.
 *
 * `afkStrikes` must clear the AFK threshold the netcode already tracks, and the
 * disconnect must actually be stale, so a host cannot manufacture an abandon for
 * a live opponent. The seat list comes from the indexer cache, which may lag —
 * so a missing seat is not fatal, but a present-and-authoritative one is
 * checked.
 */
async function resolveMatchIdForPool(poolId: string): Promise<string | undefined> {
    const supabase = serviceDb();
    const { data: byMeta } = await supabase
        .from("matches")
        .select("id")
        .or(`room_code.eq.${poolId},metadata->>poolId.eq.${poolId}`)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
    if (byMeta?.id) return String(byMeta.id);
    const { data: live } = await supabase
        .from("live_matches")
        .select("match_id")
        .eq("room_code", poolId)
        .maybeSingle();
    return live?.match_id ? String(live.match_id) : undefined;
}

async function verifyAuthoritativePoolWinners(
    poolId: string,
    claimedWinners: string[],
): Promise<string[]> {
    const supabase = serviceDb();
    const matchId = await resolveMatchIdForPool(poolId);
    if (!matchId) {
        throw new PoolAuthorityError("No canonical match found for this poolId", 404);
    }
    const { data: stateRow } = await supabase
        .from("match_states")
        .select("state, player_seats")
        .eq("match_id", matchId)
        .maybeSingle();
    const stateObj = (stateRow?.state ?? null) as {
        winner?: unknown;
        winners?: unknown;
        playerCount?: string;
    } | null;
    const stateWinner = stateObj?.winner ? String(stateObj.winner) : null;
    if (!stateWinner || stateWinner === "aborted") {
        throw new PoolAuthorityError("Match has not finished with an authoritative winner yet", 409);
    }
    const seats = (stateRow?.player_seats ?? {}) as Record<string, { wallet?: string }>;
    const derived: string[] = [];
    if (stateWinner.startsWith("0x")) {
        derived.push(stateWinner.toLowerCase());
    } else if (stateWinner === "Team 1" || stateWinner === "Team 2") {
        const winTeam = stateWinner === "Team 1" ? 1 : 2;
        for (const c of ["green", "red", "yellow", "blue"] as const) {
            const w = seats[c]?.wallet?.toLowerCase();
            if (TEAM_ID[c] === winTeam && w && /^0x[a-f0-9]{40}$/.test(w)) derived.push(w);
        }
    } else if (seats[stateWinner]?.wallet) {
        derived.push(seats[stateWinner].wallet!.toLowerCase());
        if (stateObj?.playerCount === "2v2" && (stateWinner === "green" || stateWinner === "red" || stateWinner === "yellow" || stateWinner === "blue")) {
            const ally = (["green", "red", "yellow", "blue"] as const).find((c) => c !== stateWinner && TEAM_ID[c] === TEAM_ID[stateWinner]);
            const allyWallet = ally ? seats[ally]?.wallet?.toLowerCase() : undefined;
            if (allyWallet && !derived.includes(allyWallet)) derived.push(allyWallet);
        } else if (stateObj?.playerCount === "4P" && Array.isArray(stateObj.winners)) {
            for (const c of stateObj.winners) {
                const w = seats[String(c)]?.wallet?.toLowerCase();
                if (w && /^0x[a-f0-9]{40}$/.test(w) && !derived.includes(w) && derived.length < 2) derived.push(w);
            }
        }
    }
    if (derived.length === 0) {
        throw new PoolAuthorityError("Unable to map authoritative winner to seated wallet", 409);
    }
    const claimedSet = new Set(claimedWinners.map((w) => w.toLowerCase()));
    if (derived.some((w) => !claimedSet.has(w)) || claimedSet.size !== derived.length) {
        throw new PoolAuthorityError("Claimed winners do not match authoritative match_states winner", 403);
    }
    return derived;
}

async function deriveAbandonEvidence(
    poolId: string,
    accused: string,
    settleBy?: bigint,
): Promise<{ seqAtDisconnect: bigint; afkStrikes: number; deadline: bigint }> {
    const supabase = serviceDb();
    const now = new Date();

    const { data: seats } = await supabase
        .from("chips_pool_seats")
        .select("wallet_address")
        .eq("pool_id", poolId);
    if (Array.isArray(seats) && seats.length > 0) {
        const known = seats.some(
            (r: { wallet_address: string }) =>
                String(r.wallet_address).toLowerCase() === accused,
        );
        if (!known) {
            throw new PoolAuthorityError("accused seat is not seated in this pool", 403);
        }
    }

    const matchId = await resolveMatchIdForPool(poolId);

    let strikes = 0;
    let seqAtDisconnect = BigInt(0);
    if (matchId) {
        const { data: state } = await supabase
            .from("match_states")
            .select("seq, updated_at, state")
            .eq("match_id", matchId)
            .maybeSingle();
        const s = (state?.state ?? {}) as {
            strikes?: Record<string, unknown>;
            afkStats?: Record<string, { totalTriggers?: number }>;
            initialBoardConfig?: { players?: Array<{ color?: string; walletAddress?: string }> };
        };
        let accusedColor = s.initialBoardConfig?.players?.find(
            (p) => String(p.walletAddress || "").toLowerCase() === accused,
        )?.color;
        if (!accusedColor) {
            const { data: seatRow } = await supabase
                .from("match_seats")
                .select("color")
                .eq("match_id", matchId)
                .ilike("wallet_address", accused)
                .maybeSingle();
            if (seatRow?.color) {
                accusedColor = String(seatRow.color);
            }
        }
        strikes = accusedColor
            ? Number(s.strikes?.[accusedColor] ?? s.afkStats?.[accusedColor]?.totalTriggers ?? 0)
            : 0;
        seqAtDisconnect = BigInt(state?.seq ?? 0);
        const updatedAt = state?.updated_at ? new Date(state.updated_at).getTime() : 0;
        if (updatedAt && now.getTime() - updatedAt < AFK_STALE_MS) {
            throw new PoolAuthorityError(
                "match state is still advancing; abandon evidence rejected",
                409,
            );
        }
    }

    if (strikes < AFK_STRIKES_REQUIRED) {
        throw new PoolAuthorityError(
            `accused seat has ${strikes} AFK strike(s); ${AFK_STRIKES_REQUIRED} required`,
            403,
        );
    }

    const rawDeadline = BigInt(Math.floor(now.getTime() / 1000) + 600);
    const clampedDeadline = settleBy && settleBy > BigInt(0) && rawDeadline > settleBy ? settleBy : rawDeadline;

    return {
        seqAtDisconnect,
        afkStrikes: Math.min(strikes, 255),
        deadline: clampedDeadline,
    };
}
