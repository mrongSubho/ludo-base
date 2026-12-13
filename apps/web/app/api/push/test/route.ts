import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAppSession } from "@3077/server/serverAuth";
import { parseJsonBody } from "@/lib/apiValidation";
import { pushConfigured, sendPushToWallet } from "@3077/server/pushServer";

const pushTestSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
    })
    .passthrough();

export async function POST(req: NextRequest) {
    try {
        const parsed = await parseJsonBody(req, pushTestSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;
        const wallet = String(body.walletAddress || "").toLowerCase();
        const requester = await requireAppSession(wallet, body.sessionId);
        if (!requester) return NextResponse.json({ error: "Invalid session" }, { status: 401 });
        if (!pushConfigured()) {
            return NextResponse.json(
                { error: "VAPID keys not configured on this deployment" },
                { status: 503 },
            );
        }
        const result = await sendPushToWallet(wallet, {
            title: "Ludo 3077",
            body: "Push is working. You'll get turn and claim nudges here.",
            url: "/",
            tag: "push-test",
        });
        return NextResponse.json({ ok: true, ...result });
    } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
}
