import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAppSession } from "@/lib/serverAuth";
import { parseJsonBody } from "@/lib/apiValidation";
import { dropPushSubscription, savePushSubscription } from "@/lib/pushServer";

const pushSubscribeSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        action: z.enum(["subscribe", "unsubscribe"]).optional(),
        endpoint: z.string().optional(),
        subscription: z.any().optional(),
    })
    .passthrough();

export async function POST(req: NextRequest) {
    try {
        const parsed = await parseJsonBody(req, pushSubscribeSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;
        const wallet = String(body.walletAddress || "").toLowerCase();
        const requester = await requireAppSession(wallet, body.sessionId);
        if (!requester) return NextResponse.json({ error: "Invalid session" }, { status: 401 });

        const action = body.action === "unsubscribe" ? "unsubscribe" : "subscribe";
        const endpoint = String(body.subscription?.endpoint || body.endpoint || "");

        if (action === "unsubscribe") {
            if (!endpoint) return NextResponse.json({ error: "endpoint required" }, { status: 400 });
            // SEC-14: scoped to the session wallet, not the endpoint alone.
            await dropPushSubscription(endpoint, requester);
            return NextResponse.json({ ok: true, action });
        }

        const result = await savePushSubscription(wallet, body.subscription, req.headers.get("user-agent") || undefined);
        if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
        return NextResponse.json({ ok: true, action });
    } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
}
