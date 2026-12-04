import crypto from 'node:crypto';
import { db } from './db.js';
import { config } from './config.js';
import { createClerkOrganization, inviteClerkOrganizationMember } from './clerk.js';
import {
  syncUserToConvex,
  getUserOrgsFromConvex,
  getOrgDirectoryFromConvex,
  syncOrgToConvex,
  syncOrgMembershipToConvex,
  removeOrgMembershipFromConvex,
  syncOrgDepartmentToConvex,
  deleteOrgDepartmentFromConvex,
  syncOrgTeamToConvex,
  deleteOrgTeamFromConvex,
  syncOrgInvitationToConvex,
  deleteOrgInvitationFromConvex,
  deleteOrgFromConvex
} from './convex.js';

/**
 * Multi-Tenant Enterprise Organisation Engine (`server/orgs.js`)
 *
 * Hierarchy:
 *   User Account -> Multiple Organisations (Clerk Organizations synced)
 *     -> Departments -> Teams -> Members (6-Role RBAC)
 *     -> Isolated Workspaces, Invitations, Skills/Expert Finder, Analytics,
 *        Billing Plans, and Organisational Memory.
 */

export const ORG_ROLES = ['OWNER', 'ADMINISTRATOR', 'MANAGER', 'MEMBER', 'VIEWER', 'GUEST'];

export const ORG_TYPES = [
  'Business',
  'University',
  'Government',
  'NGO',
  'Consultancy',
  'Healthcare',
  'Research Institute',
  'Educational Institution',
  'Personal Workspace'
];

export const ORG_MODULES = [
  'Projects',
  'Knowledge Hub',
  'Document Studio',
  'Whiteboards',
  'Mind Maps',
  'Workflow Studio',
  'Analytics',
  'Learning Centre'
];

export const BILLING_PLANS = {
  free: { id: 'free', name: 'Starter Free', priceMonthly: 0, seatLimit: 5, storageGb: 5, sso: false },
  pro: { id: 'pro', name: 'Pro Team', priceMonthly: 18, seatLimit: 25, storageGb: 100, sso: false },
  business: { id: 'business', name: 'Business Scale', priceMonthly: 39, seatLimit: 250, storageGb: 1000, sso: true },
  enterprise: { id: 'enterprise', name: 'Enterprise', priceMonthly: 89, seatLimit: 10000, storageGb: 10000, sso: true }
};

export const ROLE_PERMISSIONS = {
  OWNER: {
    label: 'Owner',
    canManageUsers: true,
    canManageBilling: true,
    canConfigureOrg: true,
    canManageSecurity: true,
    canManageDepartments: true,
    canManageTeams: true,
    canManageRoles: true,
    canDeleteOrg: true,
    canTransferOwnership: true,
    canApproveDocs: true,
    canEditContent: true,
    canViewAnalytics: true,
    canViewInternal: true
  },
  ADMINISTRATOR: {
    label: 'Administrator',
    canManageUsers: true,
    canManageBilling: false,
    canConfigureOrg: true,
    canManageSecurity: true,
    canManageDepartments: true,
    canManageTeams: true,
    canManageRoles: true,
    canDeleteOrg: false,
    canTransferOwnership: false,
    canApproveDocs: true,
    canEditContent: true,
    canViewAnalytics: true,
    canViewInternal: true
  },
  MANAGER: {
    label: 'Manager',
    canManageUsers: false,
    canManageBilling: false,
    canConfigureOrg: false,
    canManageSecurity: false,
    canManageDepartments: false,
    canManageTeams: true,
    canManageRoles: false,
    canDeleteOrg: false,
    canTransferOwnership: false,
    canApproveDocs: true,
    canEditContent: true,
    canViewAnalytics: true,
    canViewInternal: true
  },
  MEMBER: {
    label: 'Member',
    canManageUsers: false,
    canManageBilling: false,
    canConfigureOrg: false,
    canManageSecurity: false,
    canManageDepartments: false,
    canManageTeams: false,
    canManageRoles: false,
    canDeleteOrg: false,
    canTransferOwnership: false,
    canApproveDocs: false,
    canEditContent: true,
    canViewAnalytics: false,
    canViewInternal: true
  },
  VIEWER: {
    label: 'Viewer',
    canManageUsers: false,
    canManageBilling: false,
    canConfigureOrg: false,
    canManageSecurity: false,
    canManageDepartments: false,
    canManageTeams: false,
    canManageRoles: false,
    canDeleteOrg: false,
    canTransferOwnership: false,
    canApproveDocs: false,
    canEditContent: false,
    canViewAnalytics: false,
    canViewInternal: true
  },
  GUEST: {
    label: 'Guest',
    canManageUsers: false,
    canManageBilling: false,
    canConfigureOrg: false,
    canManageSecurity: false,
    canManageDepartments: false,
    canManageTeams: false,
    canManageRoles: false,
    canDeleteOrg: false,
    canTransferOwnership: false,
    canApproveDocs: false,
    canEditContent: false,
    canViewAnalytics: false,
    canViewInternal: false
  }
};

export function normalizeOrgRole(role) {
  const r = String(role || 'MEMBER').trim().toUpperCase();
  if (r === 'ADMIN') return 'ADMINISTRATOR';
  return ORG_ROLES.includes(r) ? r : 'MEMBER';
}

export function getOrgPermissions(role) {
  const norm = normalizeOrgRole(role);
  return { role: norm, ...(ROLE_PERMISSIONS[norm] || ROLE_PERMISSIONS.MEMBER) };
}

/* ---------------- Schema Initialization ---------------- */
db.exec(`
  CREATE TABLE IF NOT EXISTS organizations (
    id            TEXT    PRIMARY KEY,
    clerk_org_id  TEXT    DEFAULT '',
    name          TEXT    NOT NULL,
    slug          TEXT    NOT NULL UNIQUE,
    logo_url      TEXT    DEFAULT '',
    org_type      TEXT    NOT NULL DEFAULT 'Business',
    industry      TEXT    DEFAULT '',
    country       TEXT    DEFAULT '',
    timezone      TEXT    DEFAULT 'UTC',
    team_size     TEXT    DEFAULT '1-10',
    website       TEXT    DEFAULT '',
    description   TEXT    DEFAULT '',
    modules_json  TEXT    NOT NULL DEFAULT '[]',
    plan          TEXT    NOT NULL DEFAULT 'free',
    seat_limit    INTEGER NOT NULL DEFAULT 5,
    billing_email TEXT    DEFAULT '',
    settings_json TEXT    NOT NULL DEFAULT '{}',
    owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS org_departments (
    id           TEXT    PRIMARY KEY,
    org_id       TEXT    NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name         TEXT    NOT NULL,
    description  TEXT    DEFAULT '',
    head_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    goals_json   TEXT    NOT NULL DEFAULT '[]',
    created_at   INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS org_teams (
    id            TEXT    PRIMARY KEY,
    org_id        TEXT    NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    department_id TEXT    REFERENCES org_departments(id) ON DELETE SET NULL,
    name          TEXT    NOT NULL,
    description   TEXT    DEFAULT '',
    lead_user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at    INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS org_memberships (
    id            TEXT    PRIMARY KEY,
    org_id        TEXT    NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role          TEXT    NOT NULL DEFAULT 'MEMBER',
    department_id TEXT    DEFAULT '',
    team_id       TEXT    DEFAULT '',
    job_title     TEXT    DEFAULT '',
    skills_json   TEXT    NOT NULL DEFAULT '{}',
    availability  TEXT    NOT NULL DEFAULT 'Available',
    workload      INTEGER NOT NULL DEFAULT 50,
    location      TEXT    DEFAULT '',
    joined_at     INTEGER NOT NULL,
    UNIQUE(org_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS org_invitations (
    id            TEXT    PRIMARY KEY,
    org_id        TEXT    NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    email         TEXT    DEFAULT '',
    role          TEXT    NOT NULL DEFAULT 'MEMBER',
    department_id TEXT    DEFAULT '',
    team_id       TEXT    DEFAULT '',
    token         TEXT    NOT NULL UNIQUE,
    invite_type   TEXT    NOT NULL DEFAULT 'email',
    invited_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    status        TEXT    NOT NULL DEFAULT 'pending',
    created_at    INTEGER NOT NULL,
    expires_at    INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS org_memory_items (
    id          TEXT    PRIMARY KEY,
    org_id      TEXT    NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    source_type TEXT    NOT NULL DEFAULT 'document',
    title       TEXT    NOT NULL,
    summary     TEXT    DEFAULT '',
    link        TEXT    DEFAULT '',
    author_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
    tags_json   TEXT    NOT NULL DEFAULT '[]',
    created_at  INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_active_org (
    user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    org_id     TEXT    NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    updated_at INTEGER NOT NULL
  );
`);

db.exec('CREATE INDEX IF NOT EXISTS idx_org_members_org ON org_memberships(org_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_org_members_user ON org_memberships(user_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_org_depts_org ON org_departments(org_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_org_teams_org ON org_teams(org_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_org_invites_org ON org_invitations(org_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_org_memory_org ON org_memory_items(org_id, created_at DESC)');

