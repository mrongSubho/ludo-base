/**
 * R5 — server-side Web Push (VAPID). Real remote push, not just local Notification.
 * Keys: NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT.
 * Send helpers are for turn nudges, claim reminders, WC session events.
 */

import webpush from "web-push";
import { serviceDb } from "./serverAuth";

export type PushPlatform = "web" | "ios" | "android";

export type PushPayload = {
    title: string;
    body: string;
    /** Relative URL or deep-link path opened on tap (default "/"). */
    url?: string;
    tag?: string;
};

export type PushSubscriptionRow = {
    endpoint: string;
    p256dh: string;
    auth: string;
    wallet_address: string;
    platform?: PushPlatform | string;
    expo_push_token?: string | null;
};

let vapidReady: "pending" | "ok" | "missing" = "pending";

function ensureVapid(): boolean {
    if (vapidReady === "ok") return true;
    if (vapidReady === "missing") return false;
    const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;
    const subject = process.env.VAPID_SUBJECT || "mailto:ops@ludo.base";
    if (!publicKey || !privateKey) {
        vapidReady = "missing";
        return false;
    }
    try {
        webpush.setVapidDetails(subject, publicKey, privateKey);
        vapidReady = "ok";
        return true;
    } catch {
        vapidReady = "missing";
        return false;
    }
}

export function pushConfigured(): boolean {
    return ensureVapid() || Boolean(process.env.EXPO_ACCESS_TOKEN || process.env.EXPO_PUSH_ENABLED === "1");
}

const MAX_PUSH_SUBS_PER_WALLET = 5;
const DEFAULT_EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

const ALLOWED_PUSH_HOSTS = [
    /^fcm\.googleapis\.com$/i,
    /^android\.googleapis\.com$/i,
    /^updates\.push\.services\.mozilla\.com$/i,
    /^[a-z0-9-]+\.push\.apple\.com$/i,
    /^web\.push\.apple\.com$/i,
    /^[a-z0-9-]+\.notify\.windows\.com$/i,
];

/** T3-C4: Strict HTTPS Web Push service allowlist to eliminate SSRF. */
export function isAllowedPushEndpoint(raw: string): boolean {
    if (!raw || raw.length > 2048) return false;
    let parsed: URL;
    try {
        parsed = new URL(raw);
    } catch {
        return false;
    }
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password || parsed.port) return false;
    return ALLOWED_PUSH_HOSTS.some((re) => re.test(parsed.hostname));
}

/** Validates ExpoPushToken / ExponentPushToken or raw APNs/FCM registration tokens. */
export function isValidNativePushToken(raw: string): boolean {
    const trimmed = String(raw || "").trim();
    if (!trimmed || trimmed.length < 16 || trimmed.length > 512) return false;
    if (/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{8,128}\]$/.test(trimmed)) {
        return true;
    }
    return /^[A-Za-z0-9:_-]{32,512}$/.test(trimmed);
}

export function buildNativePushEndpoint(platform: "ios" | "android", token: string): string {
    return `native:${platform}:${token.trim()}`;
}

function isGone(status: number | undefined): boolean {
    return status === 404 || status === 410;
}

async function deliverNativePush(
    row: PushSubscriptionRow,
    payload: PushPayload,
): Promise<"sent" | "dead" | "failed"> {
    const token = String(row.expo_push_token || "").trim();
    if (!isValidNativePushToken(token)) return "dead";

    const headers: Record<string, string> = {
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate",
        "Content-Type": "application/json",
    };
    if (process.env.EXPO_ACCESS_TOKEN) {
        headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
    }

    try {
        const res = await fetch(DEFAULT_EXPO_PUSH_URL, {
            method: "POST",
            headers,
            body: JSON.stringify({
                to: token,
                title: payload.title,
                body: payload.body,
                sound: "default",
                priority: "high",
                data: {
                    url: payload.url || "/",
                    tag: payload.tag ?? null,
                    platform: row.platform ?? "ios",
                },
            }),
        });
        if (isGone(res.status)) return "dead";
        if (!res.ok) return "failed";
        const json = (await res.json().catch(() => null)) as {
            data?: { status?: string; details?: { error?: string } } | Array<{ status?: string; details?: { error?: string } }>;
        } | null;
        const ticket = Array.isArray(json?.data) ? json?.data[0] : json?.data;
        if (ticket?.details?.error === "DeviceNotRegistered") {
            return "dead";
        }
        return ticket?.status === "error" ? "failed" : "sent";
    } catch {
        return "failed";
    }
}

