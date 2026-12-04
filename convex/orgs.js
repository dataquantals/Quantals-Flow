import { mutation, query } from './_generated/server.js';
import { v, ConvexError } from 'convex/values';
import { requireUser } from './authHelpers';

/** Verify caller is OWNER or ADMIN of `orgId` (throws Forbidden otherwise). */
async function requireOrgAdmin(ctx, orgId, userId) {
  const org = await ctx.db
    .query('organizations')
    .withIndex('by_org_id', (q) => q.eq('orgId', orgId))
    .first();
  if (!org) throw new ConvexError('Organisation not found');
  if (org.ownerUserId === userId) return org;

  const membership = await ctx.db
    .query('orgMemberships')
    .withIndex('by_org_user', (q) => q.eq('orgId', orgId).eq('userId', userId))
    .first();
  const role = String(membership?.role || '').toUpperCase();
  if (!membership || !['OWNER', 'ADMIN'].includes(role)) {
    throw new ConvexError('Forbidden: org admin privileges required');
  }
  return org;
}

/** List all organisations the authenticated user belongs to. */
export const listUserOrgs = query({
  args: { secret: v.string(), userId: v.string() },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const memberships = await ctx.db
      .query('orgMemberships')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect();

    const seen = new Set();
    const results = [];
    for (const mem of memberships) {
      if (seen.has(mem.orgId)) continue;
      const org = await ctx.db
        .query('organizations')
        .withIndex('by_org_id', (q) => q.eq('orgId', mem.orgId))
        .first();
      if (org) {
        seen.add(mem.orgId);
        results.push({ ...org, membership: mem });
      }
    }

    // Also include any organisations owned directly by this user
    const owned = await ctx.db
      .query('organizations')
      .withIndex('by_owner', (q) => q.eq('ownerUserId', userId))
      .collect();
    for (const org of owned) {
      if (seen.has(org.orgId)) continue;
      seen.add(org.orgId);
      results.push({
        ...org,
        membership: {
          membershipId: `mem_${org.orgId}_${userId}`,
          orgId: org.orgId,
          userId,
          role: 'OWNER',
          joinedAt: org.createdAt
        }
      });
    }

    return results;
  }
});

/** Fetch full People & Teams directory for an organisation (org + depts + teams + members + invites). */
export const getOrgDirectory = query({
  args: { secret: v.string(), userId: v.string(), orgId: v.string() },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const org = await ctx.db
      .query('organizations')
      .withIndex('by_org_id', (q) => q.eq('orgId', args.orgId))
      .first();
    if (!org) return null;

    const callerMem = await ctx.db
      .query('orgMemberships')
      .withIndex('by_org_user', (q) => q.eq('orgId', args.orgId).eq('userId', userId))
      .first();
    if (!callerMem && org.ownerUserId !== userId) {
      return null;
    }

    const [departments, teams, memberships, invitations] = await Promise.all([
      ctx.db.query('orgDepartments').withIndex('by_org', (q) => q.eq('orgId', args.orgId)).collect(),
      ctx.db.query('orgTeams').withIndex('by_org', (q) => q.eq('orgId', args.orgId)).collect(),
      ctx.db.query('orgMemberships').withIndex('by_org', (q) => q.eq('orgId', args.orgId)).collect(),
      ctx.db.query('orgInvitations').withIndex('by_org', (q) => q.eq('orgId', args.orgId)).collect()
    ]);

    return {
      organization: org,
      departments,
      teams,
      memberships,
      invitations
    };
  }
});

/** Upsert an organisation and ensure owner membership exists. */
export const upsertOrganization = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    orgId: v.string(),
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
    if (existing) {
      await requireOrgAdmin(ctx, args.orgId, userId);
    }

    const doc = {
      orgId: args.orgId,
      ownerUserId: existing ? existing.ownerUserId : userId,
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
    const ownerUid = existing ? existing.ownerUserId : userId;
    const existingMem = await ctx.db
      .query('orgMemberships')
      .withIndex('by_org_user', (q) => q.eq('orgId', args.orgId).eq('userId', ownerUid))
      .first();
    if (!existingMem) {
      await ctx.db.insert('orgMemberships', {
        membershipId: `mem_${args.orgId}_${ownerUid}`,
        orgId: args.orgId,
        userId: ownerUid,
        role: 'OWNER',
        joinedAt: args.createdAt,
        updatedAt: args.updatedAt
      });
    }

    return { id, orgId: args.orgId };
  }
});

