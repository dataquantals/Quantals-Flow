import { query, mutation, internalMutation } from "./_generated/server.js";
import { v } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";
import { vGoogleProfile } from "@convex-dev/auth/methods/google/server";
import { assertServer } from "./authHelpers";

/**
 * Canonical Convex Auth 2.0 user creation callback.
 * Called transactionally by both Google OAuth and Username+Passkey methods.
 * Links by verified email when present and initializes a default starter board
 * inside the same database transaction.
 */
export const createUser = internalMutation({
  args: {
    method: v.union(
      v.object({ name: v.literal("usernamePasskey"), profile: v.object({}) }),
      v.object({ name: v.literal("google"), profile: vGoogleProfile })
    ),
  },
  returns: v.id("users"),
  handler: async (ctx, args) => {
    const now = Date.now();
    if (args.method.name === "google") {
      const profile = args.method.profile;
      const normalizedEmail = profile.email ? profile.email.trim().toLowerCase() : undefined;
      if (normalizedEmail && profile.emailVerified) {
        const existing = await ctx.db
          .query("users")
          .withIndex("by_email", (q) => q.eq("email", normalizedEmail))
          .first();
        if (existing) {
          await ctx.db.patch(existing._id, {
            name: existing.name || profile.name || normalizedEmail.split("@")[0],
            avatarUrl: existing.avatarUrl || profile.picture || "",
          });
          return existing._id;
        }
      }
      const userId = await ctx.db.insert("users", {
        email: normalizedEmail || `google_${profile.id}@users.quantalflow.local`,
        name: profile.name || (normalizedEmail ? normalizedEmail.split("@")[0] : "QuantalFlow User"),
        role: "member",
        avatarUrl: profile.picture || "",
        createdAt: now,
      });
      await ctx.db.insert("boards", {
        boardId: `welcome-${String(userId).slice(-8)}`,
        userId: String(userId),
        title: "Welcome Workspace",
        category: "Strategy & Planning",
        starred: false,
        stateVersion: 1,
        stateJson: JSON.stringify({
          version: 2,
          activeModule: "mindmap",
          enabledModules: ["mindmap", "whiteboard"],
          items: [],
          connectors: [],
          paths: [],
        }),
        createdAt: now,
        updatedAt: now,
      });
      return userId;
    }

    // Passwordless Passkey signup
    const userId = await ctx.db.insert("users", {
      name: "QuantalFlow User",
      role: "member",
      createdAt: now,
    });
    await ctx.db.insert("boards", {
      boardId: `welcome-${String(userId).slice(-8)}`,
      userId: String(userId),
      title: "Welcome Workspace",
      category: "Strategy & Planning",
      starred: false,
      stateVersion: 1,
      stateJson: JSON.stringify({
        version: 2,
        activeModule: "mindmap",
        enabledModules: ["mindmap", "whiteboard"],
        items: [],
        connectors: [],
        paths: [],
      }),
      createdAt: now,
      updatedAt: now,
    });
    return userId;
  },
});

/**
 * Native Convex Auth 2.0 viewer query enforcing canonical Id<"users"> RLS.
 */
export const getViewer = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get("users", userId);
    if (!user) return null;
    return {
      _id: user._id,
      email: user.email || "",
      name: user.name || "QuantalFlow User",
      role: user.role || "member",
      title: user.title || "",
      company: user.company || "",
      bio: user.bio || "",
      avatarUrl: user.avatarUrl || "",
      externalId: user.externalId || String(user._id),
      onboardingCompletedAt: user.onboardingCompletedAt || 0,
      createdAt: user.createdAt || user._creationTime,
    };
  },
});

// Credentials & server-bridge helpers (gated by server-only SYNC_SECRET).
export const findByEmail = query({
  args: { secret: v.string(), email: v.string() },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    const normalized = args.email.trim().toLowerCase();
    return await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", normalized))
      .first();
  },
});

export const findAllByEmail = query({
  args: { secret: v.string(), email: v.string() },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    const normalized = args.email.trim().toLowerCase();
    const byIdx = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", normalized))
      .collect();
    if (byIdx.length > 0) return byIdx;
    const all = await ctx.db.query("users").collect();
    return all.filter((u) => (u.email || "").trim().toLowerCase() === normalized);
  },
});

export const upsertUser = mutation({
  args: {
    secret: v.string(),
    email: v.string(),
    name: v.string(),
    role: v.optional(v.string()),
    title: v.optional(v.string()),
    company: v.optional(v.string()),
    bio: v.optional(v.string()),
    passwordHash: v.optional(v.string()),
    externalId: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    avatarStorageId: v.optional(v.string()),
    onboardingCompletedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    const normalized = args.email.trim().toLowerCase();
    const existing = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", normalized))
      .first();

    const now = Date.now();
    if (!existing) {
      const id = await ctx.db.insert("users", {
        email: normalized,
        name: args.name,
        role: args.role || "member",
        title: args.title,
        company: args.company,
        bio: args.bio,
        passwordHash: args.passwordHash,
        externalId: args.externalId,
        avatarUrl: args.avatarUrl,
        avatarStorageId: args.avatarStorageId,
        onboardingCompletedAt: args.onboardingCompletedAt,
        createdAt: now,
      });
      return await ctx.db.get(id);
    }

    await ctx.db.patch(existing._id, {
      name: args.name || existing.name,
      role: args.role || existing.role,
      title: args.title !== undefined ? args.title : existing.title,
      company: args.company !== undefined ? args.company : existing.company,
      bio: args.bio !== undefined ? args.bio : existing.bio,
      passwordHash: args.passwordHash !== undefined ? args.passwordHash : existing.passwordHash,
      externalId: existing.externalId || args.externalId,
      avatarUrl: args.avatarUrl !== undefined ? args.avatarUrl : existing.avatarUrl,
      avatarStorageId: args.avatarStorageId !== undefined ? args.avatarStorageId : existing.avatarStorageId,
      onboardingCompletedAt:
        args.onboardingCompletedAt && args.onboardingCompletedAt > 0
          ? args.onboardingCompletedAt
          : existing.onboardingCompletedAt,
    });
    return await ctx.db.get(existing._id);
  },
});

export const updatePassword = mutation({
  args: { secret: v.string(), email: v.string(), passwordHash: v.string() },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    const normalized = args.email.trim().toLowerCase();
    const existing = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", normalized))
      .first();
    if (!existing) return false;
    await ctx.db.patch(existing._id, { passwordHash: args.passwordHash });
    return true;
  },
});
