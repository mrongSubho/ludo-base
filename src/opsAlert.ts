/**
 * Wave 10.1 — Dual-sink operational alerter (Sentry + optional Discord/Slack webhook).
 *
 * Includes 5-minute per-(scope, detailKey) cooldown deduplication so upstream
 * outages cannot cause alert storms. Safe to run in Cloudflare Workers and Node.
 */

export type OpsAlertSeverity = 'warning' | 'critical';

export interface OpsAlertPayload {
  severity: OpsAlertSeverity;
  scope: string;
  detailKey: string;
  title: string;
  message: string;
  metadata?: Record<string, unknown>;
}

const ALERT_COOLDOWN_MS = 5 * 60_000;
const recentAlerts = new Map<string, number>();

export function resetOpsAlertCooldownsForTest(): void {
  recentAlerts.clear();
}

function isOnCooldown(key: string, nowMs: number): boolean {
  const last = recentAlerts.get(key);
  if (last !== undefined && nowMs - last < ALERT_COOLDOWN_MS) {
    return true;
  }
  recentAlerts.set(key, nowMs);
  // Prune stale entries occasionally so the isolate map stays bounded
  if (recentAlerts.size > 200) {
    for (const [k, ts] of recentAlerts.entries()) {
      if (nowMs - ts >= ALERT_COOLDOWN_MS) recentAlerts.delete(k);
    }
  }
  return false;
}

function parseSentryDsn(dsn: string): { endpoint: string; publicKey: string } | null {
  try {
    const u = new URL(dsn);
    const projectId = u.pathname.replace(/^\/+/, '').split('/')[0];
    if (!projectId || !u.username) return null;
    return {
      endpoint: `${u.protocol}//${u.host}/api/${projectId}/envelope/`,
      publicKey: u.username,
    };
  } catch {
    return null;
  }
}

async function sendToSentry(
  dsn: string,
  alert: OpsAlertPayload,
  fetchFn: typeof fetch,
): Promise<void> {
  const parsed = parseSentryDsn(dsn);
  if (!parsed) return;
  const eventId = crypto.randomUUID().replace(/-/g, '');
  const envelopeHeader = JSON.stringify({
    event_id: eventId,
    sent_at: new Date().toISOString(),
    dsn,
  });
  const itemHeader = JSON.stringify({ type: 'event' });
  const eventBody = JSON.stringify({
    event_id: eventId,
    timestamp: Math.floor(Date.now() / 1000),
    platform: 'javascript',
    level: alert.severity === 'critical' ? 'fatal' : 'warning',
    logger: 'ludo.ops',
    message: { formatted: `[${alert.scope}] ${alert.title}: ${alert.message}` },
    tags: {
      scope: alert.scope,
      detailKey: alert.detailKey,
      severity: alert.severity,
    },
    extra: alert.metadata ?? {},
  });
  await fetchFn(parsed.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-sentry-envelope',
      'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=ludo-ops/1.0`,
    },
    body: `${envelopeHeader}\n${itemHeader}\n${eventBody}`,
  });
}

async function sendToWebhook(
  webhookUrl: string,
  alert: OpsAlertPayload,
  fetchFn: typeof fetch,
): Promise<void> {
  const emoji = alert.severity === 'critical' ? '🚨' : '⚠️';
  const metaLines = alert.metadata
    ? Object.entries(alert.metadata)
        .slice(0, 10)
        .map(([k, v]) => `• **${k}**: \`${typeof v === 'string' ? v : JSON.stringify(v)}\``)
        .join('\n')
    : '';
  const summary = `${emoji} **[${alert.severity.toUpperCase()}] ${alert.title}** (\`${alert.scope}\`)\n${alert.message}${metaLines ? `\n${metaLines}` : ''}`;

  // Payload carries both `content` (Discord) and `text` (Slack) for universal compatibility.
  await fetchFn(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      content: summary,
      text: summary,
    }),
  });
}

export async function emitOpsAlert(
  env: Record<string, string | undefined>,
  alert: OpsAlertPayload,
  fetchFn: typeof fetch = fetch,
): Promise<{ sent: boolean; skippedCooldown?: boolean }> {
  const nowMs = Date.now();
  const dedupKey = `${alert.scope}:${alert.detailKey}`;
  if (isOnCooldown(dedupKey, nowMs)) {
    return { sent: false, skippedCooldown: true };
  }

  console.error(
    JSON.stringify({
      scope: 'ops_alert',
      severity: alert.severity,
      alertScope: alert.scope,
      detailKey: alert.detailKey,
      title: alert.title,
      message: alert.message,
      metadata: alert.metadata ?? {},
    }),
  );

  const sentryDsn = env.SENTRY_DSN || env.NEXT_PUBLIC_SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN;
  const webhookUrl = env.OPS_ALERT_WEBHOOK_URL || process.env.OPS_ALERT_WEBHOOK_URL;

  const tasks: Promise<unknown>[] = [];
  if (sentryDsn) {
    tasks.push(sendToSentry(sentryDsn, alert, fetchFn).catch(() => undefined));
  }
  if (webhookUrl) {
    tasks.push(sendToWebhook(webhookUrl, alert, fetchFn).catch(() => undefined));
  }
  if (tasks.length > 0) {
    await Promise.allSettled(tasks);
  }
  return { sent: true };
}