/** Upsert a user's membership (including skills, profile metadata, team & dept) in an organisation. */
export const upsertMembership = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    membershipId: v.string(),
    orgId: v.string(),
    memberUserId: v.string(),
    memberName: v.optional(v.string()),
    memberEmail: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    role: v.string(),
    departmentId: v.optional(v.string()),
    teamId: v.optional(v.string()),
    jobTitle: v.optional(v.string()),
    skillsJson: v.optional(v.string()),
    metaJson: v.optional(v.string()),
    availability: v.optional(v.string()),
    workload: v.optional(v.number()),
    location: v.optional(v.string()),
    joinedAt: v.number()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    await requireOrgAdmin(ctx, args.orgId, userId);
    const now = Date.now();
    const existing = await ctx.db
      .query('orgMemberships')
      .withIndex('by_org_user', (q) => q.eq('orgId', args.orgId).eq('userId', args.memberUserId))
      .first();

    const doc = {
      membershipId: args.membershipId,
      orgId: args.orgId,
      userId: args.memberUserId,
      memberName: args.memberName !== undefined ? args.memberName : existing?.memberName,
      memberEmail: args.memberEmail !== undefined ? args.memberEmail : existing?.memberEmail,
      avatarUrl: args.avatarUrl !== undefined ? args.avatarUrl : existing?.avatarUrl,
      role: args.role,
      departmentId: args.departmentId !== undefined ? args.departmentId : existing?.departmentId,
      teamId: args.teamId !== undefined ? args.teamId : existing?.teamId,
      jobTitle: args.jobTitle !== undefined ? args.jobTitle : existing?.jobTitle,
      skillsJson: args.skillsJson !== undefined ? args.skillsJson : existing?.skillsJson,
      metaJson: args.metaJson !== undefined ? args.metaJson : existing?.metaJson,
      availability: args.availability !== undefined ? args.availability : existing?.availability,
      workload: args.workload !== undefined ? args.workload : existing?.workload,
      location: args.location !== undefined ? args.location : existing?.location,
      joinedAt: existing ? existing.joinedAt : args.joinedAt,
      updatedAt: now
    };

    const id = existing
      ? (await ctx.db.patch(existing._id, doc), existing._id)
      : await ctx.db.insert('orgMemberships', doc);
    return { id };
  }
});

/** Remove a user's membership from an organisation. */
export const removeMembership = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    orgId: v.string(),
    memberUserId: v.string()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    if (args.memberUserId !== userId) {
      await requireOrgAdmin(ctx, args.orgId, userId);
    }
    const existing = await ctx.db
      .query('orgMemberships')
      .withIndex('by_org_user', (q) => q.eq('orgId', args.orgId).eq('userId', args.memberUserId))
      .first();
    if (!existing) return { removed: false };
    await ctx.db.delete(existing._id);
    return { removed: true };
  }
});

/** Upsert a Department inside an organisation. */
export const upsertDepartment = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    orgId: v.string(),
    deptId: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    headUserId: v.optional(v.string()),
    goalsJson: v.optional(v.string()),
    createdAt: v.optional(v.number())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    await requireOrgAdmin(ctx, args.orgId, userId);
    const now = Date.now();
    const existing = await ctx.db
      .query('orgDepartments')
      .withIndex('by_org_dept', (q) => q.eq('orgId', args.orgId).eq('deptId', args.deptId))
      .first();

    const doc = {
      deptId: args.deptId,
      orgId: args.orgId,
      name: args.name,
      description: args.description,
      headUserId: args.headUserId,
      goalsJson: args.goalsJson,
      createdAt: existing ? existing.createdAt : (args.createdAt || now),
      updatedAt: now
    };

    const id = existing
      ? (await ctx.db.patch(existing._id, doc), existing._id)
      : await ctx.db.insert('orgDepartments', doc);
    return { id, deptId: args.deptId };
  }
});

/** Delete a Department and clear dangling references in Convex. */
export const deleteDepartment = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    orgId: v.string(),
    deptId: v.string()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    await requireOrgAdmin(ctx, args.orgId, userId);
    const existing = await ctx.db
      .query('orgDepartments')
      .withIndex('by_org_dept', (q) => q.eq('orgId', args.orgId).eq('deptId', args.deptId))
      .first();
    if (existing) await ctx.db.delete(existing._id);

    const teams = await ctx.db
      .query('orgTeams')
      .withIndex('by_org', (q) => q.eq('orgId', args.orgId))
      .collect();
    for (const t of teams) {
      if (t.departmentId === args.deptId) {
        await ctx.db.patch(t._id, { departmentId: undefined, updatedAt: Date.now() });
      }
    }

    const mems = await ctx.db
      .query('orgMemberships')
      .withIndex('by_org', (q) => q.eq('orgId', args.orgId))
      .collect();
    for (const m of mems) {
      if (m.departmentId === args.deptId) {
        await ctx.db.patch(m._id, { departmentId: '', updatedAt: Date.now() });
      }
    }
    return { deleted: Boolean(existing) };
  }
});