// Multi-tenant isolation columns on core tenant-scoped tables (idempotent)
try { db.exec("ALTER TABLE boards ADD COLUMN org_id TEXT DEFAULT ''"); } catch {}
try { db.exec("ALTER TABLE files ADD COLUMN org_id TEXT DEFAULT ''"); } catch {}
try { db.exec("ALTER TABLE activity_logs ADD COLUMN org_id TEXT DEFAULT ''"); } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN clerk_user_id TEXT DEFAULT ''"); } catch {}
try { db.exec("ALTER TABLE org_memberships ADD COLUMN meta_json TEXT NOT NULL DEFAULT '{}'"); } catch {}
try { db.exec("ALTER TABLE org_teams ADD COLUMN needs_json TEXT NOT NULL DEFAULT '[]'"); } catch {}

function safeJson(raw, fallback) {
  try { return JSON.parse(raw); } catch { return fallback; }
}

function slugify(text) {
  return String(text || 'org')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 42) || 'org';
}

function hydrateOrg(row, membership = null) {
  if (!row) return null;
  const planMeta = BILLING_PLANS[row.plan] || BILLING_PLANS.free;
  return {
    id: row.id,
    clerkOrgId: row.clerk_org_id || '',
    name: row.name,
    slug: row.slug,
    logoUrl: row.logo_url || '',
    orgType: row.org_type || 'Business',
    industry: row.industry || '',
    country: row.country || '',
    timezone: row.timezone || 'UTC',
    teamSize: row.team_size || '1-10',
    website: row.website || '',
    description: row.description || '',
    modules: safeJson(row.modules_json, ORG_MODULES),
    plan: row.plan || 'free',
    planDetails: planMeta,
    seatLimit: Number(row.seat_limit) || planMeta.seatLimit,
    billingEmail: row.billing_email || '',
    settings: safeJson(row.settings_json, {}),
    ownerUserId: row.owner_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(membership ? { role: normalizeOrgRole(membership.role), permissions: getOrgPermissions(membership.role) } : {})
  };
}

export function listUserOrganizations(userId) {
  if (!userId) return [];
  const rows = db.prepare(`
    SELECT o.*, m.role AS member_role, m.department_id, m.team_id
    FROM org_memberships m
    JOIN organizations o ON o.id = m.org_id
    WHERE m.user_id = ?
    ORDER BY o.created_at ASC
  `).all(userId);
  return rows.map((r) => hydrateOrg(r, { role: r.member_role }));
}

export function getActiveOrgContext(userId) {
  if (!userId) return { activeOrg: null, organizations: [], membership: null, permissions: null, needsOnboarding: true };
  const orgs = listUserOrganizations(userId);
  if (!orgs.length) {
    return { activeOrg: null, organizations: [], membership: null, permissions: null, needsOnboarding: true };
  }
  const activeRow = db.prepare('SELECT org_id FROM user_active_org WHERE user_id = ?').get(userId);
  let active = (activeRow && orgs.find((o) => o.id === activeRow.org_id)) || orgs[0];
  if (!activeRow || activeRow.org_id !== active.id) {
    db.prepare(`
      INSERT INTO user_active_org (user_id, org_id, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET org_id = excluded.org_id, updated_at = excluded.updated_at
    `).run(userId, active.id, Date.now());
  }
  const membership = db.prepare('SELECT * FROM org_memberships WHERE org_id = ? AND user_id = ?').get(active.id, userId);
  const permissions = getOrgPermissions(membership ? membership.role : 'MEMBER');
  return {
    activeOrg: active,
    organizations: orgs,
    membership,
    permissions,
    needsOnboarding: false
  };
}

export function switchActiveOrganization(userId, orgId) {
  const membership = db.prepare('SELECT * FROM org_memberships WHERE org_id = ? AND user_id = ?').get(String(orgId), userId);
  if (!membership) {
    const err = new Error('You do not belong to that organisation.');
    err.status = 403;
    throw err;
  }
  db.prepare(`
    INSERT INTO user_active_org (user_id, org_id, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET org_id = excluded.org_id, updated_at = excluded.updated_at
  `).run(userId, String(orgId), Date.now());
  return getActiveOrgContext(userId);
}

export async function createOrganization({
  owner,
  name,
  logoUrl = '',
  orgType = 'Business',
  industry = '',
  country = '',
  timezone = 'UTC',
  teamSize = '1-10',
  website = '',
  description = '',
  modules = ORG_MODULES,
  plan = 'free',
  invites = []
}) {
  const cleanName = String(name || '').trim().slice(0, 100);
  if (!cleanName) {
    const err = new Error('Organisation name is required.');
    err.status = 400;
    throw err;
  }
  const now = Date.now();
  const id = `org_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const baseSlug = slugify(cleanName);
  const existingSlug = db.prepare('SELECT id FROM organizations WHERE slug = ?').get(baseSlug);
  const slug = existingSlug ? `${baseSlug}-${crypto.randomBytes(2).toString('hex')}` : baseSlug;
  const planMeta = BILLING_PLANS[plan] || BILLING_PLANS.free;
  const cleanModules = Array.isArray(modules) && modules.length ? modules.map(String) : ORG_MODULES;

  // Best-effort sync to Clerk Organizations
  const clerkOrg = await createClerkOrganization({
    name: cleanName,
    slug,
    createdBy: owner.clerk_user_id || undefined,
    publicMetadata: { orgType, industry, country, quantalflowOrgId: id }
  });

  db.prepare(`
    INSERT INTO organizations (
      id, clerk_org_id, name, slug, logo_url, org_type, industry, country, timezone,
      team_size, website, description, modules_json, plan, seat_limit, billing_email,
      settings_json, owner_user_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    clerkOrg ? clerkOrg.id : '',
    cleanName,
    slug,
    String(logoUrl || '').slice(0, 500),
    ORG_TYPES.includes(orgType) ? orgType : 'Business',
    String(industry || '').slice(0, 80),
    String(country || '').slice(0, 80),
    String(timezone || 'UTC').slice(0, 60),
    String(teamSize || '1-10').slice(0, 30),
    String(website || '').slice(0, 200),
    String(description || '').slice(0, 600),
    JSON.stringify(cleanModules),
    planMeta.id,
    planMeta.seatLimit,
    owner.email || '',
    JSON.stringify({ mfaRequired: false, ssoEnabled: planMeta.sso, allowGuestLinks: true }),
    owner.id,
    now,
    now
  );

  // Create default starter Department & Team for non-personal orgs
  let defaultDeptId = '';
  let defaultTeamId = '';
  if (orgType !== 'Personal Workspace') {
    defaultDeptId = `dept_${crypto.randomBytes(4).toString('hex')}`;
    db.prepare('INSERT INTO org_departments (id, org_id, name, description, head_user_id, goals_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(defaultDeptId, id, 'Operations', 'Core operations and delivery', owner.id, '[]', now);
    defaultTeamId = `team_${crypto.randomBytes(4).toString('hex')}`;
    db.prepare('INSERT INTO org_teams (id, org_id, department_id, name, description, lead_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(defaultTeamId, id, defaultDeptId, 'Core Team', 'Founding workspace team', owner.id, now);
  }

  // Add creator as OWNER
  const memId = `mem_${crypto.randomBytes(4).toString('hex')}`;
  db.prepare(`
    INSERT INTO org_memberships (
      id, org_id, user_id, role, department_id, team_id, job_title, skills_json, availability, workload, location, joined_at
    ) VALUES (?, ?, ?, 'OWNER', ?, ?, ?, ?, 'Available', 45, ?, ?)
  `).run(
    memId,
    id,
    owner.id,
    defaultDeptId,
    defaultTeamId,
    owner.title || 'Founder / Owner',
    JSON.stringify({ technical: [], business: ['Strategy', 'Leadership'], research: [], tools: ['QuantalFlow'], certifications: [], interests: [] }),
    country || '',
    now
  );

  // Set as active organisation
  db.prepare(`
    INSERT INTO user_active_org (user_id, org_id, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET org_id = excluded.org_id, updated_at = excluded.updated_at
  `).run(owner.id, id, now);

  // Seed initial Organisational Memory record
  addOrgMemoryItem({
    orgId: id,
    sourceType: 'decision',
    title: `${cleanName} workspace launched`,
    summary: `Initialised ${orgType} organisation with modules: ${cleanModules.join(', ')}.`,
    link: '/dashboard/people/',
    authorId: owner.id,
    tags: [orgType, industry || 'Workspace'].filter(Boolean)
  });

  // Process initial onboarding invitations
  if (Array.isArray(invites) && invites.length) {
    for (const inv of invites.slice(0, 50)) {
      if (!inv || !inv.email) continue;
      try {
        await createOrgInvitation({
          orgId: id,
          inviter: owner,
          email: inv.email,
          role: inv.role || 'MEMBER',
          departmentId: inv.departmentId || defaultDeptId,
          teamId: inv.teamId || defaultTeamId,
          inviteType: 'email'
        });
      } catch {}
    }
  }

  const ctx = getActiveOrgContext(owner.id);
  if (ctx.activeOrg) {
    syncOrgToConvex(owner.id, ctx.activeOrg);
    if (defaultDeptId) {
      const deptRow = db.prepare('SELECT * FROM org_departments WHERE id = ?').get(defaultDeptId);
      if (deptRow) syncOrgDepartmentToConvex(owner.id, id, deptRow);
    }
    if (defaultTeamId) {
      const teamRow = db.prepare('SELECT * FROM org_teams WHERE id = ?').get(defaultTeamId);
      if (teamRow) syncOrgTeamToConvex(owner.id, id, teamRow);
    }
    syncMemberRowToConvex(owner.id, id, owner.id);
  }
  return ctx;
}

export function updateOrganization({ orgId, actor, patch }) {
  const mem = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, actor.id);
  const perms = getOrgPermissions(mem ? mem.role : '');
  if (!mem || !perms.canConfigureOrg) {
    const err = new Error('Only Organisation Owners or Administrators can update organisation settings.');
    err.status = 403;
    throw err;
  }
  if ((patch.plan !== undefined || patch.billingEmail !== undefined) && !perms.canManageBilling) {
    const err = new Error('Only the Organisation Owner can manage billing and subscription plans.');
    err.status = 403;
    throw err;
  }

  const cur = db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId);
  if (!cur) {
    const err = new Error('Organisation not found.');
    err.status = 404;
    throw err;
  }
  const nextPlan = patch.plan && BILLING_PLANS[patch.plan] ? BILLING_PLANS[patch.plan] : (BILLING_PLANS[cur.plan] || BILLING_PLANS.free);
  const nextModules = Array.isArray(patch.modules) ? JSON.stringify(patch.modules.map(String)) : cur.modules_json;
  const nextSettings = patch.settings && typeof patch.settings === 'object'
    ? JSON.stringify({ ...safeJson(cur.settings_json, {}), ...patch.settings })
    : cur.settings_json;

  db.prepare(`
    UPDATE organizations SET
      name = ?, logo_url = ?, org_type = ?, industry = ?, country = ?, timezone = ?,
      team_size = ?, website = ?, description = ?, modules_json = ?,
      plan = ?, seat_limit = ?, billing_email = ?, settings_json = ?, updated_at = ?
    WHERE id = ?
  `).run(
    patch.name !== undefined ? String(patch.name).trim().slice(0, 100) || cur.name : cur.name,
    patch.logoUrl !== undefined ? String(patch.logoUrl).slice(0, 500) : cur.logo_url,
    patch.orgType && ORG_TYPES.includes(patch.orgType) ? patch.orgType : cur.org_type,
    patch.industry !== undefined ? String(patch.industry).slice(0, 80) : cur.industry,
    patch.country !== undefined ? String(patch.country).slice(0, 80) : cur.country,
    patch.timezone !== undefined ? String(patch.timezone).slice(0, 60) : cur.timezone,
    patch.teamSize !== undefined ? String(patch.teamSize).slice(0, 30) : cur.team_size,
    patch.website !== undefined ? String(patch.website).slice(0, 200) : cur.website,
    patch.description !== undefined ? String(patch.description).slice(0, 600) : cur.description,
    nextModules,
    nextPlan.id,
    nextPlan.seatLimit,
    patch.billingEmail !== undefined ? String(patch.billingEmail).slice(0, 160) : cur.billing_email,
    nextSettings,
    Date.now(),
    orgId
  );

  const hydrated = hydrateOrg(db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId), mem);
  if (hydrated) syncOrgToConvex(actor.id, hydrated);
  return hydrated;
}

