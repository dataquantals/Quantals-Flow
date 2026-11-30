import { mutation, query } from './_generated/server.js';
import { v, ConvexError } from 'convex/values';
import { requireUser } from './authHelpers';

/** List all organisations the authenticated user belongs to. */
export const listUserOrgs = query({
  args: { secret: v.string(), userId: v.string() },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const memberships = await ctx.db
      .query('orgMemberships')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect();

    const results = [];
    for (const mem of memberships) {
      const org = await ctx.db
        .query('organizations')
        .withIndex('by_org_id', (q) => q.eq('orgId', mem.orgId))
        .first();
      if (org) {
        results.push({ ...org, membership: mem });
      }
    }
    return results;
  }
});

/** Upsert an organisation and ensure owner membership exists. */
export const upsertOrganization = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    orgId: v.string(),
    clerkOrgId: v.optional(v.string()),
    name: v.string(),
    slug: v.string(),
    logoUrl: v.optional(v.string()),
    orgType: v.string(),
    industry: v.optional(v.string()),
    country: v.optional(v.string()),
    timezone: v.optional(v.string()),
    teamSize: v.optional(v.string()),
    website: v.optional(v.string()),
    description: v.optional(v.string()),
    modulesJson: v.string(),
    plan: v.string(),
    seatLimit: v.number(),
    billingEmail: v.optional(v.string()),
    settingsJson: v.string(),
    createdAt: v.number(),
    updatedAt: v.number()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const existing = await ctx.db
      .query('organizations')
      .withIndex('by_org_id', (q) => q.eq('orgId', args.orgId))
      .first();

    const doc = {
      orgId: args.orgId,
      ownerUserId: existing ? existing.ownerUserId : userId,
      clerkOrgId: args.clerkOrgId,
      name: args.name,
      slug: args.slug,
      logoUrl: args.logoUrl,
      orgType: args.orgType,
      industry: args.industry,
      country: args.country,
      timezone: args.timezone,
      teamSize: args.teamSize,
      website: args.website,
      description: args.description,
      modulesJson: args.modulesJson,
      plan: args.plan,
      seatLimit: args.seatLimit,
      billingEmail: args.billingEmail,
      settingsJson: args.settingsJson,
      createdAt: existing ? existing.createdAt : args.createdAt,
      updatedAt: args.updatedAt
    };

    const id = existing
      ? (await ctx.db.patch(existing._id, doc), existing._id)
      : await ctx.db.insert('organizations', doc);

    // Ensure owner membership exists
    const existingMem = await ctx.db
      .query('orgMemberships')
      .withIndex('by_org_user', (q) => q.eq('orgId', args.orgId).eq('userId', userId))
      .first();
    if (!existingMem) {
      await ctx.db.insert('orgMemberships', {
        membershipId: `mem_${args.orgId}_${userId}`,
        orgId: args.orgId,
        userId,
        role: 'OWNER',
        joinedAt: args.createdAt
      });
    }

    return { id, orgId: args.orgId };
  }
});

/** Upsert a user's membership in an organisation. */
export const upsertMembership = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    membershipId: v.string(),
    orgId: v.string(),
    memberUserId: v.string(),
    role: v.string(),
    departmentId: v.optional(v.string()),
    teamId: v.optional(v.string()),
    jobTitle: v.optional(v.string()),
    availability: v.optional(v.string()),
    workload: v.optional(v.number()),
    location: v.optional(v.string()),
    joinedAt: v.number()
  },
  handler: async (ctx, args) => {
    requireUser(args);
    const existing = await ctx.db
      .query('orgMemberships')
      .withIndex('by_org_user', (q) => q.eq('orgId', args.orgId).eq('userId', args.memberUserId))
      .first();

    const doc = {
      membershipId: args.membershipId,
      orgId: args.orgId,
      userId: args.memberUserId,
      role: args.role,
      departmentId: args.departmentId,
      teamId: args.teamId,
      jobTitle: args.jobTitle,
      availability: args.availability,
      workload: args.workload,
      location: args.location,
      joinedAt: existing ? existing.joinedAt : args.joinedAt
    };

    const id = existing
      ? (await ctx.db.patch(existing._id, doc), existing._id)
      : await ctx.db.insert('orgMemberships', doc);
    return { id };
  }
});

/** Owner-only delete organisation and its memberships. */
export const deleteOrganization = mutation({
  args: { secret: v.string(), userId: v.string(), orgId: v.string() },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const org = await ctx.db
      .query('organizations')
      .withIndex('by_org_id', (q) => q.eq('orgId', args.orgId))
      .first();
    if (!org) return { deleted: false };
    if (org.ownerUserId !== userId) {
      throw new ConvexError('Only the Organisation Owner can delete this organisation.');
    }
    const memberships = await ctx.db
      .query('orgMemberships')
      .withIndex('by_org', (q) => q.eq('orgId', args.orgId))
      .collect();
    for (const mem of memberships) {
      await ctx.db.delete(mem._id);
    }
    await ctx.db.delete(org._id);
    return { deleted: true };
  }
});
