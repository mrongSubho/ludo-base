import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAppSession, requireSession } from "@3077/server/serverAuth";
import { parseJsonBody } from "@/lib/apiValidation";
import {
    buildNativePushEndpoint,
    dropPushSubscription,
    saveNativePushSubscription,
    savePushSubscription,
} from "@3077/server/pushServer";

const pushSubscribeSchema = z
    .object({
        walletAddress: z.string().optional(),
        sessionId: z.string().optional(),
        action: z.enum(["subscribe", "unsubscribe"]).optional(),
        platform: z.enum(["web", "ios", "android"]).optional(),
        expoPushToken: z.string().max(512).optional(),
        endpoint: z.string().optional(),
        subscription: z.any().optional(),
    })
    .passthrough();

export async function POST(req: NextRequest) {
    try {
        const parsed = await parseJsonBody(req, pushSubscribeSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;
        const requestedWallet = String(body.walletAddress || "").toLowerCase();
        const sessionAuth = await requireSession(req, {
            scope: "app",
            ...(requestedWallet ? { expectedWallet: requestedWallet } : {}),
        });
        const requester =
            sessionAuth?.wallet ||
            (requestedWallet && body.sessionId ? await requireAppSession(requestedWallet, body.sessionId) : null);
        if (!requester) return NextResponse.json({ error: "Invalid session" }, { status: 401 });

        const action = body.action === "unsubscribe" ? "unsubscribe" : "subscribe";
        const platform = body.platform ?? "web";
        const nativeEndpoint =
            (platform === "ios" || platform === "android") && body.expoPushToken
                ? buildNativePushEndpoint(platform, body.expoPushToken)
                : "";
        const endpoint = String(body.subscription?.endpoint || body.endpoint || nativeEndpoint || "");

        if (action === "unsubscribe") {
            if (!endpoint) return NextResponse.json({ error: "endpoint required" }, { status: 400 });
            // SEC-14: scoped to the session wallet, not the endpoint alone.
            await dropPushSubscription(endpoint, requester);
            return NextResponse.json({ ok: true, action });
        }

        const ua = req.headers.get("user-agent") || undefined;
        if (platform === "ios" || platform === "android") {
            const nativeResult = await saveNativePushSubscription(
                requester,
                { platform, expoPushToken: String(body.expoPushToken || "") },
                ua,
            );
            if (!nativeResult.ok) return NextResponse.json({ error: nativeResult.error }, { status: 400 });
            return NextResponse.json({ ok: true, action, platform, endpoint: nativeResult.endpoint });
        }

        const result = await savePushSubscription(requester, body.subscription, ua);
        if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
        return NextResponse.json({ ok: true, action, platform: "web" });
    } catch (error) {
        return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
}