/**
 * Update People & Teams workspace state stored inside `organizations.settings_json.peopleWorkspace`
 * (leave requests, custom role matrix, saved views, join requests, and people log) and mirror to Convex.
 */
export function updatePeopleWorkspaceState({ orgId, actor, patch }) {
  const mem = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, actor.id);
  if (!mem) { const e = new Error('Forbidden.'); e.status = 403; throw e; }
  const perms = getOrgPermissions(mem.role);
  if (!perms.canEditContent && !perms.canManagePeople && !perms.canConfigureOrg) {
    const e = new Error('Viewers and Guests cannot modify organisation workspace state.');
    e.status = 403;
    throw e;
  }
  const cur = db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId);
  if (!cur) { const e = new Error('Organisation not found.'); e.status = 404; throw e; }

  const settings = safeJson(cur.settings_json, {});
  const currentPw = (settings.peopleWorkspace && typeof settings.peopleWorkspace === 'object')
    ? settings.peopleWorkspace
    : {};

  // Roles matrix changes require role/user management permissions
  if (patch.roles !== undefined && !perms.canManageRoles && !perms.canConfigureOrg) {
    const e = new Error('Only Owners and Administrators can modify workspace roles.');
    e.status = 403;
    throw e;
  }

  const nextPw = { ...currentPw };
  if (Array.isArray(patch.roles)) nextPw.roles = patch.roles.slice(0, 30);
  if (Array.isArray(patch.leaves)) nextPw.leaves = patch.leaves.slice(0, 500);
  if (Array.isArray(patch.joinRequests)) nextPw.joinRequests = patch.joinRequests.slice(0, 200);
  if (Array.isArray(patch.savedViews)) nextPw.savedViews = patch.savedViews.slice(0, 50);
  if (Array.isArray(patch.log)) nextPw.log = patch.log.slice(0, 300);

  const nextSettings = { ...settings, peopleWorkspace: nextPw };
  db.prepare('UPDATE organizations SET settings_json = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(nextSettings), Date.now(), orgId);

  const hydrated = hydrateOrg(db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId), mem);
  if (hydrated) syncOrgToConvex(cur.owner_user_id || actor.id, hydrated);
  return nextPw;
}

export function deleteOrganization({ orgId, actor }) {
  const mem = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, actor.id);
  const perms = getOrgPermissions(mem ? mem.role : '');
  if (!mem || !perms.canDeleteOrg) {
    const err = new Error('Only the Organisation Owner can delete this organisation.');
    err.status = 403;
    throw err;
  }
  db.prepare('DELETE FROM organizations WHERE id = ?').run(orgId);
  deleteOrgFromConvex(actor.id, orgId);
  return { ok: true };
}

export function createDepartment({ orgId, actor, name, description = '', headUserId = null, goals = [] }) {
  const mem = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, actor.id);
  if (!mem || !getOrgPermissions(mem.role).canManageDepartments) {
    const err = new Error('Only Owners and Administrators can manage departments.');
    err.status = 403;
    throw err;
  }
  const cleanName = String(name || '').trim().slice(0, 80);
  if (!cleanName) { const e = new Error('Department name is required.'); e.status = 400; throw e; }
  const id = `dept_${crypto.randomBytes(4).toString('hex')}`;
  db.prepare('INSERT INTO org_departments (id, org_id, name, description, head_user_id, goals_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, orgId, cleanName, String(description || '').slice(0, 300), headUserId ? Number(headUserId) : null, JSON.stringify(Array.isArray(goals) ? goals : []), Date.now());
  const created = db.prepare('SELECT * FROM org_departments WHERE id = ?').get(id);
  syncOrgDepartmentToConvex(actor.id, orgId, created);
  return created;
}

export function updateDepartment({ orgId, actor, deptId, name, description, headUserId }) {
  const mem = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, actor.id);
  if (!mem || !getOrgPermissions(mem.role).canManageDepartments) {
    const err = new Error('Only Owners and Administrators can update departments.');
    err.status = 403;
    throw err;
  }
  const cur = db.prepare('SELECT * FROM org_departments WHERE id = ? AND org_id = ?').get(String(deptId), orgId);
  if (!cur) {
    const err = new Error('Department not found.');
    err.status = 404;
    throw err;
  }
  const nextName = name !== undefined ? (String(name || '').trim().slice(0, 80) || cur.name) : cur.name;
  const nextDesc = description !== undefined ? String(description || '').slice(0, 300) : cur.description;
  const nextHead = headUserId !== undefined ? (headUserId ? Number(headUserId) : null) : cur.head_user_id;
  db.prepare('UPDATE org_departments SET name = ?, description = ?, head_user_id = ? WHERE id = ? AND org_id = ?')
    .run(nextName, nextDesc, nextHead, cur.id, orgId);
  const updated = db.prepare('SELECT * FROM org_departments WHERE id = ?').get(cur.id);
  syncOrgDepartmentToConvex(actor.id, orgId, updated);
  return updated;
}

export function deleteDepartment({ orgId, actor, deptId }) {
  const mem = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, actor.id);
  if (!mem || !getOrgPermissions(mem.role).canManageDepartments) {
    const err = new Error('Only Owners and Administrators can delete departments.');
    err.status = 403;
    throw err;
  }
  const id = String(deptId);
  db.prepare("UPDATE org_memberships SET department_id = '' WHERE org_id = ? AND department_id = ?").run(orgId, id);
  db.prepare('UPDATE org_teams SET department_id = NULL WHERE org_id = ? AND department_id = ?').run(orgId, id);
  db.prepare('DELETE FROM org_departments WHERE id = ? AND org_id = ?').run(id, orgId);
  deleteOrgDepartmentFromConvex(actor.id, orgId, id);
  return { ok: true };
}

