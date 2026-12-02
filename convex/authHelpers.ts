import { ConvexError } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";
import type { QueryCtx, MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

/**
 * Canonical Row-Level Security (RLS) access control for Convex functions.
 *
 * Supports both:
 * 1. Direct Convex Auth 2.0 JWT callers via `getAuthUserId(ctx)` -> canonical `Id<"users">`
 * 2. Trusted QuantalFlow Node/Vercel server bridge callers authenticated with `SYNC_SECRET`
 */

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Throws unless the caller presented the server-only shared secret. */
export function assertServer(secret: string | undefined): void {
  const expected = process.env.SYNC_SECRET;
  if (!expected) throw new ConvexError("Server misconfigured: SYNC_SECRET is not set");
  if (!secret || !safeEqual(secret, expected)) throw new ConvexError("Unauthenticated request");
}

/**
 * Resolve the canonical Convex Auth 2.0 `Id<"users">` from the JWT context.
 * Throws Unauthenticated if not signed in.
 */
export async function requireConvexAuthUserId(ctx: QueryCtx | MutationCtx): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new ConvexError("Unauthenticated request");
  return userId;
}

/**
 * Verify the caller is the trusted server and return the acting user's canonical id.
 */
export function requireUser(args: { secret?: string; userId?: string }): string {
  assertServer(args.secret);
  const userId = (args.userId ?? "").trim();
  if (!userId) throw new ConvexError("Unauthenticated request");
  return userId;
}

/** True when `row` belongs to `userId`. Rows with no owner belong to nobody. */
export function owns(row: { userId?: string | null } | null | undefined, userId: string): boolean {
  return Boolean(row && row.userId && row.userId === userId);
}

/** Throws a Forbidden error unless `row` belongs to `userId`. */
export function assertOwner(
  row: { userId?: string | null } | null | undefined,
  userId: string
): void {
  if (!owns(row, userId)) throw new ConvexError("Forbidden");
}
