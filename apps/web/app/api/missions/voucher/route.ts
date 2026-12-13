import { NextResponse } from "next/server";
import { z } from "zod";
import { issueMissionVoucher } from "@3077/server/missionVoucherIssue";
import { requireAppSession } from "@3077/server/serverAuth";
import { parseJsonBody } from "@/lib/apiValidation";

const missionVoucherSchema = z
    .object({
        walletAddress: z.string().trim().min(1).max(128),
        sessionId: z.string().optional(),
        missionId: z.string().trim().min(1).max(128),
        chainId: z.union([z.number(), z.string()]).optional(),
    })
    .passthrough();

export async function POST(request: Request) {
    try {
        const parsed = await parseJsonBody(request, missionVoucherSchema);
        if (!parsed.ok) return parsed.response;
        const { walletAddress, sessionId, missionId, chainId: chainRaw } = parsed.data;

        const wallet = await requireAppSession(walletAddress, sessionId);
        if (!wallet) {
            return NextResponse.json({ error: "Invalid session" }, { status: 401 });
        }

        const result = await issueMissionVoucher(wallet, missionId, chainRaw);
        if (!result.ok) {
            return NextResponse.json({ error: result.error }, { status: result.status });
        }
        return NextResponse.json(result.issued);
    } catch (err) {
        console.error("mission voucher error", err);
        return NextResponse.json(
            { error: err instanceof Error ? err.message : "voucher failed" },
            { status: 500 },
        );
    }
}