export function createTeam({ orgId, actor, departmentId = null, name, description = '', leadUserId = null, needs = [], memberUserIds = [] }) {
  const mem = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, actor.id);
  if (!mem || !getOrgPermissions(mem.role).canManageTeams) {
    const err = new Error('Only Owners, Administrators, and Managers can create teams.');
    err.status = 403;
    throw err;
  }
  const cleanName = String(name || '').trim().slice(0, 80);
  if (!cleanName) { const e = new Error('Team name is required.'); e.status = 400; throw e; }
  const id = `team_${crypto.randomBytes(4).toString('hex')}`;
  const cleanDept = departmentId ? String(departmentId) : null;
  const cleanLead = leadUserId ? Number(leadUserId) : null;
  const needsJson = JSON.stringify(Array.isArray(needs) ? needs : []);
  db.prepare('INSERT INTO org_teams (id, org_id, department_id, name, description, lead_user_id, needs_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, orgId, cleanDept, cleanName, String(description || '').slice(0, 300), cleanLead, needsJson, Date.now());

  const initialMembers = new Set(Array.isArray(memberUserIds) ? memberUserIds.map(Number).filter(Boolean) : []);
  if (cleanLead) initialMembers.add(cleanLead);
  for (const uid of initialMembers) {
    db.prepare(`
      UPDATE org_memberships
      SET team_id = ?, department_id = CASE WHEN ? != '' THEN ? ELSE department_id END
      WHERE org_id = ? AND user_id = ?
    `).run(id, cleanDept || '', cleanDept || '', orgId, uid);
    syncMemberRowToConvex(actor.id, orgId, uid);
  }

  const created = db.prepare('SELECT * FROM org_teams WHERE id = ?').get(id);
  syncOrgTeamToConvex(actor.id, orgId, created);
  return created;
}

export function updateTeam({ orgId, actor, teamId, name, description, departmentId, leadUserId, needs, addUserIds, removeUserIds }) {
  const mem = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, actor.id);
  if (!mem || !getOrgPermissions(mem.role).canManageTeams) {
    const err = new Error('Only Owners, Administrators, and Managers can update teams.');
    err.status = 403;
    throw err;
  }
  const cur = db.prepare('SELECT * FROM org_teams WHERE id = ? AND org_id = ?').get(String(teamId), orgId);
  if (!cur) {
    const err = new Error('Team not found.');
    err.status = 404;
    throw err;
  }
  const nextName = name !== undefined ? (String(name || '').trim().slice(0, 80) || cur.name) : cur.name;
  const nextDesc = description !== undefined ? String(description || '').slice(0, 300) : cur.description;
  const nextDept = departmentId !== undefined ? (departmentId ? String(departmentId) : null) : cur.department_id;
  const nextLead = leadUserId !== undefined ? (leadUserId ? Number(leadUserId) : null) : cur.lead_user_id;
  const nextNeeds = needs !== undefined ? JSON.stringify(Array.isArray(needs) ? needs : []) : (cur.needs_json || '[]');

  db.prepare('UPDATE org_teams SET name = ?, description = ?, department_id = ?, lead_user_id = ?, needs_json = ? WHERE id = ? AND org_id = ?')
    .run(nextName, nextDesc, nextDept, nextLead, nextNeeds, cur.id, orgId);

  if (Array.isArray(addUserIds)) {
    for (const uid of addUserIds.map(Number).filter(Boolean)) {
      db.prepare(`
        UPDATE org_memberships
        SET team_id = ?, department_id = CASE WHEN ? != '' THEN ? ELSE department_id END
        WHERE org_id = ? AND user_id = ?
      `).run(cur.id, nextDept || '', nextDept || '', orgId, uid);
      syncMemberRowToConvex(actor.id, orgId, uid);
    }
  }
  if (Array.isArray(removeUserIds)) {
    for (const uid of removeUserIds.map(Number).filter(Boolean)) {
      db.prepare("UPDATE org_memberships SET team_id = '' WHERE org_id = ? AND user_id = ? AND team_id = ?")
        .run(orgId, uid, cur.id);
      syncMemberRowToConvex(actor.id, orgId, uid);
    }
  }

  const updated = db.prepare('SELECT * FROM org_teams WHERE id = ?').get(cur.id);
  syncOrgTeamToConvex(actor.id, orgId, updated);
  return updated ? { ...updated, needs: safeJson(updated.needs_json, []) } : updated;
}

export function deleteTeam({ orgId, actor, teamId }) {
  const mem = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, actor.id);
  if (!mem || !getOrgPermissions(mem.role).canManageTeams) {
    const err = new Error('Insufficient permissions to delete team.');
    err.status = 403;
    throw err;
  }
  const id = String(teamId);
  db.prepare("UPDATE org_memberships SET team_id = '' WHERE org_id = ? AND team_id = ?").run(orgId, id);
  db.prepare('DELETE FROM org_teams WHERE id = ? AND org_id = ?').run(id, orgId);
  deleteOrgTeamFromConvex(actor.id, orgId, id);
  return { ok: true };
}

function syncMemberRowToConvex(actorUserId, orgId, memberUserId) {
  const row = db.prepare(`
    SELECT m.*, u.name AS user_name, u.email AS user_email, u.avatar_url AS user_avatar
    FROM org_memberships m
    JOIN users u ON u.id = m.user_id
    WHERE m.org_id = ? AND m.user_id = ?
  `).get(orgId, Number(memberUserId));
  if (!row) return Promise.resolve(null);
  return syncOrgMembershipToConvex(actorUserId || memberUserId, {
    id: row.id,
    orgId,
    memberUserId: row.user_id,
    memberName: row.user_name || '',
    memberEmail: row.user_email || '',
    avatarUrl: row.user_avatar || '',
    role: row.role,
    departmentId: row.department_id || '',
    teamId: row.team_id || '',
    jobTitle: row.job_title || '',
    skillsJson: row.skills_json || '{}',
    metaJson: row.meta_json || '{}',
    availability: row.availability || 'Available',
    workload: Number(row.workload) || 0,
    location: row.location || '',
    joinedAt: row.joined_at || Date.now()
  });
}

