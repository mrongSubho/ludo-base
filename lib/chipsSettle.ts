/* eslint-disable @typescript-eslint/no-unused-vars -- lint burn-down quarantine 2026-09-23 */
/**
 * MatchPool EIP-712 helpers — must match contracts/src/MatchPool.sol exactly.
 *
 * Domain: EIP712Domain(name="LudoBase MatchPool", version="1", chainId, verifyingContract)
 * Struct hashes use the same abi.encode layout as the contract (not nested
 * Solidity structs for settle — planHash is a flat bytes32).
 *
 * Edge co-signer key lives in server env only (EDGE_SETTLE_PRIVATE_KEY).
 * Never expose this key to the client. Phase-1 single-key Sepolia; mainnet = HSM.
 */
import {
    type Address,
    type Hex,
    encodeAbiParameters,
    encodePacked,
    keccak256,
    parseAbiParameters,
    toBytes,
    toHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { parseChainId, type SupportedChainId } from "@/lib/chains";

export const MATCH_POOL_DOMAIN_NAME = "LudoBase MatchPool";
export const EIP712_VERSION = "1";

export const LOBBY_TYPEHASH = keccak256(
    toBytes(
        "LobbyTicket(bytes32 poolId,bytes32 roomCode,bytes32 matchId,address host,bytes32 seatsHash,uint8 gameMode,uint8 shape,uint8 maxSeats,uint8 poolKind,uint128 entryFee,uint128 protocolBps,uint128 burnBps,uint64 lobbyTtl,uint64 issuedAt)",
    ),
);
export const SETTLE_TYPEHASH = keccak256(
    toBytes(
        "ChipsMatchSettle(bytes32 poolId,bytes32 planHash,uint256 nonce,uint64 deadline,address authority)",
    ),
);
export const ABANDON_TYPEHASH = keccak256(
    toBytes(
        "ChipsMatchAbandon(bytes32 poolId,address accusedSeat,uint8 reason,uint64 seqAtDisconnect,uint8 afkStrikes,uint64 deadline)",
    ),
);

export interface LobbyTicketFields {
    poolId: Hex;
    roomCode: Hex;
    matchId: Hex;
    host: Address;
    seatsHash: Hex;
    gameMode: number;
    /** Declared pool shape (MatchPool.PoolShape). Signed so a host cannot
     *  swap it after issuance to unlock the other payout branch. */
    shape: number;
    maxSeats: number;
    poolKind: number;
    entryFee: bigint;
    protocolBps: bigint;
    burnBps: bigint;
    lobbyTtl: bigint;
    issuedAt: bigint;
}

export interface PayoutEntry {
    addr: Address;
    amount: bigint;
}

export function domainSeparator(matchPool: Address, chainId: SupportedChainId): Hex {
    return keccak256(
        encodeAbiParameters(
            parseAbiParameters("bytes32, bytes32, bytes32, uint256, address"),
            [
                keccak256(
                    toBytes(
                        "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)",
                    ),
                ),
                keccak256(toBytes(MATCH_POOL_DOMAIN_NAME)),
                keccak256(toBytes(EIP712_VERSION)),
                BigInt(chainId),
                matchPool,
            ],
        ),
    );
}

export function eip712Digest(domainSep: Hex, structHash: Hex): Hex {
    return keccak256(encodePacked(["string", "bytes32", "bytes32"], ["\x19\x01", domainSep, structHash]));
}

export function lobbyTicketStructHash(t: LobbyTicketFields): Hex {
    return keccak256(
        encodeAbiParameters(
            parseAbiParameters(
                "bytes32, bytes32, bytes32, bytes32, address, bytes32, uint8, uint8, uint8, uint8, uint128, uint128, uint128, uint64, uint64",
            ),
            [
                LOBBY_TYPEHASH,
                t.poolId,
                t.roomCode,
                t.matchId,
                t.host,
                t.seatsHash,
                t.gameMode,
                t.shape,
                t.maxSeats,
                t.poolKind,
                t.entryFee,
                t.protocolBps,
                t.burnBps,
                t.lobbyTtl,
                t.issuedAt,
            ],
        ),
    );
}

export function lobbyTicketDigest(
    t: LobbyTicketFields,
    matchPool: Address,
    chainId: SupportedChainId,
): Hex {
    return eip712Digest(domainSeparator(matchPool, chainId), lobbyTicketStructHash(t));
}

/** MatchPool.settleStructHash — keccak(abi.encode(Payout[])) then flat settle struct. */
export function payoutPlanHash(plan: PayoutEntry[]): Hex {
    const encoded = encodeAbiParameters(
        [
            {
                type: "tuple[]",
                components: [
                    { name: "addr", type: "address" },
                    { name: "amount", type: "uint256" },
                ],
            },
        ] as const,
        [plan.map((p) => ({ addr: p.addr, amount: p.amount }))],
    );
    return keccak256(encoded);
}

export function settleStructHash(params: {
    poolId: Hex;
    planHash: Hex;
    nonce: bigint;
    deadline: bigint;
    authority: Address;
}): Hex {
    return keccak256(
        encodeAbiParameters(
            parseAbiParameters("bytes32, bytes32, bytes32, uint256, uint64, address"),
            [
                SETTLE_TYPEHASH,
                params.poolId,
                params.planHash,
                params.nonce,
                params.deadline,
                params.authority,
            ],
        ),
    );
}

export function settleDigest(
    params: {
        poolId: Hex;
        plan: PayoutEntry[];
        nonce: bigint;
        deadline: bigint;
        authority: Address;
    },
    matchPool: Address,
    chainId: SupportedChainId,
): Hex {
    const planHash = payoutPlanHash(params.plan);
    const structHash = settleStructHash({
        poolId: params.poolId,
        planHash,
        nonce: params.nonce,
        deadline: params.deadline,
        authority: params.authority,
    });
    return eip712Digest(domainSeparator(matchPool, chainId), structHash);
}

/** MatchPool.AbandonReason. Must stay in sync with contracts/src/MatchPool.sol. */
export const ABANDON_REASON = {
    AfkDisconnect: 0,
    HostWithheld: 1,
} as const;

export function abandonDigest(
    params: {
        poolId: Hex;
        accusedSeat: Address;
        reason: number;
        seqAtDisconnect: bigint;
        afkStrikes: number;
        deadline: bigint;
    },
    matchPool: Address,
    chainId: SupportedChainId,
): Hex {
    const structHash = keccak256(
        encodeAbiParameters(
            parseAbiParameters("bytes32, bytes32, address, uint8, uint64, uint8, uint64"),
            [
                ABANDON_TYPEHASH,
                params.poolId,
                params.accusedSeat,
                params.reason,
                params.seqAtDisconnect,
                params.afkStrikes,
                params.deadline,
            ],
        ),
    );
    return eip712Digest(domainSeparator(matchPool, chainId), structHash);
}

/** Seats hash binding used in lobby tickets (matches createPool). */
export function seatsHash(seatWallets: Address[], seatColors: number[]): Hex {
    return keccak256(
        encodeAbiParameters(parseAbiParameters("address[], uint8[]"), [seatWallets, seatColors]),
    );
}

export function edgeSettlePrivateKey(): Hex {
    const pk = process.env.EDGE_SETTLE_PRIVATE_KEY;
    if (!pk) throw new Error("EDGE_SETTLE_PRIVATE_KEY not configured");
    return (pk.startsWith("0x") ? pk : `0x${pk}`) as Hex;
}

export function edgeSignerAddress(): Address {
    return privateKeyToAccount(edgeSettlePrivateKey()).address;
}

export async function edgeSign(digest: Hex): Promise<Hex> {
    const account = privateKeyToAccount(edgeSettlePrivateKey());
    return (await account.sign({ hash: digest })) as Hex;
}

export function parseRequestedChainId(input: unknown): SupportedChainId {
    const n = parseChainId(input);
    if (n == null) throw new Error("Unsupported chainId");
    return n;
}

export function toHex32(s: string): Hex {
    if (/^0x[0-9a-fA-F]{64}$/.test(s)) return s as Hex;
    return keccak256(toBytes(s));
}

export function buildSettleTypedData(params: {
    poolId: Hex;
    planHash: Hex;
    nonce: bigint;
    deadline: bigint;
    authority: Address;
    matchPool: Address;
    chainId: SupportedChainId;
}) {
    return {
        domain: {
            name: MATCH_POOL_DOMAIN_NAME,
            version: EIP712_VERSION,
            chainId: params.chainId,
            verifyingContract: params.matchPool,
        },
        types: {
            ChipsMatchSettle: [
                { name: "poolId", type: "bytes32" },
                { name: "planHash", type: "bytes32" },
                { name: "nonce", type: "uint256" },
                { name: "deadline", type: "uint64" },
                { name: "authority", type: "address" },
            ],
        },
        primaryType: "ChipsMatchSettle",
        message: {
            poolId: params.poolId,
            planHash: params.planHash,
            nonce: params.nonce,
            deadline: params.deadline,
            authority: params.authority,
        },
    } as const;
}

export function buildLobbyTicketTypedData(t: LobbyTicketFields, matchPool: Address, chainId: SupportedChainId) {
    return {
        domain: {
            name: MATCH_POOL_DOMAIN_NAME,
            version: EIP712_VERSION,
            chainId,
            verifyingContract: matchPool,
        },
        types: {
            LobbyTicket: [
                { name: "poolId", type: "bytes32" },
                { name: "roomCode", type: "bytes32" },
                { name: "matchId", type: "bytes32" },
                { name: "host", type: "address" },
                { name: "seatsHash", type: "bytes32" },
                { name: "gameMode", type: "uint8" },
                { name: "shape", type: "uint8" },
                { name: "maxSeats", type: "uint8" },
                { name: "poolKind", type: "uint8" },
                { name: "entryFee", type: "uint128" },
                { name: "protocolBps", type: "uint128" },
                { name: "burnBps", type: "uint128" },
                { name: "lobbyTtl", type: "uint64" },
                { name: "issuedAt", type: "uint64" },
            ],
        },
        primaryType: "LobbyTicket",
        message: {
            poolId: t.poolId,
            roomCode: t.roomCode,
            matchId: t.matchId,
            host: t.host,
            seatsHash: t.seatsHash,
            gameMode: t.gameMode,
            shape: t.shape,
            maxSeats: t.maxSeats,
            poolKind: t.poolKind,
            entryFee: t.entryFee,
            protocolBps: t.protocolBps,
            burnBps: t.burnBps,
            lobbyTtl: t.lobbyTtl,
            issuedAt: t.issuedAt,
        },
    } as const;
}
