import { NextRequest, NextResponse } from "next/server";
import { ACTIVE_CHAIN_ID } from "@3077/web3/chains";
import { getCircuitBreaker } from "@3077/web3/circuitBreaker";
import { normalizeWallet } from "@3077/protocol/validation/wallet";
import { requireSessionWallet } from "@3077/server/serverAuth";

/**
 * Wallet activity from Etherscan V2 (active Base chain: 8453 mainnet or 84532 sepolia).
 * Keeps the API key server-side. Requires ETHERSCAN_API_KEY in env.
 */

const CHAIN_ID = String(ACTIVE_CHAIN_ID);
const API = "https://api.etherscan.io/v2/api";

type ScanTx = {
    hash: string;
    from: string;
    to: string;
    value: string;
    timeStamp: string;
    isError: string;
    functionName?: string;
};

type ScanTokenTx = {
    hash: string;
    from: string;
    to: string;
    value: string;
    timeStamp: string;
    tokenDecimal: string;
    tokenSymbol: string;
};

async function scan(params: Record<string, string>) {
    const key = process.env.ETHERSCAN_API_KEY;
    if (!key) return { ok: false as const, error: "ETHERSCAN_API_KEY not set" };
    const breaker = getCircuitBreaker("etherscan:v2", { failureThreshold: 3, cooldownMs: 30_000 });
    const gate = breaker.acquire();
    if (!gate.allowed) return { ok: false as const, error: "explorer temporarily unavailable" };
    const qs = new URLSearchParams({
        chainid: CHAIN_ID,
        apikey: key,
        ...params,
    });
    try {
        const res = await fetch(`${API}?${qs}`, {
            next: { revalidate: 30 },
            signal: AbortSignal.timeout(8_000),
        });
        if (!res.ok) {
            if (res.status >= 500 || res.status === 429) breaker.recordFailure(new Error(`HTTP ${res.status}`));
            return { ok: false as const, error: `explorer HTTP ${res.status}` };
        }
        breaker.recordSuccess();
        const data = await res.json().catch(() => ({}));
        if (data?.status === "1" || data?.result) {
            return { ok: true as const, result: (data.result ?? []) as unknown[] };
        }
        return {
            ok: false as const,
            error: typeof data?.result === "string" ? data.result : "explorer error",
        };
    } catch (err) {
        breaker.recordFailure(err);
        return { ok: false as const, error: "explorer timeout" };
    }
}

export async function GET(req: NextRequest) {
    // SEC-23: validate before anything upstream. Each call spends
    // ETHERSCAN_API_KEY, and this was reachable without a session.
    const wallet = normalizeWallet(req.nextUrl.searchParams.get("wallet"));
    if (!wallet) {
        return NextResponse.json({ error: "wallet required" }, { status: 400 });
    }
    const session = await requireSessionWallet(req, {
        scope: "app",
        expectedWallet: req.nextUrl.searchParams.get("walletAddress") || wallet,
    });
    if (!session) return NextResponse.json({ error: "Session required" }, { status: 401 });
    if (session !== wallet) return NextResponse.json({ error: "Not your wallet" }, { status: 403 });

    const [txs, tokens] = await Promise.all([
        scan({
            module: "account",
            action: "txlist",
            address: wallet,
            sort: "desc",
            page: "1",
            offset: "50",
        }),
        scan({
            module: "account",
            action: "tokentx",
            address: wallet,
            sort: "desc",
            page: "1",
            offset: "50",
        }),
    ]);

    const native = txs.ok
        ? (txs.result as ScanTx[])
              .filter((t) => t.hash && (t.from || t.to))
              .map((t) => ({
                  id: t.hash,
                  kind: t.from?.toLowerCase() === wallet ? "send" : "receive",
                  status: t.isError === "1" ? ("failed" as const) : ("confirmed" as const),
                  token: "ETH" as const,
                  amount: (Number(t.value || "0") / 1e18).toString(),
                  counterparty:
                      t.from?.toLowerCase() === wallet ? t.to || "—" : t.from || "—",
                  hash: t.hash,
                  at: Number(t.timeStamp || "0") * 1000,
              }))
        : [];

    const erc20 = tokens.ok
        ? (tokens.result as ScanTokenTx[])
              .filter((t) => t.hash)
              .map((t) => {
                  const isIn = t.to?.toLowerCase() === wallet;
                  const dec = Number(t.tokenDecimal || "18");
                  const raw = Number(t.value || "0");
                  const amt = dec ? raw / 10 ** dec : raw;
                  const symbol = (t.tokenSymbol || "TOKEN").toUpperCase();
                  return {
                      id: `${t.hash}-tok`,
                      kind: isIn ? ("receive" as const) : ("send" as const),
                      status: "confirmed" as const,
                      token: (symbol === "USDC" || symbol === "CHIPS"
                          ? symbol
                          : symbol === "ETH"
                            ? "ETH"
                            : "CHIPS") as "ETH" | "USDC" | "CHIPS",
                      amount: String(amt),
                      counterparty: isIn ? t.from || "—" : t.to || "—",
                      hash: t.hash,
                      at: Number(t.timeStamp || "0") * 1000,
                  };
              })
        : [];

    return NextResponse.json({
        ok: Boolean(txs.ok || tokens.ok),
        error: txs.ok || tokens.ok ? undefined : txs.error,
        items: [...native, ...erc20],
    });
}