export async function createOrgInvitation({ orgId, inviter, email = '', role = 'MEMBER', departmentId = '', teamId = '', inviteType = 'email' }) {
  const mem = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, inviter.id);
  if (!mem || !getOrgPermissions(mem.role).canManageUsers) {
    const err = new Error('Only Owners and Administrators can invite users.');
    err.status = 403;
    throw err;
  }
  const org = db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId);
  const normRole = normalizeOrgRole(role);
  const cleanEmail = String(email || '').trim().toLowerCase();
  const id = `inv_${crypto.randomBytes(4).toString('hex')}`;
  const token = crypto.randomBytes(12).toString('hex');
  const now = Date.now();
  const expiresAt = now + 1000 * 60 * 60 * 24 * 14; // 14 days

  db.prepare(`
    INSERT INTO org_invitations (id, org_id, email, role, department_id, team_id, token, invite_type, invited_by, status, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(id, orgId, cleanEmail, normRole, departmentId || '', teamId || '', token, inviteType, inviter.id, now, expiresAt);

  // If the invited email already has a local account, attach membership immediately
  if (cleanEmail) {
    const existingUser = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(cleanEmail);
    if (existingUser) {
      db.prepare(`
        INSERT OR IGNORE INTO org_memberships (id, org_id, user_id, role, department_id, team_id, job_title, skills_json, availability, workload, location, joined_at)
        VALUES (?, ?, ?, ?, ?, ?, '', '{}', 'Available', 40, '', ?)
      `).run(`mem_${crypto.randomBytes(4).toString('hex')}`, orgId, existingUser.id, normRole, departmentId || '', teamId || '', now);
      db.prepare("UPDATE org_invitations SET status = 'accepted' WHERE id = ?").run(id);
      syncMemberRowToConvex(inviter.id, orgId, existingUser.id);
    }
    if (org && org.clerk_org_id) {
      await inviteClerkOrganizationMember({
        clerkOrgId: org.clerk_org_id,
        emailAddress: cleanEmail,
        inviterUserId: inviter.clerk_user_id || undefined,
        role: normRole
      });
    }
  }

  const created = db.prepare('SELECT * FROM org_invitations WHERE id = ?').get(id);
  syncOrgInvitationToConvex(inviter.id, orgId, created);
  return created;
}

export function acceptPendingOrgInvitationsForUser(user) {
  if (!user || !user.email) return 0;
  const email = String(user.email).trim().toLowerCase();
  const pending = db.prepare("SELECT * FROM org_invitations WHERE LOWER(email) = ? AND status = 'pending' AND expires_at > ?").all(email, Date.now());
  let accepted = 0;
  for (const inv of pending) {
    db.prepare(`
      INSERT OR IGNORE INTO org_memberships (id, org_id, user_id, role, department_id, team_id, job_title, skills_json, availability, workload, location, joined_at)
      VALUES (?, ?, ?, ?, ?, ?, '', '{}', 'Available', 40, '', ?)
    `).run(`mem_${crypto.randomBytes(4).toString('hex')}`, inv.org_id, user.id, inv.role, inv.department_id || '', inv.team_id || '', Date.now());
    db.prepare("UPDATE org_invitations SET status = 'accepted' WHERE id = ?").run(inv.id);
    const updatedInv = db.prepare('SELECT * FROM org_invitations WHERE id = ?').get(inv.id);
    if (updatedInv) syncOrgInvitationToConvex(user.id, inv.org_id, updatedInv);
    syncMemberRowToConvex(user.id, inv.org_id, user.id);
    accepted += 1;
  }
  return accepted;
}

function orgRoleToWorkspacePermission(orgRole) {
  const r = normalizeOrgRole(orgRole);
  if (r === 'OWNER' || r === 'ADMINISTRATOR') return 'admin';
  if (r === 'MANAGER' || r === 'MEMBER') return 'editor';
  return 'viewer';
}

function syncWorkspaceMemberFromOrg(orgOwnerUserId, memberUserId, email, orgRole, invitedBy) {
  if (!orgOwnerUserId || !email || Number(orgOwnerUserId) === Number(memberUserId)) return;
  const now = Date.now();
  const perm = orgRoleToWorkspacePermission(orgRole);
  try {
    db.prepare(`
      INSERT INTO workspace_members (owner_user_id, member_user_id, email, permission, status, invited_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
      ON CONFLICT(owner_user_id, email) DO UPDATE SET
        member_user_id = COALESCE(excluded.member_user_id, workspace_members.member_user_id),
        permission = excluded.permission,
        status = 'active',
        updated_at = excluded.updated_at
    `).run(orgOwnerUserId, memberUserId || null, String(email).trim().toLowerCase(), perm, invitedBy || orgOwnerUserId, now, now);
  } catch {}
}

/**
 * Directly add or provision an individual member into the organisation (and
 * optionally straight into a Department & Team) so teams can be assembled
 * immediately without waiting on an external email signup round-trip.
 */
export function addOrgMemberDirect({
  orgId,
  actor,
  name,
  email,
  role = 'MEMBER',
  departmentId = '',
  teamId = '',
  jobTitle = '',
  availability = 'Available',
  workload = 40,
  location = '',
  skills = null
}) {
  const actorMem = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, actor.id);
  if (!actorMem) { const e = new Error('Forbidden.'); e.status = 403; throw e; }
  const perms = getOrgPermissions(actorMem.role);
  if (!perms.canManageUsers && !perms.canManageTeams) {
    const e = new Error('Only Owners, Administrators, and Managers can add team members.');
    e.status = 403;
    throw e;
  }

  const cleanName = String(name || '').trim().slice(0, 80);
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanName) { const e = new Error('Member name is required.'); e.status = 400; throw e; }
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
    const e = new Error('Enter a valid email address.');
    e.status = 400;
    throw e;
  }

  let normRole = normalizeOrgRole(role);
  if (!perms.canManageRoles && (normRole === 'OWNER' || normRole === 'ADMINISTRATOR')) {
    normRole = 'MEMBER';
  }
  if (normRole === 'OWNER' && actorMem.role !== 'OWNER') {
    normRole = 'ADMINISTRATOR';
  }

  const org = db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId);
  if (!org) { const e = new Error('Organisation not found.'); e.status = 404; throw e; }

  const now = Date.now();
  let targetUser = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(cleanEmail);
  if (!targetUser) {
    const salt = crypto.randomBytes(16).toString('base64url');
    const randomSecret = crypto.randomBytes(24).toString('hex');
    const derived = crypto.scryptSync(randomSecret, salt, 64, { N: 16384, r: 8, p: 1 }).toString('base64url');
    const placeholderHash = `scrypt$16384$8$1$${salt}$${derived}`;
    const info = db.prepare(`
      INSERT INTO users (email, name, role, title, company, password_hash, onboarding_completed_at, created_at)
      VALUES (?, ?, 'member', ?, ?, ?, ?, ?)
    `).run(cleanEmail, cleanName, String(jobTitle || '').slice(0, 100), org.name || '', placeholderHash, now, now);
    targetUser = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  } else if (jobTitle && !targetUser.title) {
    db.prepare('UPDATE users SET title = ? WHERE id = ?').run(String(jobTitle).slice(0, 100), targetUser.id);
  }

  const normalizedSkills = skills && typeof skills === 'object'
    ? {
        technical: Array.isArray(skills.technical) ? skills.technical.map(String).slice(0, 20) : [],
        business: Array.isArray(skills.business) ? skills.business.map(String).slice(0, 20) : [],
        research: Array.isArray(skills.research) ? skills.research.map(String).slice(0, 20) : [],
        tools: Array.isArray(skills.tools) ? skills.tools.map(String).slice(0, 20) : [],
        certifications: Array.isArray(skills.certifications) ? skills.certifications.map(String).slice(0, 20) : [],
        interests: Array.isArray(skills.interests) ? skills.interests.map(String).slice(0, 20) : []
      }
    : { technical: [], business: [], research: [], tools: [], certifications: [], interests: [] };

  let resolvedDeptId = String(departmentId || '');
  const resolvedTeamId = String(teamId || '');
  if (resolvedTeamId && !resolvedDeptId) {
    const teamRow = db.prepare('SELECT department_id FROM org_teams WHERE id = ? AND org_id = ?').get(resolvedTeamId, orgId);
    if (teamRow && teamRow.department_id) resolvedDeptId = teamRow.department_id;
  }

  const clampedWorkload = Math.max(0, Math.min(100, Number.isFinite(Number(workload)) ? Number(workload) : 40));
  const memId = `mem_${crypto.randomBytes(4).toString('hex')}`;

  db.prepare(`
    INSERT INTO org_memberships (
      id, org_id, user_id, role, department_id, team_id, job_title, skills_json, availability, workload, location, joined_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(org_id, user_id) DO UPDATE SET
      role = CASE WHEN org_memberships.role = 'OWNER' THEN 'OWNER' ELSE excluded.role END,
      department_id = CASE WHEN excluded.department_id != '' THEN excluded.department_id ELSE org_memberships.department_id END,
      team_id = CASE WHEN excluded.team_id != '' THEN excluded.team_id ELSE org_memberships.team_id END,
      job_title = CASE WHEN excluded.job_title != '' THEN excluded.job_title ELSE org_memberships.job_title END,
      skills_json = CASE WHEN excluded.skills_json != '{"technical":[],"business":[],"research":[],"tools":[],"certifications":[],"interests":[]}' THEN excluded.skills_json ELSE org_memberships.skills_json END,
      availability = excluded.availability,
      workload = excluded.workload,
      location = CASE WHEN excluded.location != '' THEN excluded.location ELSE org_memberships.location END
  `).run(
    memId,
    orgId,
    targetUser.id,
    normRole,
    resolvedDeptId,
    resolvedTeamId,
    String(jobTitle || '').slice(0, 100),
    JSON.stringify(normalizedSkills),
    String(availability || 'Available').slice(0, 30),
    clampedWorkload,
    String(location || '').slice(0, 100),
    now
  );

  // Mark any pending org invitations for this email as accepted
  db.prepare("UPDATE org_invitations SET status = 'accepted' WHERE org_id = ? AND LOWER(email) = ? AND status = 'pending'")
    .run(orgId, cleanEmail);

  // Unify with workspace_members so board/plan/CRM sharing works seamlessly
  syncWorkspaceMemberFromOrg(org.owner_user_id, targetUser.id, cleanEmail, normRole, actor.id);

  // Sync user account + full membership (including skills, team & dept) to Convex
  syncUserToConvex(targetUser, targetUser.password_hash);
  syncMemberRowToConvex(actor.id, orgId, targetUser.id);

  const savedMem = db.prepare('SELECT * FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, targetUser.id);

  return {
    userId: targetUser.id,
    name: targetUser.name,
    email: targetUser.email,
    avatarUrl: targetUser.avatar_url || '',
    role: savedMem ? normalizeOrgRole(savedMem.role) : normRole,
    departmentId: savedMem ? savedMem.department_id : resolvedDeptId,
    teamId: savedMem ? savedMem.team_id : resolvedTeamId,
    jobTitle: savedMem ? savedMem.job_title : String(jobTitle || ''),
    skills: savedMem ? safeJson(savedMem.skills_json, normalizedSkills) : normalizedSkills,
    availability: savedMem ? savedMem.availability : availability,
    workload: savedMem ? Number(savedMem.workload) : clampedWorkload,
    location: savedMem ? savedMem.location : location
  };
}

export function renewOrgInvitation({ orgId, actor, inviteId }) {
  const mem = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, actor.id);
  if (!mem || !getOrgPermissions(mem.role).canManageUsers) {
    const err = new Error('Only Owners and Administrators can renew invitations.');
    err.status = 403;
    throw err;
  }
  const id = String(inviteId);
  const now = Date.now();
  const expiresAt = now + 1000 * 60 * 60 * 24 * 7; // 7 days
  db.prepare('UPDATE org_invitations SET created_at = ?, expires_at = ?, status = ? WHERE id = ? AND org_id = ?')
    .run(now, expiresAt, 'pending', id, orgId);
  const updated = db.prepare('SELECT * FROM org_invitations WHERE id = ? AND org_id = ?').get(id, orgId);
  if (updated) syncOrgInvitationToConvex(actor.id, orgId, updated);
  return updated;
}

export function revokeOrgInvitation({ orgId, actor, inviteId }) {
  const mem = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, actor.id);
  if (!mem || !getOrgPermissions(mem.role).canManageUsers) {
    const err = new Error('Only Owners and Administrators can revoke invitations.');
    err.status = 403;
    throw err;
  }
  const id = String(inviteId);
  const info = db.prepare('DELETE FROM org_invitations WHERE id = ? AND org_id = ?').run(id, orgId);
  deleteOrgInvitationFromConvex(actor.id, orgId, id);
  return { ok: true, removed: info.changes > 0 };
}

export function updateOrgMember({ orgId, actor, targetUserId, patch }) {
  const actorMem = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, actor.id);
  if (!actorMem) { const e = new Error('Forbidden.'); e.status = 403; throw e; }
  const perms = getOrgPermissions(actorMem.role);
  const isSelf = Number(targetUserId) === Number(actor.id);

  if (!isSelf && !perms.canManageUsers && !perms.canManageTeams) {
    const e = new Error('Only Owners, Administrators, or Team Managers can edit other members.');
    e.status = 403;
    throw e;
  }
  if (patch.role !== undefined && !perms.canManageRoles) {
    const e = new Error('Insufficient permissions to change member roles.');
    e.status = 403;
    throw e;
  }

  const target = db.prepare('SELECT * FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, Number(targetUserId));
  if (!target) { const e = new Error('Member not found in this organisation.'); e.status = 404; throw e; }

  let nextRole = target.role;
  if (patch.role !== undefined) {
    if (target.role === 'OWNER' && actorMem.role !== 'OWNER') {
      nextRole = 'OWNER';
    } else {
      const upper = String(patch.role || '').trim().toUpperCase();
      if (upper === 'ADMIN') nextRole = 'ADMINISTRATOR';
      else if (ORG_ROLES.includes(upper)) nextRole = upper;
      else nextRole = String(patch.role || 'MEMBER').trim().slice(0, 60) || 'MEMBER';
    }
  }

  const nextSkills = patch.skills && typeof patch.skills === 'object'
    ? JSON.stringify(patch.skills)
    : target.skills_json;
  const existingMeta = safeJson(target.meta_json, {});
  const nextMeta = patch.meta && typeof patch.meta === 'object'
    ? JSON.stringify({ ...existingMeta, ...patch.meta })
    : (target.meta_json || '{}');
  const nextWorkload = patch.workload !== undefined ? Math.max(0, Math.min(100, Number(patch.workload) || 0)) : target.workload;

  let nextDept = patch.departmentId !== undefined ? String(patch.departmentId || '') : target.department_id;
  const nextTeam = patch.teamId !== undefined ? String(patch.teamId || '') : target.team_id;
  if (patch.teamId && patch.departmentId === undefined) {
    const teamRow = db.prepare('SELECT department_id FROM org_teams WHERE id = ? AND org_id = ?').get(nextTeam, orgId);
    if (teamRow && teamRow.department_id) nextDept = teamRow.department_id;
  }

  db.prepare(`
    UPDATE org_memberships
    SET role = ?, department_id = ?, team_id = ?, job_title = ?, skills_json = ?, meta_json = ?, availability = ?, workload = ?, location = ?
    WHERE org_id = ? AND user_id = ?
  `).run(
    nextRole,
    nextDept,
    nextTeam,
    patch.jobTitle !== undefined ? String(patch.jobTitle || '').slice(0, 100) : target.job_title,
    nextSkills,
    nextMeta,
    patch.availability !== undefined ? String(patch.availability || 'Available').slice(0, 30) : target.availability,
    nextWorkload,
    patch.location !== undefined ? String(patch.location || '').slice(0, 100) : target.location,
    orgId,
    Number(targetUserId)
  );

  if (patch.name !== undefined && (isSelf || perms.canManageUsers)) {
    const cleanName = String(patch.name || '').trim().slice(0, 80);
    if (cleanName) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(cleanName, Number(targetUserId));
  }
  if (patch.email !== undefined && perms.canManageUsers) {
    const cleanEm = String(patch.email || '').trim().toLowerCase();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEm)) {
      const taken = db.prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?').get(cleanEm, Number(targetUserId));
      if (!taken) db.prepare('UPDATE users SET email = ? WHERE id = ?').run(cleanEm, Number(targetUserId));
    }
  }

  const org = db.prepare('SELECT owner_user_id FROM organizations WHERE id = ?').get(orgId);
  const uRow = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(targetUserId));
  if (org && uRow) {
    syncWorkspaceMemberFromOrg(org.owner_user_id, Number(targetUserId), uRow.email, nextRole, actor.id);
    syncUserToConvex(uRow, uRow.password_hash);
  }
  syncMemberRowToConvex(actor.id, orgId, Number(targetUserId));
  return { ok: true };
}

export function removeOrgMember({ orgId, actor, targetUserId }) {
  const actorMem = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, actor.id);
  if (!actorMem || !getOrgPermissions(actorMem.role).canManageUsers) {
    const e = new Error('Only Owners and Administrators can remove members.');
    e.status = 403;
    throw e;
  }
  const target = db.prepare('SELECT role FROM org_memberships WHERE org_id = ? AND user_id = ?').get(orgId, Number(targetUserId));
  if (!target) { const e = new Error('Member not found.'); e.status = 404; throw e; }
  if (target.role === 'OWNER') {
    const e = new Error('Cannot remove the Organisation Owner. Transfer ownership first.');
    e.status = 400;
    throw e;
  }
  db.prepare('DELETE FROM org_memberships WHERE org_id = ? AND user_id = ?').run(orgId, Number(targetUserId));
  const org = db.prepare('SELECT owner_user_id FROM organizations WHERE id = ?').get(orgId);
  if (org) {
    try {
      db.prepare('DELETE FROM workspace_members WHERE owner_user_id = ? AND member_user_id = ?').run(org.owner_user_id, Number(targetUserId));
    } catch {}
  }
  removeOrgMembershipFromConvex(actor.id, orgId, Number(targetUserId));
  return { ok: true };
}

/**
 * Two-way Convex hydration & backfill for People & Teams:
 * 1. Pulls the caller's organisations from Convex (`orgs:listUserOrgs`) so cold
 *    serverless instances or new devices restore their active organisation.
 * 2. Pulls full directory (`orgs:getOrgDirectory`: departments, teams, members,
 *    invitations) into local SQLite, provisioning missing member user accounts.
 * 3. Backfills any local SQLite departments, teams, memberships, or invitations
 *    that aren't yet in Convex so existing data is durably stored in Convex Cloud.
 */
export async function hydrateOrgDirectoryFromConvex(userId) {
  if (!userId || config.isTest || !config.convex.cloudUrl || !config.convex.syncSecret) {
    return { synced: false };
  }
  try {
    // 1. Hydrate user's organisations list from Convex
    const remoteOrgs = await getUserOrgsFromConvex(userId);
    for (const ro of remoteOrgs) {
      if (!ro || !ro.orgId) continue;
      const ownerId = Number(ro.ownerUserId) || Number(userId);
      const ownerExists = db.prepare('SELECT id FROM users WHERE id = ?').get(ownerId);
      const safeOwnerId = ownerExists ? ownerId : Number(userId);
      const baseSlug = slugify(ro.slug || ro.name || ro.orgId);
      const slugClash = db.prepare('SELECT id FROM organizations WHERE slug = ? AND id != ?').get(baseSlug, ro.orgId);
      const safeSlug = slugClash ? `${baseSlug}-${String(ro.orgId).slice(-4)}` : baseSlug;

      db.prepare(`
        INSERT INTO organizations (
          id, clerk_org_id, name, slug, logo_url, org_type, industry, country, timezone,
          team_size, website, description, modules_json, plan, seat_limit, billing_email,
          settings_json, owner_user_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = CASE WHEN excluded.updated_at >= organizations.updated_at THEN excluded.name ELSE organizations.name END,
          plan = CASE WHEN excluded.updated_at >= organizations.updated_at THEN excluded.plan ELSE organizations.plan END,
          seat_limit = CASE WHEN excluded.updated_at >= organizations.updated_at THEN excluded.seat_limit ELSE organizations.seat_limit END,
          settings_json = CASE WHEN excluded.updated_at >= organizations.updated_at THEN excluded.settings_json ELSE organizations.settings_json END,
          updated_at = MAX(organizations.updated_at, excluded.updated_at)
      `).run(
        ro.orgId,
        ro.clerkOrgId || '',
        ro.name || 'Workspace',
        safeSlug,
        ro.logoUrl || '',
        ro.orgType || 'Business',
        ro.industry || '',
        ro.country || '',
        ro.timezone || 'UTC',
        ro.teamSize || '1-10',
        ro.website || '',
        ro.description || '',
        ro.modulesJson || '[]',
        ro.plan || 'free',
        Number(ro.seatLimit) || 5,
        ro.billingEmail || '',
        ro.settingsJson || '{}',
        safeOwnerId,
        Number(ro.createdAt) || Date.now(),
        Number(ro.updatedAt) || Date.now()
      );

      if (ro.membership) {
        const m = ro.membership;
        db.prepare(`
          INSERT OR IGNORE INTO org_memberships (
            id, org_id, user_id, role, department_id, team_id, job_title, skills_json, availability, workload, location, joined_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          m.membershipId || `mem_${ro.orgId}_${userId}`,
          ro.orgId,
          Number(userId),
          normalizeOrgRole(m.role || 'MEMBER'),
          m.departmentId || '',
          m.teamId || '',
          m.jobTitle || '',
          m.skillsJson || '{}',
          m.availability || 'Available',
          Number.isFinite(Number(m.workload)) ? Number(m.workload) : 40,
          m.location || '',
          Number(m.joinedAt) || Date.now()
        );
      }
    }

    const ctx = getActiveOrgContext(userId);
    if (!ctx.activeOrg) return { synced: true };
    const orgId = ctx.activeOrg.id;

    // 2. Pull full directory for active org from Convex
    const remoteDir = await getOrgDirectoryFromConvex(userId, orgId);
    if (!remoteDir || !remoteDir.organization) {
      // Active org exists locally but not yet in Convex -> backfill whole directory up to Convex!
      backfillOrgToConvex(userId, orgId);
      return { synced: true };
    }

    const rDeptIds = new Set();
    for (const d of remoteDir.departments || []) {
      if (!d || !d.deptId) continue;
      rDeptIds.add(d.deptId);
      db.prepare(`
        INSERT INTO org_departments (id, org_id, name, description, head_user_id, goals_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description
      `).run(
        d.deptId,
        orgId,
        d.name || 'Department',
        d.description || '',
        d.headUserId && db.prepare('SELECT id FROM users WHERE id = ?').get(Number(d.headUserId)) ? Number(d.headUserId) : null,
        d.goalsJson || '[]',
        Number(d.createdAt) || Date.now()
      );
    }

    const rTeamIds = new Set();
    for (const t of remoteDir.teams || []) {
      if (!t || !t.teamId) continue;
      rTeamIds.add(t.teamId);
      const validDept = t.departmentId && db.prepare('SELECT id FROM org_departments WHERE id = ?').get(t.departmentId) ? t.departmentId : null;
      const validLead = t.leadUserId && db.prepare('SELECT id FROM users WHERE id = ?').get(Number(t.leadUserId)) ? Number(t.leadUserId) : null;
      db.prepare(`
        INSERT INTO org_teams (id, org_id, department_id, name, description, lead_user_id, needs_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          department_id = excluded.department_id,
          lead_user_id = excluded.lead_user_id,
          needs_json = CASE WHEN excluded.needs_json != '[]' THEN excluded.needs_json ELSE org_teams.needs_json END
      `).run(t.teamId, orgId, validDept, t.name || 'Team', t.description || '', validLead, t.needsJson || '[]', Number(t.createdAt) || Date.now());
    }

    const rMemberUserIds = new Set();
    for (const m of remoteDir.memberships || []) {
      if (!m || !m.userId) continue;
      let localUid = Number(m.userId);
      let userRow = Number.isFinite(localUid) ? db.prepare('SELECT * FROM users WHERE id = ?').get(localUid) : null;
      if (!userRow && m.memberEmail) {
        userRow = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(String(m.memberEmail).trim().toLowerCase());
      }
      if (!userRow && m.memberEmail) {
        const salt = crypto.randomBytes(16).toString('base64url');
        const derived = crypto.scryptSync(crypto.randomBytes(16).toString('hex'), salt, 64, { N: 16384, r: 8, p: 1 }).toString('base64url');
        const info = db.prepare(`
          INSERT INTO users (email, name, role, title, password_hash, onboarding_completed_at, created_at)
          VALUES (?, ?, 'member', ?, ?, ?, ?)
        `).run(
          String(m.memberEmail).trim().toLowerCase(),
          m.memberName || String(m.memberEmail).split('@')[0],
          m.jobTitle || '',
          `scrypt$16384$8$1$${salt}$${derived}`,
          Date.now(),
          Number(m.joinedAt) || Date.now()
        );
        userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
      }
      if (!userRow) continue;
      rMemberUserIds.add(userRow.id);

      db.prepare(`
        INSERT INTO org_memberships (
          id, org_id, user_id, role, department_id, team_id, job_title, skills_json, meta_json, availability, workload, location, joined_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(org_id, user_id) DO UPDATE SET
          meta_json = CASE WHEN org_memberships.meta_json = '{}' AND excluded.meta_json != '{}' THEN excluded.meta_json ELSE org_memberships.meta_json END
      `).run(
        m.membershipId || `mem_${orgId}_${userRow.id}`,
        orgId,
        userRow.id,
        m.role || 'MEMBER',
        m.departmentId || '',
        m.teamId || '',
        m.jobTitle || '',
        m.skillsJson || '{}',
        m.metaJson || '{}',
        m.availability || 'Available',
        Number.isFinite(Number(m.workload)) ? Number(m.workload) : 40,
        m.location || '',
        Number(m.joinedAt) || Date.now()
      );
    }

    const rInviteIds = new Set();
    for (const inv of remoteDir.invitations || []) {
      if (!inv || !inv.inviteId || !inv.token) continue;
      rInviteIds.add(inv.inviteId);
      db.prepare(`
        INSERT OR IGNORE INTO org_invitations (
          id, org_id, email, role, department_id, team_id, token, invite_type, invited_by, status, created_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        inv.inviteId,
        orgId,
        inv.email || '',
        normalizeOrgRole(inv.role || 'MEMBER'),
        inv.departmentId || '',
        inv.teamId || '',
        inv.token,
        inv.inviteType || 'email',
        inv.invitedBy && db.prepare('SELECT id FROM users WHERE id = ?').get(Number(inv.invitedBy)) ? Number(inv.invitedBy) : null,
        inv.status || 'pending',
        Number(inv.createdAt) || Date.now(),
        Number(inv.expiresAt) || (Date.now() + 14 * 86400000)
      );
    }

    // 3. Backfill any local rows that are not yet mirrored in Convex
    const localDepts = db.prepare('SELECT * FROM org_departments WHERE org_id = ?').all(orgId);
    for (const ld of localDepts) {
      if (!rDeptIds.has(ld.id)) syncOrgDepartmentToConvex(userId, orgId, ld);
    }
    const localTeams = db.prepare('SELECT * FROM org_teams WHERE org_id = ?').all(orgId);
    for (const lt of localTeams) {
      if (!rTeamIds.has(lt.id)) syncOrgTeamToConvex(userId, orgId, lt);
    }
    const localMems = db.prepare('SELECT user_id FROM org_memberships WHERE org_id = ?').all(orgId);
    for (const lm of localMems) {
      if (!rMemberUserIds.has(lm.user_id)) syncMemberRowToConvex(userId, orgId, lm.user_id);
    }
    const localInvs = db.prepare('SELECT * FROM org_invitations WHERE org_id = ?').all(orgId);
    for (const li of localInvs) {
      if (!rInviteIds.has(li.id)) syncOrgInvitationToConvex(userId, orgId, li);
    }

    return { synced: true };
  } catch (err) {
    console.warn('[orgs] convex directory hydration failed:', err && err.message);
    return { synced: false };
  }
}

function backfillOrgToConvex(actorUserId, orgId) {
  try {
    const orgRow = db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId);
    if (!orgRow) return;
    syncOrgToConvex(orgRow.owner_user_id || actorUserId, hydrateOrg(orgRow));
    for (const d of db.prepare('SELECT * FROM org_departments WHERE org_id = ?').all(orgId)) {
      syncOrgDepartmentToConvex(actorUserId, orgId, d);
    }
    for (const t of db.prepare('SELECT * FROM org_teams WHERE org_id = ?').all(orgId)) {
      syncOrgTeamToConvex(actorUserId, orgId, t);
    }
    for (const m of db.prepare('SELECT user_id FROM org_memberships WHERE org_id = ?').all(orgId)) {
      syncMemberRowToConvex(actorUserId, orgId, m.user_id);
    }
    for (const inv of db.prepare('SELECT * FROM org_invitations WHERE org_id = ?').all(orgId)) {
      syncOrgInvitationToConvex(actorUserId, orgId, inv);
    }
  } catch {}
}

export function addOrgMemoryItem({ orgId, sourceType = 'document', title, summary = '', link = '', authorId = null, tags = [] }) {
  if (!orgId || !title) return null;
  const id = `memk_${crypto.randomBytes(4).toString('hex')}`;
  db.prepare(`
    INSERT INTO org_memory_items (id, org_id, source_type, title, summary, link, author_id, tags_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, orgId, String(sourceType), String(title).slice(0, 160), String(summary || '').slice(0, 500), String(link || '').slice(0, 300), authorId || null, JSON.stringify(Array.isArray(tags) ? tags : []), Date.now());
  return id;
}

export function getOrgDirectoryAndAnalytics(orgId) {
  const orgRow = db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId);
  if (!orgRow) return null;

  // Unify legacy workspace_members (/dashboard/team/) into org_memberships so
  // every teammate invited anywhere in QuantalFlow appears in People & Teams.
  try {
    const legacyWsMembers = db.prepare(`
      SELECT wm.member_user_id, wm.permission, wm.created_at, u.title
      FROM workspace_members wm
      JOIN users u ON u.id = wm.member_user_id
      WHERE wm.owner_user_id = ? AND wm.status = 'active' AND wm.member_user_id IS NOT NULL
    `).all(orgRow.owner_user_id);
    for (const lm of legacyWsMembers) {
      const mappedRole = lm.permission === 'admin' ? 'ADMINISTRATOR' : lm.permission === 'editor' ? 'MEMBER' : 'VIEWER';
      db.prepare(`
        INSERT OR IGNORE INTO org_memberships (
          id, org_id, user_id, role, department_id, team_id, job_title, skills_json, availability, workload, location, joined_at
        ) VALUES (?, ?, ?, ?, '', '', ?, '{}', 'Available', 40, '', ?)
      `).run(`mem_${crypto.randomBytes(4).toString('hex')}`, orgId, lm.member_user_id, mappedRole, lm.title || '', lm.created_at || Date.now());
    }
  } catch {}

  const departments = db.prepare('SELECT * FROM org_departments WHERE org_id = ? ORDER BY name ASC').all(orgId).map((d) => ({
    id: d.id,
    name: d.name,
    description: d.description,
    headUserId: d.head_user_id,
    goals: safeJson(d.goals_json, []),
    createdAt: d.created_at
  }));

  const teams = db.prepare('SELECT * FROM org_teams WHERE org_id = ? ORDER BY name ASC').all(orgId).map((t) => ({
    id: t.id,
    departmentId: t.department_id || '',
    name: t.name,
    description: t.description,
    leadUserId: t.lead_user_id,
    needs: safeJson(t.needs_json, []),
    createdAt: t.created_at
  }));

  const rawMembers = db.prepare(`
    SELECT m.*, u.name, u.email, u.avatar_url, u.bio, u.title AS user_title
    FROM org_memberships m
    JOIN users u ON u.id = m.user_id
    WHERE m.org_id = ?
    ORDER BY m.joined_at ASC
  `).all(orgId);

  // Gather live cross-workspace activity (Project Planning tasks + Boards) per member
  const memberUserIds = rawMembers.map((m) => m.user_id);
  const allPlanRows = memberUserIds.length
    ? db.prepare(`SELECT board_id, plan_json FROM project_plans WHERE user_id IN (${memberUserIds.map(() => '?').join(',')})`).all(...memberUserIds)
    : [];
  const parsedPlans = allPlanRows.map((r) => ({ boardId: r.board_id, plan: safeJson(r.plan_json, null) })).filter((x) => x.plan);

  const members = rawMembers.map((m) => {
    const nameKey = String(m.name || '').trim().toLowerCase();
    const emailKey = String(m.email || '').trim().toLowerCase();
    const firstKey = nameKey.split(/\s+/)[0] || '';

    let activeTasks = 0;
    const sampleTasks = [];
    for (const p of parsedPlans) {
      const tasks = Array.isArray(p.plan.tasks) ? p.plan.tasks : [];
      for (const t of tasks) {
        if (!t || String(t.status || '').toLowerCase() === 'done') continue;
        const assignee = String(t.owner || t.assignee || '').trim().toLowerCase();
        if (!assignee) continue;
        if (assignee === nameKey || assignee === emailKey || (firstKey.length >= 3 && assignee === firstKey)) {
          activeTasks += 1;
          if (sampleTasks.length < 4) {
            sampleTasks.push({
              id: String(t.id || ''),
              title: String(t.title || t.name || 'Untitled Task'),
              status: String(t.status || 'todo'),
              projectName: String(p.plan.projectName || 'Project Plan')
            });
          }
        }
      }
    }

    let boardsOwned = 0;
    let boardsShared = 0;
    try {
      boardsOwned = Number(db.prepare('SELECT COUNT(*) AS cnt FROM boards WHERE user_id = ?').get(m.user_id)?.cnt) || 0;
      boardsShared = Number(db.prepare("SELECT COUNT(*) AS cnt FROM board_members WHERE member_user_id = ? AND status = 'active'").get(m.user_id)?.cnt) || 0;
    } catch {}

    const baseWorkload = Number(m.workload) || 0;
    const taskBoost = Math.min(45, activeTasks * 12);
    const effectiveWorkload = activeTasks > 0 ? Math.min(100, Math.max(baseWorkload, 25 + taskBoost)) : baseWorkload;

    return {
      userId: m.user_id,
      name: m.name,
      email: m.email,
      avatarUrl: m.avatar_url || '',
      bio: m.bio || '',
      role: ORG_ROLES.includes(String(m.role || '').toUpperCase()) ? normalizeOrgRole(m.role) : String(m.role || 'MEMBER'),
      departmentId: m.department_id || '',
      teamId: m.team_id || '',
      jobTitle: m.job_title || m.user_title || '',
      skills: safeJson(m.skills_json, { technical: [], business: [], research: [], tools: [], certifications: [], interests: [] }),
      meta: safeJson(m.meta_json, {}),
      availability: m.availability || 'Available',
      workload: effectiveWorkload,
      manualWorkload: baseWorkload,
      location: m.location || '',
      joinedAt: m.joined_at,
      workSummary: {
        activeTasks,
        boardsCount: boardsOwned + boardsShared,
        sampleTasks
      }
    };
  });

  const invitations = db.prepare('SELECT * FROM org_invitations WHERE org_id = ? ORDER BY created_at DESC LIMIT 100').all(orgId);

  const memory = db.prepare(`
    SELECT k.*, u.name AS author_name
    FROM org_memory_items k
    LEFT JOIN users u ON u.id = k.author_id
    WHERE k.org_id = ?
    ORDER BY k.created_at DESC
    LIMIT 50
  `).all(orgId).map((k) => ({
    id: k.id,
    sourceType: k.source_type,
    title: k.title,
    summary: k.summary,
    link: k.link,
    authorName: k.author_name || 'System',
    tags: safeJson(k.tags_json, []),
    createdAt: k.created_at
  }));

  let totalProjects = 0;
  let totalAuditEvents = 0;
  try {
    const boardCnt = db.prepare('SELECT COUNT(*) AS cnt FROM boards WHERE org_id = ? OR user_id = ?').get(orgId, orgRow.owner_user_id);
    totalProjects = Number(boardCnt && boardCnt.cnt) || 0;
  } catch {}
  try {
    try { db.exec("ALTER TABLE activity_logs ADD COLUMN org_id TEXT DEFAULT ''"); } catch {}
    const actCnt = db.prepare('SELECT COUNT(*) AS cnt FROM activity_logs WHERE org_id = ?').get(orgId);
    totalAuditEvents = Number(actCnt && actCnt.cnt) || 0;
  } catch {}
  const avgWorkload = members.length
    ? Math.round(members.reduce((sum, m) => sum + (m.workload || 0), 0) / members.length)
    : 0;

  return {
    organization: hydrateOrg(orgRow),
    departments,
    teams,
    members,
    invitations,
    memory,
    analytics: {
      totalUsers: members.length,
      totalDepartments: departments.length,
      totalTeams: teams.length,
      totalProjects,
      totalMemoryAssets: memory.length,
      totalAuditEvents,
      avgWorkload,
      availableUsers: members.filter((m) => m.availability === 'Available').length
    }
  };
}

export function searchOrgExperts(orgId, query = '') {
  const dir = getOrgDirectoryAndAnalytics(orgId);
  if (!dir) return [];
  const q = String(query || '').trim().toLowerCase();
  const deptMap = Object.fromEntries(dir.departments.map((d) => [d.id, d.name]));
  const teamMap = Object.fromEntries(dir.teams.map((t) => [t.id, t.name]));

  return dir.members
    .map((m) => {
      const sk = m.skills || {};
      const allSkills = []
        .concat(sk.technical || [], sk.business || [], sk.research || [], sk.tools || [], sk.certifications || [], sk.interests || [])
        .map(String);
      const haystack = [m.name, m.jobTitle, m.bio, deptMap[m.departmentId] || '', teamMap[m.teamId] || '', allSkills.join(' ')].join(' ').toLowerCase();
      if (q && !q.split(/\s+/).every((tok) => haystack.includes(tok))) return null;
      return {
        ...m,
        departmentName: deptMap[m.departmentId] || 'Unassigned',
        teamName: teamMap[m.teamId] || 'Unassigned',
        allSkills
      };
    })
    .filter(Boolean);
}