/** Send one payload to every live subscription (Web VAPID + iOS/Android Expo/FCM/APNs) for a wallet. Drops dead endpoints. */
export async function sendPushToWallet(walletAddress: string, payload: PushPayload): Promise<{ sent: number; dropped: number }> {
    const wallet = String(walletAddress || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(wallet)) return { sent: 0, dropped: 0 };

    const { data, error } = await serviceDb()
        .from("push_subscriptions")
        .select("endpoint, p256dh, auth, wallet_address, platform, expo_push_token")
        .eq("wallet_address", wallet);
    if (error || !data?.length) return { sent: 0, dropped: 0 };

    const webReady = ensureVapid();
    const body = JSON.stringify({
        title: payload.title,
        body: payload.body,
        url: payload.url || "/",
        tag: payload.tag,
    });

    let sent = 0;
    const dead: string[] = [];
    await Promise.all(
        data.slice(0, MAX_PUSH_SUBS_PER_WALLET).map(async (row: PushSubscriptionRow) => {
            const platform = (row.platform || "web").toLowerCase();
            if (platform === "ios" || platform === "android") {
                const outcome = await deliverNativePush(row, payload);
                if (outcome === "sent") sent += 1;
                else if (outcome === "dead") dead.push(row.endpoint);
                return;
            }

            if (!webReady) return;
            if (!isAllowedPushEndpoint(row.endpoint)) {
                dead.push(row.endpoint);
                return;
            }
            try {
                const res = await webpush.sendNotification(
                    {
                        endpoint: row.endpoint,
                        keys: { p256dh: row.p256dh, auth: row.auth },
                    },
                    body,
                    { TTL: 3600, urgency: "normal" },
                );
                if (res.statusCode >= 200 && res.statusCode < 300) sent += 1;
                else if (isGone(res.statusCode)) dead.push(row.endpoint);
            } catch (e) {
                const status = (e as { statusCode?: number }).statusCode;
                if (isGone(status)) dead.push(row.endpoint);
            }
        }),
    );

    if (dead.length) {
        await serviceDb().from("push_subscriptions").delete().eq("wallet_address", wallet).in("endpoint", dead);
    }
    return { sent, dropped: dead.length };
}

/** Drop one endpoint (unsubscribe / 410 cleanup). */
/**
 * SEC-14: `walletAddress` is REQUIRED, not advisory.
 *
 * This used to delete by `endpoint` alone, through the service role. Push
 * endpoints are long opaque strings, so the practical risk is a leaked or
 * shoulder-surfed endpoint letting one wallet silently unsubscribe another —
 * and a caller who guessed or observed an endpoint could always do it.
 */
export async function dropPushSubscription(endpoint: string, walletAddress: string): Promise<void> {
    if (!endpoint || !walletAddress) return;
    await serviceDb().from("push_subscriptions").delete()
        .eq("endpoint", endpoint)
        .eq("wallet_address", String(walletAddress).toLowerCase());
}