/** Upsert a Team inside an organisation. */
export const upsertTeam = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    orgId: v.string(),
    teamId: v.string(),
    departmentId: v.optional(v.string()),
    name: v.string(),
    description: v.optional(v.string()),
    leadUserId: v.optional(v.string()),
    needsJson: v.optional(v.string()),
    createdAt: v.optional(v.number())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    await requireOrgAdmin(ctx, args.orgId, userId);
    const now = Date.now();
    const existing = await ctx.db
      .query('orgTeams')
      .withIndex('by_org_team', (q) => q.eq('orgId', args.orgId).eq('teamId', args.teamId))
      .first();

    const doc = {
      teamId: args.teamId,
      orgId: args.orgId,
      departmentId: args.departmentId,
      name: args.name,
      description: args.description,
      leadUserId: args.leadUserId,
      needsJson: args.needsJson !== undefined ? args.needsJson : existing?.needsJson,
      createdAt: existing ? existing.createdAt : (args.createdAt || now),
      updatedAt: now
    };

    const id = existing
      ? (await ctx.db.patch(existing._id, doc), existing._id)
      : await ctx.db.insert('orgTeams', doc);
    return { id, teamId: args.teamId };
  }
});

/** Delete a Team and clear dangling teamId references on memberships in Convex. */
export const deleteTeam = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    orgId: v.string(),
    teamId: v.string()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    await requireOrgAdmin(ctx, args.orgId, userId);
    const existing = await ctx.db
      .query('orgTeams')
      .withIndex('by_org_team', (q) => q.eq('orgId', args.orgId).eq('teamId', args.teamId))
      .first();
    if (existing) await ctx.db.delete(existing._id);

    const mems = await ctx.db
      .query('orgMemberships')
      .withIndex('by_org', (q) => q.eq('orgId', args.orgId))
      .collect();
    for (const m of mems) {
      if (m.teamId === args.teamId) {
        await ctx.db.patch(m._id, { teamId: '', updatedAt: Date.now() });
      }
    }
    return { deleted: Boolean(existing) };
  }
});

/** Upsert an Organisation Invitation. */
export const upsertInvitation = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    orgId: v.string(),
    inviteId: v.string(),
    email: v.optional(v.string()),
    role: v.string(),
    departmentId: v.optional(v.string()),
    teamId: v.optional(v.string()),
    token: v.string(),
    inviteType: v.string(),
    invitedBy: v.optional(v.string()),
    status: v.string(),
    createdAt: v.number(),
    expiresAt: v.number()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    await requireOrgAdmin(ctx, args.orgId, userId);
    const existing = await ctx.db
      .query('orgInvitations')
      .withIndex('by_org_invite', (q) => q.eq('orgId', args.orgId).eq('inviteId', args.inviteId))
      .first();

    const doc = {
      inviteId: args.inviteId,
      orgId: args.orgId,
      email: args.email,
      role: args.role,
      departmentId: args.departmentId,
      teamId: args.teamId,
      token: args.token,
      inviteType: args.inviteType,
      invitedBy: args.invitedBy,
      status: args.status,
      createdAt: existing ? existing.createdAt : args.createdAt,
      expiresAt: args.expiresAt
    };

    const id = existing
      ? (await ctx.db.patch(existing._id, doc), existing._id)
      : await ctx.db.insert('orgInvitations', doc);
    return { id, inviteId: args.inviteId };
  }
});

/** Delete / revoke an Organisation Invitation. */
export const deleteInvitation = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    orgId: v.string(),
    inviteId: v.string()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    await requireOrgAdmin(ctx, args.orgId, userId);
    const existing = await ctx.db
      .query('orgInvitations')
      .withIndex('by_org_invite', (q) => q.eq('orgId', args.orgId).eq('inviteId', args.inviteId))
      .first();
    if (!existing) return { deleted: false };
    await ctx.db.delete(existing._id);
    return { deleted: true };
  }
});

/** Owner-only delete organisation and all child departments, teams, invites, and memberships. */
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

    for (const table of ['orgMemberships', 'orgDepartments', 'orgTeams', 'orgInvitations']) {
      const rows = await ctx.db
        .query(table)
        .withIndex('by_org', (q) => q.eq('orgId', args.orgId))
        .collect();
      for (const r of rows) await ctx.db.delete(r._id);
    }

    await ctx.db.delete(org._id);
    return { deleted: true };
  }
});
