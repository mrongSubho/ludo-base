import { NextResponse } from 'next/server';

const MAX_CSP_REPORT_BYTES = 8 * 1024;

function stripQuery(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim().slice(0, 300);
    const qIdx = trimmed.indexOf('?');
    const hashIdx = trimmed.indexOf('#');
    const cut =
        qIdx >= 0 && hashIdx >= 0
            ? Math.min(qIdx, hashIdx)
            : qIdx >= 0
              ? qIdx
              : hashIdx;
    return cut >= 0 ? trimmed.slice(0, cut) : trimmed;
}

function sanitizeCspItem(raw: Record<string, unknown>) {
    const inner =
        raw['csp-report'] && typeof raw['csp-report'] === 'object'
            ? (raw['csp-report'] as Record<string, unknown>)
            : raw.body && typeof raw.body === 'object'
              ? (raw.body as Record<string, unknown>)
              : raw;

    return {
        directive: String(inner['violated-directive'] ?? inner['effectiveDirective'] ?? inner['effective-directive'] ?? '').slice(0, 80),
        blockedUri: stripQuery(inner['blocked-uri'] ?? inner['blockedURL']),
        documentUri: stripQuery(inner['document-uri'] ?? inner['documentURL']),
        sourceFile: stripQuery(inner['source-file'] ?? inner['sourceFile']),
        lineNumber: typeof inner['line-number'] === 'number' ? inner['line-number'] : typeof inner['lineNumber'] === 'number' ? inner['lineNumber'] : undefined,
        disposition: String(inner['disposition'] ?? 'report').slice(0, 24),
    };
}

/**
 * Wave 7.3 — Anonymized CSP violation telemetry receiver.
 * Accepts `application/csp-report` (legacy `report-uri`) and
 * `application/reports+json` (Reporting API `report-to`).
 * Strips query parameters / fragments before logging so no tokens ever leak.
 */
export async function POST(request: Request) {
    const contentLength = Number(request.headers.get('content-length') || '0');
    if (Number.isFinite(contentLength) && contentLength > MAX_CSP_REPORT_BYTES) {
        return NextResponse.json({ error: 'Report too large' }, { status: 413 });
    }

    let rawText = '';
    try {
        rawText = await request.text();
    } catch {
        return NextResponse.json({ error: 'Unreadable body' }, { status: 400 });
    }

    if (new TextEncoder().encode(rawText).byteLength > MAX_CSP_REPORT_BYTES) {
        return NextResponse.json({ error: 'Report too large' }, { status: 413 });
    }

    let parsed: unknown;
    try {
        parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
        return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }

    const items = Array.isArray(parsed)
        ? parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')).slice(0, 10)
        : parsed && typeof parsed === 'object'
          ? [parsed as Record<string, unknown>]
          : [];

    const sanitized = items.map(sanitizeCspItem).filter((r) => r.directive || r.blockedUri);
    if (sanitized.length > 0) {
        console.warn(
            JSON.stringify({
                scope: 'csp_violation',
                count: sanitized.length,
                reports: sanitized,
            }),
        );
    }

    return new NextResponse(null, { status: 204 });
}
