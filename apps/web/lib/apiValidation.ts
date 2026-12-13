/**
 * Wave 10.2 — Standardized Zod request-body validation for Next.js API routes.
 *
 * Provides canonical primitives (`walletAddressSchema`, `uuidSchema`,
 * `roomCodeSchema`, `positiveBigIntStringSchema`, `chainIdSchema`) and
 * `parseJsonBody()` with size capping and uniform 400 error envelopes.
 */

import { NextResponse } from 'next/server';
import { z, type ZodType } from 'zod';
import { ACTIVE_CHAIN_ID } from '@3077/web3/chains';

export const walletAddressSchema = z
  .string()
  .trim()
  .regex(/^0x[a-fA-F0-9]{40}$/, 'Invalid EVM wallet address')
  .transform((v) => v.toLowerCase());

export const uuidSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'Invalid UUID');

export const roomCodeSchema = z
  .string()
  .trim()
  .min(3)
  .max(24)
  .regex(/^[A-Za-z0-9_-]+$/, 'Invalid room code');

export const positiveBigIntStringSchema = z
  .union([z.string(), z.number(), z.bigint()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d+$/.test(v) && BigInt(v) > BigInt(0), 'Expected a positive integer amount');

export const chainIdSchema = z
  .union([z.number(), z.string()])
  .transform((v) => Number(v))
  .refine((v) => v === ACTIVE_CHAIN_ID, `Unsupported chainId (expected ${ACTIVE_CHAIN_ID})`);

export type ParseJsonBodyResult<T> =
  | { ok: true; data: T }
  | { ok: false; response: NextResponse };

export async function parseJsonBody<T>(
  request: Request,
  schema: ZodType<T>,
  opts?: { maxBytes?: number },
): Promise<ParseJsonBodyResult<T>> {
  const maxBytes = opts?.maxBytes ?? 64 * 1024;
  const contentLength = Number(request.headers.get('content-length') || '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Request payload too large', code: 'PAYLOAD_TOO_LARGE' },
        { status: 413 },
      ),
    };
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Unable to read request body', code: 'INVALID_JSON' },
        { status: 400 },
      ),
    };
  }

  if (new TextEncoder().encode(rawText).byteLength > maxBytes) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Request payload too large', code: 'PAYLOAD_TOO_LARGE' },
        { status: 413 },
      ),
    };
  }

  let parsed: unknown;
  try {
    parsed = rawText ? JSON.parse(rawText) : {};
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Malformed JSON body', code: 'INVALID_JSON' },
        { status: 400 },
      ),
    };
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'Invalid request payload',
          code: 'VALIDATION_ERROR',
          issues: result.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
        { status: 400 },
      ),
    };
  }

  return { ok: true, data: result.data };
}