/** Upsert a browser PushSubscription for a wallet. */
export async function savePushSubscription(
    walletAddress: string,
    sub: { endpoint: string; keys?: { p256dh?: string; auth?: string } },
    userAgent?: string,
): Promise<{ ok: boolean; error?: string }> {
    const wallet = String(walletAddress || "").toLowerCase();
    const endpoint = String(sub?.endpoint || "").trim();
    const p256dh = String(sub?.keys?.p256dh || "").trim();
    const auth = String(sub?.keys?.auth || "").trim();
    if (!/^0x[a-f0-9]{40}$/.test(wallet) || !p256dh || !auth || !isAllowedPushEndpoint(endpoint)) {
        return { ok: false, error: "Invalid or unsupported push subscription endpoint" };
    }
    const db = serviceDb();
    // Prevent cross-wallet subscription takeover.
    const { data: existing } = await db
        .from("push_subscriptions")
        .select("wallet_address")
        .eq("endpoint", endpoint)
        .maybeSingle();
    if (existing && String(existing.wallet_address).toLowerCase() !== wallet) {
        return { ok: false, error: "Push endpoint belongs to another account" };
    }
    // Cap subscriptions per wallet by pruning oldest beyond limit.
    const { data: walletSubs } = await db
        .from("push_subscriptions")
        .select("endpoint, last_used_at")
        .eq("wallet_address", wallet)
        .order("last_used_at", { ascending: true });
    const others = (walletSubs || []).filter((r) => r.endpoint !== endpoint);
    if (others.length >= MAX_PUSH_SUBS_PER_WALLET) {
        const toPrune = others.slice(0, others.length - MAX_PUSH_SUBS_PER_WALLET + 1).map((r) => r.endpoint);
        await db.from("push_subscriptions").delete().eq("wallet_address", wallet).in("endpoint", toPrune);
    }
    const { error } = await db.from("push_subscriptions").upsert(
        {
            wallet_address: wallet,
            endpoint,
            p256dh,
            auth,
            platform: "web",
            expo_push_token: null,
            user_agent: userAgent?.slice(0, 200) ?? null,
            last_used_at: new Date().toISOString(),
        },
        { onConflict: "endpoint" },
    );
    return error ? { ok: false, error: error.message } : { ok: true };
}

/** Upsert a native iOS/Android push token subscription for a wallet. */
export async function saveNativePushSubscription(
    walletAddress: string,
    sub: { platform: "ios" | "android"; expoPushToken: string },
    userAgent?: string,
): Promise<{ ok: boolean; endpoint?: string; error?: string }> {
    const wallet = String(walletAddress || "").toLowerCase();
    const platform = sub?.platform === "android" ? "android" : sub?.platform === "ios" ? "ios" : null;
    const expoPushToken = String(sub?.expoPushToken || "").trim();
    if (!/^0x[a-f0-9]{40}$/.test(wallet) || !platform || !isValidNativePushToken(expoPushToken)) {
        return { ok: false, error: "Invalid native push token or platform" };
    }
    const endpoint = buildNativePushEndpoint(platform, expoPushToken);
    const db = serviceDb();

    const { data: existing } = await db
        .from("push_subscriptions")
        .select("wallet_address")
        .eq("endpoint", endpoint)
        .maybeSingle();
    if (existing && String(existing.wallet_address).toLowerCase() !== wallet) {
        return { ok: false, error: "Push token belongs to another account" };
    }

    const { data: walletSubs } = await db
        .from("push_subscriptions")
        .select("endpoint, last_used_at")
        .eq("wallet_address", wallet)
        .order("last_used_at", { ascending: true });
    const others = (walletSubs || []).filter((r) => r.endpoint !== endpoint);
    if (others.length >= MAX_PUSH_SUBS_PER_WALLET) {
        const toPrune = others.slice(0, others.length - MAX_PUSH_SUBS_PER_WALLET + 1).map((r) => r.endpoint);
        await db.from("push_subscriptions").delete().eq("wallet_address", wallet).in("endpoint", toPrune);
    }

    const { error } = await db.from("push_subscriptions").upsert(
        {
            wallet_address: wallet,
            endpoint,
            p256dh: "",
            auth: "",
            platform,
            expo_push_token: expoPushToken,
            user_agent: userAgent?.slice(0, 200) ?? null,
            last_used_at: new Date().toISOString(),
        },
        { onConflict: "endpoint" },
    );
    return error ? { ok: false, error: error.message } : { ok: true, endpoint };
}
