import crypto from 'node:crypto';
import {
  buildPptxBuffer,
  buildDocxBuffer,
  buildHtmlDocument,
  buildMarkdownDocument,
  normalizeDocumentPayload,
  buildSeededFileBuffer,
  renderOfficePreviewHtml
} from './doc-exporter.js';
import {
  callAiRouter,
  hasAnyAiProvider,
  getAiRouterStatus
} from './ai-router.js';
import {
  hashPassword,
  verifyPassword,
  findUserByEmail,
  createUser,
  createSession,
  createSessionAsync,
  getSessionUser,
  getSessionUserWithConvexFallback,
  extractSessionToken,
  verifySignedSessionToken,
  upsertLocalUserFromConvex,
  deleteSession,
  deleteSessionAsync,
  regenerateSession,
  regenerateSessionAsync,
  publicUser,
  findOrCreateClerkUser,
  markUserOnboardingComplete
} from './auth.js';
import {
  listBoards,
  recordBoardAccess,
  getBoardById,
  findBoardBySlug,
  upsertBoard,
  removeBoard,
  listBoardVersions,
  createBoardVersion,
  getBoardVersion,
  hydrateUserBoardsFromConvex,
  hydrateBoardFromConvex,
  hydrateUserFilesAndFoldersFromConvex,
  hydrateUserFileOrderFromConvex,
  hydrateUserPreferencesFromConvex,
  scopeBoardId,
  updateUser,
  updateUserAvatar,
  updateUserPassword,
  getProjectPlan,
  getProjectPlanMeta,
  saveProjectPlan,
  removeProjectPlan,
  listUsers,
  getSystemStats,
  listUserFolders,
  saveUserFolder,
  deleteUserFolder,
  listUserFiles,
  createUserFile,
  getUserFile,
  moveUserFile,
  deleteUserFile,
  getUserFileOrder,
  saveUserFileOrder,
  getUserPreferences,
  saveUserPreferences,
  getUserQuotation,
  saveUserQuotation,
  getUserInvoice,
  saveUserInvoice,
  getUserReceipt,
  saveUserReceipt,
  getUserNotepad,
  saveUserNotepad,
  listUserTodos,
  createUserTodo,
  updateUserTodo,
  toggleUserTodo,
  deleteUserTodo,
  clearCompletedUserTodos,
  reorderUserTodos,
  saveUserTodoSettings,
  getUserKnowledgeHub,
  saveUserKnowledgeHub,
  getKnowledgeEcosystemSnapshot,
  hydrateEcosystemFromConvex,
  getDocumentSourceContext,
  getUserOsWorkspace,
  saveUserOsWorkspace,
  getEffectiveWorkspaceRole,
  capabilitiesForRole,
  acceptPendingInvitationsForUser,
  listWorkspaceMembers,
  inviteWorkspaceMembers,
  updateWorkspaceMemberRole,
  removeWorkspaceMember,
  listBoardMembers,
  inviteBoardMembers,
  updateBoardMemberRole,
  removeBoardMember,
  resolveBoardAccess,
  boardExistsInDb,
  recordBoardPresence,
  db
} from './db.js';
import {
  checkConvexConnection,
  syncUserToConvex,
  getConvexUserByEmail,
  generateConvexUploadUrl,
  getConvexFileUrl,
  saveConvexAvatar,
  uploadBufferToConvex,
  fetchProjectPlanFromConvex,
  fetchProjectPlanMetaFromConvex,
  getLeafFromConvex,
  syncLeafToConvex,
  patchLeafPageInConvex,
  getKnowledgeHubFromConvex,
  syncKnowledgeHubToConvex,
  getOsWorkspaceFromConvex,
  syncOsWorkspaceToConvex,
  getCrmFromConvex,
  syncCrmToConvex,
  syncBoardToConvex,
  createLeadInConvex
} from './convex.js';
import {
  cacheGet,
  cacheSet,
  cacheDel,
  checkRedisConnection
} from './redis.js';
import {
  recordActivity,
  queryActivityLogs,
  getActivityLogById,
  exportActivityLogsCsv,
  isActivityAdmin
} from './activity-log.js';
import {
  getBackupOverview,
  getBackupConfig,
  updateBackupConfig,
  runBackupNow,
  triggerAutomaticBackup,
  retryBackupJob,
  enforceRetentionPolicy,
  listBackupHistory,
  listRestoreHistory,
  listAvailableSnapshots,
  listBackupAuditLogs,
  verifySnapshotIntegrity,
  loadVerifiedSnapshotArchive,
  recordBackupAuditLog
} from './backup-engine.js';
import {
  prepareRestorePlan,
  executeRestore
} from './backup-restore.js';
import {
  ORG_ROLES,
  ORG_TYPES,
  ORG_MODULES,
  BILLING_PLANS,
  getActiveOrgContext,
  switchActiveOrganization,
  createOrganization,
  updateOrganization,
  updatePeopleWorkspaceState,
  deleteOrganization,
  createDepartment,
  updateDepartment,
  deleteDepartment,
  createTeam,
  updateTeam,
  deleteTeam,
  createOrgInvitation,
  renewOrgInvitation,
  revokeOrgInvitation,
  acceptPendingOrgInvitationsForUser,
  addOrgMemberDirect,
  updateOrgMember,
  removeOrgMember,
  addOrgMemoryItem,
  getOrgDirectoryAndAnalytics,
  hydrateOrgDirectoryFromConvex,
  searchOrgExperts
} from './orgs.js';
import {
  resolveMemoryScopeOrgId,
  createMemoryRecord,
  listMemoryRecords,
  getMemoryRecordById,
  updateMemoryRecord,
  deleteMemoryRecord,
  getMemorySettings,
  updateMemorySettings,
  synthesizeMemoryFromActivity,
  askMemoryAssistant
} from './memory-engine.js';
import {
  indexBoardInRedis,
  removeBoardFromRedis,
  searchBoardsInRedis,
  indexCrmContactsInRedis,
  searchCrmContactsInRedis,
  indexLeafPagesInRedis,
  searchLeafPagesInRedis
} from './redis-om.js';
import {
  readJson,
  readBuffer,
  sendJson,
  parseCookies,
  buildSessionCookie,
  buildClearCookie,
  getClientIp
} from './http.js';
import { config } from './config.js';
import { verifyClerkSessionToken, fetchClerkIdentity } from './clerk.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MIN_PASSWORD = 6;
const MAX_PASSWORD = 200;
const MAX_NAME = 80;

/**
 * The only AI failure text a client ever sees. Provider names, upstream
 * bodies and missing-config hints stay in the server log so a misconfigured
 * deployment cannot leak internals into the canvas or the planning copilot.
 */
const AI_UNAVAILABLE_MESSAGE =
  'Unable to use ai at this time, try later. If the persist, contact the support team';

/**
 * Board canvases and project plans are documents, not form posts. The default
 * 16KB JSON cap in http.js is right for auth/profile payloads but far too small
 * for a canvas or a WBS with a hundred tasks, so document endpoints get their
 * own ceiling (the same one db.js enforces before writing).
 */
const DOCUMENT_MAX_BYTES = 4 * 1024 * 1024;

/** Validate and normalize registration input. */
function validateRegistration(body) {
  const errors = {};

  const email = String(body.email || '').trim().toLowerCase();
  const name = String(body.name || '').trim();
  const password = String(body.password || '');

  if (!email) errors.email = 'Email is required.';
  else if (email.length > 254 || !EMAIL_RE.test(email)) errors.email = 'Enter a valid email address.';

  if (!name) errors.name = 'Name is required.';
  else if (name.length > MAX_NAME) errors.name = `Name must be ${MAX_NAME} characters or fewer.`;

  if (!password) errors.password = 'Password is required.';
  else if (password.length < MIN_PASSWORD) errors.password = `Password must be at least ${MIN_PASSWORD} characters.`;
  else if (password.length > MAX_PASSWORD) errors.password = `Password must be ${MAX_PASSWORD} characters or fewer.`;

  return { errors, email, name, password, valid: Object.keys(errors).length === 0 };
}

export function createApi(limiter) {
  const loginLimiter = limiter;

  // Only clear the session cookie when the token is provably invalid or
  // expired — never wipe a valid signed cookie due to a transient Convex/DB blip.
  const auth = async (req, res) => {
    const token = extractSessionToken(req);
    const user = await getSessionUserWithConvexFallback(token);
    if (!user && token && res && !verifySignedSessionToken(token)) {
      res.setHeader('Set-Cookie', buildClearCookie());
    }
    return user;
  };

  const guard = (res, limiterKey) => {
    const result = loginLimiter.check(limiterKey);
    if (!result.allowed) {
      sendJson(res, 429, {
        error: 'Too many attempts. Please try again later.',
        retryAfterMs: result.retryAfterMs
      }, { 'Retry-After': Math.ceil(result.retryAfterMs / 1000) });
      return false;
    }
    return true;
  };

  return {
    /** POST /api/auth/register */
    async register(req, res) {
      const ip = getClientIp(req);
      if (!guard(res, `register:${ip}`)) return;

      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }

      const { errors, email, name, password, valid } = validateRegistration(body);
      if (!valid) return sendJson(res, 400, { error: 'Please check the highlighted fields.', fields: errors });

      if (findUserByEmail(email)) {
        return sendJson(res, 409, { error: 'An account with that email already exists.' });
      }
      if (!config.isTest) {
        try {
          const remoteExisting = await getConvexUserByEmail(email);
          if (remoteExisting) {
            upsertLocalUserFromConvex(remoteExisting);
            return sendJson(res, 409, { error: 'An account with that email already exists.' });
          }
        } catch {}
      }

      const passwordHash = await hashPassword(password);
      let user;
      try {
        user = createUser({ email, name, passwordHash });
        if (user?._convexSyncPromise) await user._convexSyncPromise;
      } catch (err) {
        // Unique index is the real guard against a race between check and insert.
        if (String(err.message).includes('UNIQUE')) {
          return sendJson(res, 409, { error: 'An account with that email already exists.' });
        }
        throw err;
      }

      // Automatically accept any pending workspace/board invitations for this email.
      acceptPendingInvitationsForUser(user);
      acceptPendingOrgInvitationsForUser(user);

      const token = await createSessionAsync(user.id, user);
      loginLimiter.reset(`login:${ip}`);

      const wsRole = getEffectiveWorkspaceRole(user);
      const orgCtx = getActiveOrgContext(user.id);
      const needsOnboarding = Number(user.onboarding_completed_at) > 0
        ? false
        : (orgCtx.needsOnboarding ? true : (markUserOnboardingComplete(user.id).catch(() => {}), false));
      const userPayload = { ...publicUser(user), workspaceRole: wsRole, workspaceRoleLabel: capabilitiesForRole(wsRole).label, needsOnboarding };
      return sendJson(res, 201, { user: userPayload, token, authProvider: 'convex', needsOnboarding }, {
        'Set-Cookie': buildSessionCookie(token)
      });
    },

    /** POST /api/auth/login */
    async login(req, res) {
      const ip = getClientIp(req);
      if (!guard(res, `login:${ip}`)) return;

      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }

      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      if (!email || !password) {
        return sendJson(res, 400, { error: 'Email and password are required.' });
      }

      let user = findUserByEmail(email);

      // Reconcile with Convex Auth (authoritative across instances) so stale local
      // hashes never override a user's real Convex password and cold-start instances
      // hydrate missing accounts seamlessly.
      if (!config.isTest) {
        try {
          const remote = await getConvexUserByEmail(email);
          if (remote && remote.passwordHash) {
            if (!user) {
              upsertLocalUserFromConvex(remote);
              user = findUserByEmail(email);
            } else if (remote.passwordHash !== user.password_hash) {
              updateUserPassword(user.id, remote.passwordHash);
              user.password_hash = remote.passwordHash;
            }
          }
        } catch {}
      }

      // Always run a hash comparison so a missing account and a wrong password
      // take a similar amount of time (avoids user enumeration by timing).
      let stored = user ? user.password_hash : 'scrypt$16384$8$1$AAAA$AAAA';
      let ok = await verifyPassword(password, stored);

      if (!user || !ok) {
        recordActivity({
          req,
          actor: user || 'System',
          actionType: 'Error',
          description: `Failed sign-in attempt for ${email || 'unknown email'}`,
          target: { name: 'Authentication', link: '/login/', id: email || 'login' },
          extra: { email: email || '', reason: 'invalid_credentials' }
        });
        return sendJson(res, 401, { error: 'Incorrect email or password.' });
      }

      if (!config.isTest) {
        try {
          if (!user.convex_user_id) {
            const remote = await getConvexUserByEmail(email);
            if (remote && remote.externalId) {
              db.prepare('UPDATE users SET convex_user_id = ? WHERE id = ?').run(String(remote.externalId), user.id);
              user.convex_user_id = String(remote.externalId);
            }
          }
        } catch {}
        await syncUserToConvex(user, user.password_hash);
      }

      acceptPendingInvitationsForUser(user);

      // Session fixation protection: rotate the ID on every successful login.
      // A pre-login session (e.g. one minted by the register route, or an
      // anonymous visitor's) is destroyed and a fresh token is minted, so a
      // stolen pre-auth cookie can never be exchanged for an authenticated one.
      const preLoginToken = extractSessionToken(req);
      const token = await regenerateSessionAsync(preLoginToken, user.id) || await createSessionAsync(user.id, user);
      loginLimiter.reset(`login:${ip}`);

      const wsRole = getEffectiveWorkspaceRole(user);
      acceptPendingOrgInvitationsForUser(user);
      let orgCtx = getActiveOrgContext(user.id);
      if (!orgCtx.organizations.length && !config.isTest) {
        await hydrateOrgDirectoryFromConvex(user.id);
        orgCtx = getActiveOrgContext(user.id);
      }
      const needsOnboarding = Number(user.onboarding_completed_at) > 0
        ? false
        : (orgCtx.needsOnboarding ? true : (markUserOnboardingComplete(user.id).catch(() => {}), false));
      recordActivity({
        req,
        actor: user,
        actionType: 'Auth',
        description: `Signed in to QuantalFlow (${wsRole})`,
        target: { name: 'Workspace Session', link: '/dashboard/', id: String(user.id) },
        extra: { role: wsRole }
      });
      const userPayload = { ...publicUser(user), workspaceRole: wsRole, workspaceRoleLabel: capabilitiesForRole(wsRole).label, needsOnboarding };
      return sendJson(res, 200, { user: userPayload, token, authProvider: 'convex', needsOnboarding }, {
        'Set-Cookie': buildSessionCookie(token)
      });
    },

    /** POST /api/auth/logout */
    async logout(req, res) {
      const user = await auth(req, res);
      const token = extractSessionToken(req);
      await deleteSessionAsync(token);
      if (user) {
        recordActivity({
          req,
          actor: user,
          actionType: 'Auth',
          description: 'Signed out of QuantalFlow',
          target: { name: 'Workspace Session', link: '/login/', id: String(user.id) }
        });
      }
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': buildClearCookie() });
    },

    /** GET /api/auth/me */
    async me(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      acceptPendingInvitationsForUser(user);
      acceptPendingOrgInvitationsForUser(user);
      const wsRole = getEffectiveWorkspaceRole(user);
      const caps = capabilitiesForRole(wsRole);
      let orgCtx = getActiveOrgContext(user.id);
      if (!orgCtx.organizations.length && !config.isTest) {
        await hydrateOrgDirectoryFromConvex(user.id);
        orgCtx = getActiveOrgContext(user.id);
      }
      const needsOnboarding = Number(user.onboarding_completed_at) > 0
        ? false
        : (orgCtx.needsOnboarding ? true : (markUserOnboardingComplete(user.id).catch(() => {}), false));
      return sendJson(res, 200, {
        user: {
          ...publicUser(user),
          workspaceRole: wsRole,
          workspaceRoleLabel: caps.label,
          capabilities: caps,
          activeOrg: orgCtx.activeOrg,
          organizations: orgCtx.organizations,
          orgRole: orgCtx.permissions ? orgCtx.permissions.role : null,
          orgPermissions: orgCtx.permissions,
          needsOnboarding
        },
        authProvider: 'convex'
      });
    },

    /** POST /api/auth/onboarding-complete — Mark first-time onboarding completed or skipped */
    async completeOnboarding(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const updated = await markUserOnboardingComplete(user.id);
      return sendJson(res, 200, {
        ok: true,
        needsOnboarding: false,
        onboardingCompletedAt: updated ? Number(updated.onboarding_completed_at) : Date.now()
      });
    },

    /** PATCH /api/auth/me - Update profile fields (name, title/jobTitle, company, bio) */
    async updateMe(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });

      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }

      const name = body.name !== undefined ? String(body.name).trim() : undefined;
      const title = body.title !== undefined ? String(body.title).trim() : (body.jobTitle !== undefined ? String(body.jobTitle).trim() : undefined);
      const company = body.company !== undefined ? String(body.company).trim() : undefined;
      const bio = body.bio !== undefined ? String(body.bio).trim() : undefined;

      if (name !== undefined) {
        if (!name) return sendJson(res, 400, { error: 'Name cannot be empty.' });
        if (name.length > 80) return sendJson(res, 400, { error: 'Name must be 80 characters or fewer.' });
      }
      if (title !== undefined && title.length > 100) {
        return sendJson(res, 400, { error: 'Job title must be 100 characters or fewer.' });
      }
      if (company !== undefined && company.length > 100) {
        return sendJson(res, 400, { error: 'Company must be 100 characters or fewer.' });
      }
      if (bio !== undefined && bio.length > 500) {
        return sendJson(res, 400, { error: 'Bio must be 500 characters or fewer.' });
      }

      const updated = updateUser(user.id, { name, title, company, bio });
      if (!updated) return sendJson(res, 404, { error: 'User not found.' });

      try {
        await syncUserToConvex(updated);
      } catch {}

      return sendJson(res, 200, {
        ok: true,
        user: publicUser(updated),
        message: 'Profile updated successfully.'
      });
    },

    /** POST /api/profile/avatar-upload-url - Generate direct Convex storage upload URL */
    async avatarUploadUrl(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const uploadUrl = await generateConvexUploadUrl(user.id);
        if (!uploadUrl) return sendJson(res, 502, { error: 'Failed to generate Convex upload URL.' });
        return sendJson(res, 200, { ok: true, uploadUrl });
      } catch (err) {
        return sendJson(res, 500, { error: err.message });
      }
    },

    /** POST /api/profile/avatar - Upload profile image to Convex storage (<= 5MB) */
    async uploadAvatar(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });

      const rawContentType = (req.headers['content-type'] || '').toLowerCase();

      // Case 1: Client uploaded directly to Convex and posted the storageId
      if (rawContentType.includes('application/json')) {
        let body;
        try {
          body = await readJson(req);
        } catch (err) {
          return sendJson(res, err.status || 400, { error: err.message });
        }
        const storageId = String(body.storageId || '').trim();
        if (!storageId) return sendJson(res, 400, { error: 'Missing storageId parameter.' });

        let avatarUrl = '';
        try {
          avatarUrl = await getConvexFileUrl(storageId);
          await saveConvexAvatar(user.email, storageId, user.id);
        } catch {}

        const updated = updateUserAvatar(user.id, avatarUrl || '', storageId);
        return sendJson(res, 200, {
          ok: true,
          avatarUrl: updated.avatar_url,
          storageId,
          user: publicUser(updated),
          message: 'Profile image updated successfully.'
        });
      }

      // Case 2: Direct binary image upload to server -> streams to Convex Cloud Storage
      const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml'];
      const mimeType = rawContentType.split(';')[0].trim();
      if (!ALLOWED_IMAGE_TYPES.includes(mimeType)) {
        return sendJson(res, 400, {
          error: 'Invalid file format. Please upload a PNG, JPG, WebP, GIF, or SVG image.'
        });
      }

      let buffer;
      try {
        buffer = await readBuffer(req, 5 * 1024 * 1024);
      } catch (err) {
        return sendJson(res, err.status || 400, {
          error: err.message || 'File size exceeds 5MB limit. Please upload an image 5MB or below.'
        });
      }

      if (!buffer || buffer.length === 0) {
        return sendJson(res, 400, { error: 'No image data provided.' });
      }

      if (buffer.length > 5 * 1024 * 1024) {
        return sendJson(res, 413, {
          error: 'File size exceeds the 5MB limit. Please upload an image 5MB or below.'
        });
      }

      try {
        const { storageId, url } = await uploadBufferToConvex(buffer, mimeType, user.id);
        try {
          await saveConvexAvatar(user.email, storageId, user.id);
        } catch {}

        const updated = updateUserAvatar(user.id, url || '', storageId);
        return sendJson(res, 200, {
          ok: true,
          avatarUrl: updated.avatar_url,
          storageId,
          user: publicUser(updated),
          message: 'Profile image uploaded and saved.'
        });
      } catch (err) {
        return sendJson(res, 502, {
          error: 'Failed to upload photo: ' + (err.message || 'Unknown error')
        });
      }
    },

    /** DELETE /api/profile/avatar - Remove profile photo */
    async removeAvatar(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });

      const updated = updateUserAvatar(user.id, '', '');
      try {
        await syncUserToConvex(updated);
      } catch {}

      return sendJson(res, 200, {
        ok: true,
        user: publicUser(updated),
        message: 'Profile photo removed.'
      });
    },

    /** POST /api/auth/change-password */
    async changePassword(req, res) {
      const sessionUser = await auth(req, res);
      if (!sessionUser) return sendJson(res, 401, { error: 'Not authenticated.' });

      const ip = getClientIp(req);
      if (!guard(res, `change-pass:${sessionUser.id}:${ip}`)) return;

      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }

      const currentPassword = String(body.currentPassword || body.current_password || '');
      const newPassword = String(body.newPassword || body.new_password || '');

      if (!currentPassword) {
        return sendJson(res, 400, { error: 'Current password is required.' });
      }
      if (!newPassword) {
        return sendJson(res, 400, { error: 'New password is required.' });
      }
      if (newPassword.length < MIN_PASSWORD) {
        return sendJson(res, 400, { error: `New password must be at least ${MIN_PASSWORD} characters.` });
      }
      if (newPassword.length > MAX_PASSWORD) {
        return sendJson(res, 400, { error: `New password must be ${MAX_PASSWORD} characters or fewer.` });
      }

      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(sessionUser.id);
      if (!user) return sendJson(res, 404, { error: 'User not found.' });

      const match = await verifyPassword(currentPassword, user.password_hash);
      if (!match) {
        return sendJson(res, 400, { error: 'Current password is incorrect.' });
      }

      const newHash = await hashPassword(newPassword);
      updateUserPassword(user.id, newHash);

      try {
        await syncUserToConvex(user, newHash);
      } catch {}

      // Privilege-escalation hardening: a password change is a credential
      // transition, so rotate the session ID and force the new token on the
      // client. Any session the user held before the change is invalidated.
      const oldToken = extractSessionToken(req);
      const newToken = await regenerateSessionAsync(oldToken, user.id) || await createSessionAsync(user.id, user);

      return sendJson(res, 200, {
        ok: true,
        message: 'Password changed successfully.'
      }, {
        'Set-Cookie': buildSessionCookie(newToken)
      });
    },

    /** GET /api/auth/config */
    authConfig(req, res) {
      return sendJson(res, 200, {
        authProvider: 'convex',
        clerkAppId: config.clerk.appId,
        clerkPublishableKey: config.clerk.publishableKey || null,
        convexCloudUrl: config.convex.cloudUrl,
        convexSiteUrl: config.convex.siteUrl
      });
    },

    /** POST /api/auth/clerk-sync */
    async clerkSync(req, res) {
      const ip = getClientIp(req);
      if (!guard(res, `clerk-sync:${ip}`)) return;

      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }

      // Identity comes from the verified token + Clerk's own records. Any email or
      // name in the request body is ignored in production: trusting it let anyone sign in as anyone.
      let identity;
      if (config.isTest && !body.token && body.email) {
        identity = { email: body.email, name: body.name || body.email.split('@')[0] };
      } else {
        const clerkToken = String(body.token || '').trim();
        if (!clerkToken) {
          return sendJson(res, 400, { error: 'A Clerk session token is required.' });
        }
        try {
          const claims = await verifyClerkSessionToken(clerkToken);
          identity = await fetchClerkIdentity(claims.sub);
        } catch (err) {
          return sendJson(res, 401, { error: 'Clerk session could not be verified.' });
        }
      }

      const email = identity.email;
      const name = (identity.name || email.split('@')[0] || 'Clerk User').trim().slice(0, MAX_NAME);

      if (!email || !EMAIL_RE.test(email)) {
        return sendJson(res, 400, { error: 'Valid email is required for Clerk session sync.' });
      }

      const user = await findOrCreateClerkUser({ email, name });
      if (identity && identity.clerkUserId) {
        try { db.prepare('UPDATE users SET clerk_user_id = ? WHERE id = ?').run(identity.clerkUserId, user.id); } catch {}
      }
      acceptPendingOrgInvitationsForUser(user);
      let orgCtx = getActiveOrgContext(user.id);
      if (!orgCtx.organizations.length && !config.isTest) {
        await hydrateOrgDirectoryFromConvex(user.id);
        orgCtx = getActiveOrgContext(user.id);
      }
      const needsOnboarding = Number(user.onboarding_completed_at) > 0
        ? false
        : (orgCtx.needsOnboarding ? true : (markUserOnboardingComplete(user.id).catch(() => {}), false));
      const token = await createSessionAsync(user.id, user);
      loginLimiter.reset(`login:${ip}`);
      recordActivity({
        req,
        actor: user,
        actionType: 'Auth',
        description: 'Signed in via Clerk / Google SSO',
        target: { name: 'Clerk Auth', link: '/dashboard/', id: String(user.id) }
      });

      return sendJson(res, 200, {
        user: { ...publicUser(user), activeOrg: orgCtx.activeOrg, needsOnboarding },
        token,
        provider: 'clerk',
        needsOnboarding
      }, {
        'Set-Cookie': buildSessionCookie(token)
      });
    },

    /** GET /api/convex/status */
    async convexStatus(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const status = await checkConvexConnection();
      await hydrateUserBoardsFromConvex(user.id);
      const isAdmin = String(user.role || '').toLowerCase() === 'admin';
      return sendJson(res, 200, {
        connected: Boolean(status.connected),
        latencyMs: status.latencyMs ?? null,
        ...(isAdmin ? status : {}),
        authProvider: 'convex',
        localBoardCount: listBoards({ userId: user.id }).length
      });
    },

    /** GET /api/redis/status — Redis Cloud health check (authenticated) */
    async redisStatusApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const status = await checkRedisConnection();
      return sendJson(res, 200, { ok: status.connected, connected: status.connected, latencyMs: status.latencyMs ?? null });
    },

    /** GET /api/redis/search?scope=boards|crm|leaf&q=... — RediSearch full-text query */
    async redisSearchApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const scope = (url.searchParams.get('scope') || 'boards').toLowerCase();
      const q = (url.searchParams.get('q') || '').trim();
      const status = (url.searchParams.get('status') || '').trim();
      const tag = (url.searchParams.get('tag') || '').trim();
      const spaceId = (url.searchParams.get('space') || '').trim();
      const starredOnly = url.searchParams.get('starred') === '1';

      let results = null;
      if (scope === 'crm') results = await searchCrmContactsInRedis(user.id, q, status, tag);
      else if (scope === 'leaf') results = await searchLeafPagesInRedis(user.id, q, spaceId);
      else results = await searchBoardsInRedis(user.id, q, starredOnly);

      return sendJson(res, 200, {
        ok: true,
        scope,
        source: results !== null ? 'redis' : 'unavailable',
        results: results || []
      });
    },

    /** GET /api/boards */
    async listBoardsApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const query = (url.searchParams.get('q') || '').trim();
      const starredOnly = url.searchParams.get('starred') === '1';
      const slug = (url.searchParams.get('slug') || '').trim();
      const orgCtx = getActiveOrgContext(user.id);
      const workspaceId = (url.searchParams.get('workspaceId') || '').trim() ||
        (orgCtx && orgCtx.activeOrg && orgCtx.activeOrg.id) ||
        'default';

      // Always hydrate from Convex first so boards created/edited on another device appear immediately
      const cacheKey = `boards:${user.id}:${workspaceId}:${starredOnly ? 'starred' : 'all'}`;
      await hydrateUserBoardsFromConvex(user.id, workspaceId);

      // Pretty URLs carry the board title, not its id: /app/data-quantals-plan
      if (slug) {
        const board = findBoardBySlug(slug, user.id);
        if (!board) return sendJson(res, 404, { error: 'Board not found.' });
        return sendJson(res, 200, { board, boards: [board], workspaceId });
      }

      const allBoards = listBoards({ query, starredOnly, userId: user.id, workspaceId });
      const rawLimit = Number(url.searchParams.get('limit') || 0);
      const rawOffset = Math.max(0, Number(url.searchParams.get('offset') || 0) || 0);
      const limit = rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 0;
      const boards = limit > 0 ? allBoards.slice(rawOffset, rawOffset + limit) : allBoards;
      const total = allBoards.length;
      const hasMore = limit > 0 ? rawOffset + boards.length < total : false;
      const nextOffset = hasMore ? rawOffset + boards.length : null;
      if (!query) {
        cacheSet(cacheKey, { boards: allBoards }, 120).catch(() => {});
        allBoards.slice(0, 50).forEach((b) => { indexBoardInRedis(user.id, b).catch(() => {}); });
      }
      return sendJson(res, 200, { boards, total, hasMore, nextOffset, workspaceId });
    },

    /** POST /api/boards/:id/access — record per-user MRU board open timestamp & last active module/page */
    async recordBoardAccessApi(req, res, boardId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body = {};
      try {
        body = await readJson(req);
      } catch {
        body = {};
      }
      let board = getBoardById(boardId, user.id) || findBoardBySlug(boardId, user.id);
      if (!board) {
        const hydrated = await hydrateBoardFromConvex(boardId, user.id);
        if (hydrated) board = hydrated;
      }
      if (!board) return sendJson(res, 404, { error: 'Board not found.' });
      const orgCtx = getActiveOrgContext(user.id);
      const workspaceId = String((body && body.workspaceId) || '').trim() ||
        (orgCtx && orgCtx.activeOrg && orgCtx.activeOrg.id) ||
        'default';
      const activeModule = body && body.activeModule
        ? String(body.activeModule).trim().toLowerCase()
        : '';
      const activity = recordBoardAccess({
        userId: user.id,
        workspaceId,
        boardId: board.id,
        activeModule: activeModule || undefined
      });

      // Also sync activeModule into the board's state when the user has edit permission
      if (activeModule && (!board.capabilities || board.capabilities.canEdit !== false)) {
        const curState = (board.state && typeof board.state === 'object') ? { ...board.state } : null;
        if (curState && curState.activeModule !== activeModule) {
          const enabled = Array.isArray(curState.enabledModules) ? curState.enabledModules.slice() : [];
          if (!enabled.includes(activeModule)) enabled.push(activeModule);
          curState.enabledModules = enabled;
          curState.activeModule = activeModule;
          if (!curState.modules || typeof curState.modules !== 'object') curState.modules = {};
          if (!curState.modules[activeModule] || typeof curState.modules[activeModule] !== 'object') {
            curState.modules[activeModule] = { version: 2, items: [], connectors: [], paths: [] };
          }
          try {
            upsertBoard({ id: board.id, userId: user.id, state: curState });
          } catch {}
        }
      }

      cacheDel(`boards:${user.id}:${workspaceId}:all`).catch(() => {});
      cacheDel(`boards:${user.id}:${workspaceId}:starred`).catch(() => {});
      cacheDel(`boards:${user.id}:all`).catch(() => {});
      cacheDel(`boards:${user.id}:starred`).catch(() => {});
      return sendJson(res, 200, {
        ok: true,
        boardId: board.id,
        workspaceId,
        lastOpenedAt: activity ? activity.lastOpenedAt : Date.now(),
        lastActiveModule: (activity && activity.lastActiveModule) || activeModule || board.lastActiveModule || null
      });
    },

    /** POST /api/boards */
    async createBoardApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body = {};
      try {
        body = await readJson(req, DOCUMENT_MAX_BYTES);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      const rawTitle = String(body.title || 'Untitled Board').trim().slice(0, 120) || 'Untitled Board';
      const slug = rawTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'board';
      const id = String(body.id || `${slug}-${crypto.randomBytes(3).toString('hex')}`);
      const category = String(body.category || 'Strategy & Planning').trim().slice(0, 60);
      const starred = Boolean(body.starred);
      const state = body.state && typeof body.state === 'object' ? body.state : {};

      try {
        const board = upsertBoard({
          id,
          userId: user.id,
          title: rawTitle,
          category,
          starred,
          state
        });
        if (board?._convexSyncPromise) await board._convexSyncPromise;
        cacheDel(`boards:${user.id}:all`).catch(() => {});
        cacheDel(`boards:${user.id}:starred`).catch(() => {});
        indexBoardInRedis(user.id, board).catch(() => {});
        recordActivity({
          req,
          actor: user,
          actionType: 'Created',
          description: `Created board "${board.title}"`,
          target: { name: board.title, link: `/app/?board=${encodeURIComponent(board.id)}`, id: board.id },
          after: { title: board.title, category: board.category, starred: Boolean(board.starred) }
        });
        triggerAutomaticBackup({ entityType: 'boards', entityId: board.id, userId: user.id });
        return sendJson(res, 201, { board });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message });
      }
    },

    /** GET /api/boards/:id */
    async getBoardApi(req, res, boardId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let board = getBoardById(boardId, user.id);
      if (!board) {
        board = findBoardBySlug(boardId, user.id);
      }
      // Always reconcile with Convex so edits from another device are never masked by an older SQLite copy
      const hydrated = await hydrateBoardFromConvex(board ? board.id : boardId, user.id);
      if (hydrated) board = hydrated;
      if (!board) return sendJson(res, 404, { error: 'Board not found.' });
      return sendJson(res, 200, { board });
    },

    /** GET /api/boards/:id/versions — list saved checkpoints chronologically */
    async listBoardVersionsApi(req, res, boardId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let board = getBoardById(boardId, user.id) || findBoardBySlug(boardId, user.id);
      if (!board) board = await hydrateBoardFromConvex(boardId, user.id);
      if (!board) return sendJson(res, 404, { error: 'Board not found.' });
      const versions = await listBoardVersions(user.id, board.id);
      return sendJson(res, 200, { ok: true, versions });
    },

    /** POST /api/boards/:id/versions — save a manual checkpoint snapshot */
    async createBoardVersionApi(req, res, boardId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body = {};
      try {
        body = await readJson(req, DOCUMENT_MAX_BYTES);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      let board = getBoardById(boardId, user.id) || findBoardBySlug(boardId, user.id);
      if (!board) board = await hydrateBoardFromConvex(boardId, user.id);
      if (!board) return sendJson(res, 404, { error: 'Board not found.' });
      const access = resolveBoardAccess(board.id, user.id);
      if (access && access.canEdit === false) {
        return sendJson(res, 403, { error: 'You do not have permission to create checkpoints on this board.' });
      }

      const snapshotData = body.snapshotData !== undefined
        ? body.snapshotData
        : (board.state || {});
      const createdBy = String(user.name || user.email || 'Workspace Member');
      const version = await createBoardVersion(user.id, board.id, {
        label: body.label || '',
        snapshotData,
        createdBy
      });
      return sendJson(res, 201, { ok: true, version });
    },

    /** POST /api/boards/:id/versions/:versionId/restore — Safe Restore Flow */
    async restoreBoardVersionApi(req, res, boardId, versionId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body = {};
      try {
        body = await readJson(req, DOCUMENT_MAX_BYTES);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      let board = getBoardById(boardId, user.id) || findBoardBySlug(boardId, user.id);
      if (!board) board = await hydrateBoardFromConvex(boardId, user.id);
      if (!board) return sendJson(res, 404, { error: 'Board not found.' });
      const access = resolveBoardAccess(board.id, user.id);
      if (access && access.canEdit === false) {
        return sendJson(res, 403, { error: 'You do not have permission to restore checkpoints on this board.' });
      }

      // Ensure remote versions are hydrated locally before looking up versionId
      await listBoardVersions(user.id, board.id);
      const targetVersion = getBoardVersion(board.id, versionId);
      if (!targetVersion) {
        return sendJson(res, 404, { error: 'Checkpoint version not found.' });
      }

      let parsedSnapshot;
      try {
        parsedSnapshot = JSON.parse(targetVersion.snapshotData);
      } catch {
        return sendJson(res, 400, { error: 'Saved checkpoint data is invalid JSON.' });
      }

      // 1. Safe Restore: automatically save the current live board as "Before restore" first
      const liveSnapshot = body.currentSnapshot !== undefined
        ? body.currentSnapshot
        : (board.state || {});
      const createdBy = String(user.name || user.email || 'Workspace Member');
      const backupVersion = await createBoardVersion(user.id, board.id, {
        label: 'Before restore',
        snapshotData: liveSnapshot,
        createdBy
      });

      // 2. Overwrite the active board state with the selected snapshot
      const nextState = (parsedSnapshot && typeof parsedSnapshot === 'object' && parsedSnapshot.boardState)
        ? parsedSnapshot.boardState
        : parsedSnapshot;
      const updatedBoard = upsertBoard({
        id: board.id,
        userId: user.id,
        state: nextState
      });
      if (updatedBoard?._convexSyncPromise) {
        const syncRes = await updatedBoard._convexSyncPromise;
        if (syncRes && syncRes.staleRejected) {
          const nextVer = Math.max(Number(updatedBoard.version || 1), Number(syncRes.stateVersion || syncRes.version || 1)) + 1;
          await syncBoardToConvex({ ...updatedBoard, version: nextVer }, user.id);
        }
      }
      cacheDel(`boards:${user.id}:all`).catch(() => {});
      cacheDel(`boards:${user.id}:starred`).catch(() => {});

      const versions = await listBoardVersions(user.id, board.id);
      return sendJson(res, 200, {
        ok: true,
        board: updatedBoard,
        backupVersion,
        restoredVersion: targetVersion,
        snapshot: parsedSnapshot,
        versions
      });
    },

    /** PUT /api/boards/:id */
    async updateBoardApi(req, res, boardId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body = {};
      try {
        body = await readJson(req, DOCUMENT_MAX_BYTES);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      try {
        let prevBoard = getBoardById(boardId, user.id);
        if (!prevBoard) {
          // On a cold serverless instance, hydrate from Convex first so local SQLite
          // knows the authoritative Convex stateVersion and never resets version to 1
          // (which Convex would reject with staleRejected: true).
          prevBoard = await hydrateBoardFromConvex(boardId, user.id);
        }
        const board = upsertBoard({
          id: boardId,
          userId: user.id,
          title: body.title !== undefined ? String(body.title).trim().slice(0, 120) || 'Untitled Board' : undefined,
          category: body.category !== undefined ? String(body.category).trim().slice(0, 60) : undefined,
          starred: body.starred !== undefined ? Boolean(body.starred) : undefined,
          state: body.state !== undefined && typeof body.state === 'object' ? body.state : undefined,
          expectedVersion: body.expectedVersion !== undefined ? Number(body.expectedVersion) : undefined
        });
        if (board?._convexSyncPromise) {
          const syncRes = await board._convexSyncPromise;
          if (syncRes && syncRes.staleRejected) {
            const nextVer = Math.max(Number(board.version || 1), Number(syncRes.stateVersion || syncRes.version || 1)) + 1;
            const retryBoard = { ...board, version: nextVer };
            await syncBoardToConvex(retryBoard, user.id);
          }
        }
        cacheDel(`boards:${user.id}:all`).catch(() => {});
        cacheDel(`boards:${user.id}:starred`).catch(() => {});
        indexBoardInRedis(user.id, board).catch(() => {});
        const starredChanged = prevBoard && body.starred !== undefined && Boolean(prevBoard.starred) !== Boolean(board.starred);
        recordActivity({
          req,
          actor: user,
          actionType: starredChanged ? 'Status' : 'Updated',
          description: starredChanged
            ? `${board.starred ? 'Starred' : 'Unstarred'} board "${board.title}"`
            : `Updated board "${board.title}"`,
          target: { name: board.title, link: `/app/?board=${encodeURIComponent(board.id)}`, id: board.id },
          before: prevBoard ? { title: prevBoard.title, category: prevBoard.category, starred: Boolean(prevBoard.starred) } : undefined,
          after: { title: board.title, category: board.category, starred: Boolean(board.starred) }
        });
        triggerAutomaticBackup({ entityType: 'boards', entityId: board.id, userId: user.id });
        return sendJson(res, 200, { board });
      } catch (err) {
        if (err.status === 409) {
          return sendJson(res, 409, { error: err.message, serverBoard: err.serverBoard });
        }
        return sendJson(res, err.status || 500, { error: err.message });
      }
    },

    /** POST /api/boards/:id/modules - attach/switch enabled workspace modules and persist to Convex */
    async updateBoardModulesApi(req, res, boardId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body = {};
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      try {
        let board = getBoardById(boardId, user.id) || findBoardBySlug(boardId, user.id);
        if (!board) {
          board = await hydrateBoardFromConvex(boardId, user.id);
        }
        if (!board) return sendJson(res, 404, { error: 'Board not found.' });

        const state = (board.state && typeof board.state === 'object') ? { ...board.state } : { version: 2, items: [], connectors: [], paths: [] };
        const existingEnabled = Array.isArray(state.enabledModules) ? state.enabledModules.slice() : [];
        const incomingEnabled = Array.isArray(body.enabledModules) ? body.enabledModules : existingEnabled;
        const addMod = body.addModule ? String(body.addModule).trim().toLowerCase() : '';
        const activeMod = body.activeModule ? String(body.activeModule).trim().toLowerCase() : (addMod || state.activeModule || 'mindmap');

        const merged = Array.from(new Set(
          [...existingEnabled, ...incomingEnabled, addMod, activeMod]
            .map((m) => String(m || '').trim().toLowerCase())
            .filter(Boolean)
        ));

        state.version = state.version || 2;
        state.enabledModules = merged.length ? merged : ['mindmap'];
        state.activeModule = activeMod || state.enabledModules[0];
        state.workspaceMode = state.activeModule === 'project-planning' ? 'project-planning' : 'canvas';
        if (!state.modules || typeof state.modules !== 'object') state.modules = {};
        for (const m of state.enabledModules) {
          if (!state.modules[m] || typeof state.modules[m] !== 'object') {
            state.modules[m] = { version: 2, items: [], connectors: [], paths: [] };
          }
        }

        const saved = upsertBoard({
          id: board.id,
          userId: user.id,
          state
        });
        if (saved?._convexSyncPromise) {
          const syncRes = await saved._convexSyncPromise;
          if (syncRes && syncRes.staleRejected) {
            const nextVer = Math.max(Number(saved.version || 1), Number(syncRes.stateVersion || syncRes.version || 1)) + 1;
            await syncBoardToConvex({ ...saved, version: nextVer }, user.id);
          }
        }
        const orgCtx = getActiveOrgContext(user.id);
        const wsId = (orgCtx && orgCtx.activeOrg && orgCtx.activeOrg.id) || 'default';
        recordBoardAccess({
          userId: user.id,
          workspaceId: wsId,
          boardId: board.id,
          activeModule: state.activeModule
        });
        cacheDel(`boards:${user.id}:${wsId}:all`).catch(() => {});
        cacheDel(`boards:${user.id}:all`).catch(() => {});
        return sendJson(res, 200, {
          ok: true,
          board: saved,
          enabledModules: state.enabledModules,
          activeModule: state.activeModule
        });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message });
      }
    },

    /** DELETE /api/boards/:id */
    async deleteBoardApi(req, res, boardId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const prevBoard = getBoardById(boardId, user.id);
      const result = await removeBoard(boardId, user.id);
      if (!result.removed) return sendJson(res, 404, { error: 'Board not found.' });
      cacheDel(`boards:${user.id}:all`).catch(() => {});
      cacheDel(`boards:${user.id}:starred`).catch(() => {});
      removeBoardFromRedis(user.id, boardId).catch(() => {});
      recordActivity({
        req,
        actor: user,
        actionType: 'Deleted',
        description: `Deleted board "${prevBoard ? prevBoard.title : boardId}"`,
        target: { name: prevBoard ? prevBoard.title : boardId, link: '/dashboard/', id: boardId },
        before: prevBoard ? { title: prevBoard.title, category: prevBoard.category, starred: Boolean(prevBoard.starred) } : { id: boardId }
      });
      return sendJson(res, 200, { ok: true, convexSynced: result.convex });
    },

    /* ----------------------- Project Planning ----------------------- *
     * The planning workspace keeps its plan in SQLite `project_plans` and
     * mirrors it into Convex (projectPlans + nine section tables). The
     * browser still caches a copy in localStorage for instant first paint,
     * but the server copy is what survives a cleared cache or another
     * device.
     * ---------------------------------------------------------------- */

    /** GET /api/projects/:boardId - plan for a board (Convex single source of truth, SQLite fallback). */
    async getProjectPlanApi(req, res, boardId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let meta = getProjectPlanMeta(boardId, user.id);
      let plan = meta ? meta.plan : null;
      let version = meta ? meta.version : 0;
      let updatedAt = meta ? meta.updatedAt : null;
      let source = plan ? 'sqlite' : null;

      if (!config.isTest) {
        const scopedId = scopeBoardId(boardId, user.id);
        let remoteMeta = await fetchProjectPlanMetaFromConvex(scopedId, user.id);
        if (!remoteMeta && scopedId !== boardId) {
          remoteMeta = await fetchProjectPlanMetaFromConvex(boardId, user.id);
        }
        if (
          remoteMeta &&
          remoteMeta.plan &&
          (!plan || remoteMeta.version > version || Number(remoteMeta.updatedAt || 0) > Number(updatedAt || 0))
        ) {
          plan = remoteMeta.plan;
          version = Math.max(version, Number(remoteMeta.version) || 1);
          updatedAt = Number(remoteMeta.updatedAt || Date.now());
          source = 'convex';
          try {
            const internalBid = scopeBoardId(boardId, user.id);
            db.prepare(`
              INSERT INTO project_plans (board_id, user_id, plan_json, version, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT(board_id) DO UPDATE SET
                plan_json = excluded.plan_json,
                version = MAX(project_plans.version, excluded.version),
                updated_at = excluded.updated_at
            `).run(internalBid, user.id, JSON.stringify(plan), version, updatedAt, updatedAt);
          } catch (err) {
            console.warn('[projects] backfill failed:', err.message);
          }
        }
      }
      return sendJson(res, 200, {
        boardId,
        source,
        plan: plan || null,
        version,
        updatedAt
      });
    },

    /** PUT /api/projects/:boardId - replace the plan and mirror it to Convex. */
    async saveProjectPlanApi(req, res, boardId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body = {};
      try {
        body = await readJson(req, DOCUMENT_MAX_BYTES);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      const plan = body.plan;
      if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
        return sendJson(res, 400, { error: 'A plan object is required.' });
      }
      try {
        const result = await saveProjectPlan(boardId, plan, user.id, {
          expectedVersion: body.expectedVersion !== undefined ? Number(body.expectedVersion) : undefined
        });
        triggerAutomaticBackup({ entityType: 'project_plans', entityId: boardId, userId: user.id });
        return sendJson(res, 200, {
          ok: true,
          boardId,
          savedAt: result.savedAt,
          version: result.version,
          bytes: result.bytes,
          convexSynced: Boolean(result.convex)
        });
      } catch (err) {
        if (err.status === 409 && err.serverPlan) {
          return sendJson(res, 409, {
            error: err.message,
            serverPlan: err.serverPlan,
            serverVersion: err.serverVersion,
            serverUpdatedAt: err.serverUpdatedAt
          });
        }
        return sendJson(res, err.status || 500, { error: err.message });
      }
    },

    /** DELETE /api/projects/:boardId - drop a plan from SQLite and Convex. */
    async deleteProjectPlanApi(req, res, boardId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const result = await removeProjectPlan(boardId, user.id);
        return sendJson(res, 200, { ok: true, convexSynced: result.convex });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message });
      }
    },

    /** GET /api/admin/users - Super Admin / Owner only */
    async adminUsers(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      if (user.role !== 'owner' && user.role !== 'admin') {
        return sendJson(res, 403, { error: 'Forbidden. Super Admin privileges required.' });
      }
      const users = listUsers().map(publicUser);
      return sendJson(res, 200, { users });
    },

    /** GET /api/admin/system-stats - Super Admin / Owner only */
    async adminSystemStats(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      if (user.role !== 'owner' && user.role !== 'admin') {
        return sendJson(res, 403, { error: 'Forbidden. Super Admin privileges required.' });
      }
      return sendJson(res, 200, { stats: getSystemStats() });
    },

    /* ------------------------------------------------------------------ *
     * Admin Backup, Disaster Recovery & Restore API
     * Strictly server-side gated to `owner` / `admin`.
     * ------------------------------------------------------------------ */

    async _requireBackupAdmin(req, res, operationName = 'backup_access') {
      const user = await auth(req, res);
      if (!user) {
        sendJson(res, 401, { error: 'Not authenticated.' });
        return null;
      }
      if (user.role !== 'owner' && user.role !== 'admin') {
        recordBackupAuditLog({
          actor: user,
          operationType: 'unauthorized_access',
          triggerType: 'manual',
          source: 'admin_api',
          destination: operationName,
          status: 'blocked',
          verificationStatus: 'skipped',
          errorDetails: `Non-admin role "${user.role}" attempted ${operationName}`
        });
        sendJson(res, 403, { error: 'Forbidden. Administrator privileges required for backup and recovery operations.' });
        return null;
      }
      return user;
    },

    /** GET /api/admin/backups/overview */
    async adminBackupsOverviewApi(req, res) {
      const user = await this._requireBackupAdmin(req, res, 'overview');
      if (!user) return;
      try {
        const overview = await getBackupOverview();
        return sendJson(res, 200, { ok: true, ...overview });
      } catch (err) {
        return sendJson(res, 500, { error: err.message });
      }
    },

    /** GET /api/admin/backups/history */
    async adminBackupsHistoryApi(req, res) {
      const user = await this._requireBackupAdmin(req, res, 'history');
      if (!user) return;
      const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const items = listBackupHistory({
        status: urlObj.searchParams.get('status') || 'all',
        type: urlObj.searchParams.get('type') || 'all',
        destination: urlObj.searchParams.get('destination') || 'all',
        dateFrom: urlObj.searchParams.get('dateFrom') || '',
        dateTo: urlObj.searchParams.get('dateTo') || '',
        limit: Number(urlObj.searchParams.get('limit') || 100)
      });
      return sendJson(res, 200, { ok: true, items });
    },

    /** GET /api/admin/backups/snapshots */
    async adminBackupsSnapshotsApi(req, res) {
      const user = await this._requireBackupAdmin(req, res, 'snapshots');
      if (!user) return;
      const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const verifiedOnly = urlObj.searchParams.get('verifiedOnly') === '1' || urlObj.searchParams.get('verifiedOnly') === 'true';
      const items = listAvailableSnapshots({ verifiedOnly, limit: Number(urlObj.searchParams.get('limit') || 100) });
      return sendJson(res, 200, { ok: true, items });
    },

    /** GET /api/admin/backups/restores */
    async adminBackupsRestoresApi(req, res) {
      const user = await this._requireBackupAdmin(req, res, 'restore_history');
      if (!user) return;
      const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const items = listRestoreHistory({ limit: Number(urlObj.searchParams.get('limit') || 50) });
      return sendJson(res, 200, { ok: true, items });
    },

    /** GET /api/admin/backups/logs */
    async adminBackupsLogsApi(req, res) {
      const user = await this._requireBackupAdmin(req, res, 'audit_logs');
      if (!user) return;
      const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const items = listBackupAuditLogs({
        operationType: urlObj.searchParams.get('operationType') || 'all',
        limit: Number(urlObj.searchParams.get('limit') || 100)
      });
      return sendJson(res, 200, { ok: true, items });
    },

    /** GET /api/admin/backups/config */
    async adminBackupsGetConfigApi(req, res) {
      const user = await this._requireBackupAdmin(req, res, 'get_config');
      if (!user) return;
      return sendJson(res, 200, { ok: true, config: getBackupConfig() });
    },

    /** PUT /api/admin/backups/config */
    async adminBackupsSaveConfigApi(req, res) {
      const user = await this._requireBackupAdmin(req, res, 'save_config');
      if (!user) return;
      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      const updated = updateBackupConfig(body, user);
      return sendJson(res, 200, { ok: true, config: updated });
    },

    /** POST /api/admin/backups/run - Manual Backup Now */
    async adminBackupsRunApi(req, res) {
      const user = await this._requireBackupAdmin(req, res, 'backup_now');
      if (!user) return;
      let body = {};
      try {
        body = await readJson(req);
      } catch {
        body = {};
      }
      const backupType = body.backupType === 'incremental' ? 'incremental' : 'full';
      const scope = backupType === 'incremental' && body.scope ? body.scope : null;
      const result = await runBackupNow({
        backupType,
        triggerType: 'manual',
        scope,
        idempotencyKey: body.idempotencyKey ? String(body.idempotencyKey) : '',
        actor: user,
        pinned: Boolean(body.pinned)
      });
      const payload = result.ok
        ? result
        : { ...result, error: result.error || result.job?.errorDetails || 'Backup failed.' };
      return sendJson(res, result.ok ? 201 : 500, payload);
    },

    /** POST /api/admin/backups/scheduled - Scheduled cron trigger (CRON_SECRET or admin) */
    async adminBackupsScheduledApi(req, res) {
      const cronSecret = config.backup?.cronSecret;
      const authHeader = String(req.headers.authorization || '');
      const headerSecret = String(req.headers['x-cron-secret'] || '');
      const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
      const validCron = Boolean(cronSecret && (bearer === cronSecret || headerSecret === cronSecret));

      let actor = 'system';
      if (!validCron) {
        const user = await this._requireBackupAdmin(req, res, 'scheduled_backup');
        if (!user) return;
        actor = user;
      }
      const result = await runBackupNow({
        backupType: 'full',
        triggerType: 'scheduled',
        actor
      });
      const retention = await enforceRetentionPolicy(actor);
      return sendJson(res, result.ok ? 200 : 500, { ...result, retention });
    },

    /** POST /api/admin/backups/retention - Run retention cleanup */
    async adminBackupsRetentionApi(req, res) {
      const user = await this._requireBackupAdmin(req, res, 'retention_cleanup');
      if (!user) return;
      const summary = await enforceRetentionPolicy(user);
      return sendJson(res, 200, { ok: true, ...summary });
    },

    /** POST /api/admin/backups/jobs/:jobId/retry */
    async adminBackupsRetryJobApi(req, res, jobId) {
      const user = await this._requireBackupAdmin(req, res, 'retry_job');
      if (!user) return;
      try {
        const result = await retryBackupJob(jobId, user);
        const payload = result.ok
          ? result
          : { ...result, error: result.error || result.job?.errorDetails || 'Backup retry failed.' };
        return sendJson(res, result.ok ? 200 : 500, payload);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    },

    /** POST /api/admin/backups/:backupId/verify */
    async adminBackupsVerifyApi(req, res, backupId) {
      const user = await this._requireBackupAdmin(req, res, 'verify_snapshot');
      if (!user) return;
      try {
        const result = await verifySnapshotIntegrity(backupId, user);
        return sendJson(res, result.ok ? 200 : 422, result);
      } catch (err) {
        return sendJson(res, 404, { error: err.message });
      }
    },

    /** GET /api/admin/backups/:backupId/download */
    async adminBackupsDownloadApi(req, res, backupId) {
      const user = await this._requireBackupAdmin(req, res, 'download_archive');
      if (!user) return;
      try {
        const loaded = await loadVerifiedSnapshotArchive(backupId);
        recordBackupAuditLog({
          backupId,
          jobId: loaded.snapshot.jobId,
          actor: user,
          operationType: 'download',
          triggerType: 'manual',
          source: loaded.loadedFrom,
          destination: 'admin_download',
          status: 'completed',
          recordsProcessed: loaded.snapshot.recordsCount,
          filesProcessed: loaded.snapshot.filesCount,
          verificationStatus: 'verified',
          metadata: { sizeBytes: loaded.sizeBytes, checksum: loaded.checksum.slice(0, 16) }
        });
        const safeName = `${backupId.replace(/[^a-zA-Z0-9._-]/g, '_')}.json.gz`;
        res.writeHead(200, {
          'Content-Type': 'application/gzip',
          'Content-Length': String(loaded.gzBuffer.length),
          'Content-Disposition': `attachment; filename="${safeName}"`,
          'X-Backup-Checksum': loaded.checksum,
          'Cache-Control': 'private, no-store'
        });
        return res.end(loaded.gzBuffer);
      } catch (err) {
        return sendJson(res, 404, { error: err.message });
      }
    },

    /** POST /api/admin/backups/restore/preview */
    async adminBackupsRestorePreviewApi(req, res) {
      const user = await this._requireBackupAdmin(req, res, 'restore_preview');
      if (!user) return;
      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      if (!body.backupId) return sendJson(res, 400, { error: 'backupId is required.' });
      try {
        const plan = await prepareRestorePlan({
          backupId: String(body.backupId),
          mode: String(body.mode || 'test_restore'),
          scope: body.scope || null,
          actor: user
        });
        return sendJson(res, 200, { ok: true, plan });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    },

    /** POST /api/admin/backups/restore/execute */
    async adminBackupsRestoreExecuteApi(req, res) {
      const user = await this._requireBackupAdmin(req, res, 'restore_execute');
      if (!user) return;
      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      if (!body.backupId) return sendJson(res, 400, { error: 'backupId is required.' });
      try {
        const result = await executeRestore({
          backupId: String(body.backupId),
          mode: String(body.mode || 'test_restore'),
          scope: body.scope || null,
          challengeToken: String(body.challengeToken || ''),
          confirmed: Boolean(body.confirmed),
          secondConfirmation: String(body.secondConfirmation || ''),
          actor: user
        });
        return sendJson(res, result.ok ? 200 : 422, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    },

    /** GET /api/ai/status — Multi-agent AI router health (no secrets) */
    async aiStatusApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      return sendJson(res, 200, { ok: true, ...getAiRouterStatus() });
    },

    /** POST /api/ai/generate - powered by Multi-Agent AI Router (DeepSeek + OpenRouter) */
    async generateAi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });

      let body;
      try {
        body = await readJson(req, 512 * 1024);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }

      const prompt = String(body.prompt || '').trim();
      const mode = String(body.mode || 'stickies').trim().toLowerCase();
      if (!prompt) return sendJson(res, 400, { error: 'Prompt is required.' });

      if (!hasAnyAiProvider()) {
        console.warn('[ai] Neither DEEPSEEK_API_KEY nor OPENROUTER_API_KEY is set; AI is unavailable.');
        return sendJson(res, 503, { error: AI_UNAVAILABLE_MESSAGE });
      }

      let systemPrompt = 'You are an intelligent visual whiteboard assistant for QuantalFlow. The user will provide a brainstorming, planning, or architecture prompt. Return 4 to 6 concise, high-value actionable ideas or key pillars as a valid JSON array of strings: ["Idea 1", "Idea 2", "Idea 3", "Idea 4"]. Output ONLY a valid JSON array without any markdown formatting, backticks, or extra commentary.';

      if (mode === 'mindmap' || mode === 'flow') {
        systemPrompt = 'You are an intelligent visual whiteboard architect for QuantalFlow. Return a structured JSON object with: {"root": "Central Topic", "branches": ["Step/Node 1", "Step/Node 2", "Step/Node 3", "Step/Node 4"]}. Keep labels concise (under 65 chars). Output ONLY valid JSON.';
      } else if (mode === 'kanban') {
        systemPrompt = 'You are an Agile Coach AI in QuantalFlow. Return a JSON object with 3 columns: {"todo": ["Task 1", "Task 2"], "doing": ["Task 3", "Task 4"], "done": ["Task 5"]}. Keep tasks concise and actionable. Output ONLY valid JSON.';
      } else if (mode === 'expand') {
        systemPrompt = 'You are QuantalFlow AI. Expand the given sticky note or concept into 4 concrete sub-points, next steps, or sub-tasks as a valid JSON array of strings: ["Sub-point 1", "Sub-point 2", "Sub-point 3", "Sub-point 4"]. Output ONLY a valid JSON array.';
      } else if (mode === 'knowledge') {
        systemPrompt = [
          'You are the QuantalFlow AI Knowledge Assistant — the Organisational Brain across Projects, Whiteboards, Mind Maps, Documents, Meetings, Decisions, SOPs, Lessons Learned, Wiki, and Training.',
          'Ground your response ONLY in the provided organisational knowledge context when referencing internal facts. Never invent project metrics or approval dates not present in the context.',
          'Return a concise, well-structured JSON object with:',
          '{"answer":"Clear, executive-ready markdown answer (concise paragraphs or bullet points)","relatedIds":["id1","id2"],"suggestedAction":{"label":"Optional action button label","type":"sop|wiki|course|lesson|decision|none","draftTitle":"Optional title","draftBody":"Optional structured draft"}}',
          'Output ONLY valid JSON with no markdown code fences.'
        ].join('\n');
      } else if (mode === 'template-fill') {
        systemPrompt = [
          'You are QuantalFlow AI. The user has already chosen a visual canvas template with a fixed layout, node types, colors, and connectors.',
          'Your ONLY job is to replace the placeholder text of the existing nodes to fit the user prompt while preserving the exact hierarchy (root -> branches -> sub-nodes) and node IDs.',
          'Return ONLY a valid JSON object of the form: {"updates":{"<nodeId>":"Concise replacement text"}}.',
          'Rules: include every provided nodeId, keep root labels under 45 chars and child labels under 70 chars, do NOT invent or remove node IDs, and output NO markdown fences or commentary.'
        ].join('\n');
      } else if (mode === 'plan-edit') {
        systemPrompt = [
          'You are the planning copilot inside a project-planning workspace.',
          'The user gives one instruction. Translate it into the smallest set of edits that satisfies it against the CURRENT PLAN provided.',
          'Return ONLY this JSON shape, with no markdown or commentary:',
          '{"summary":"one short sentence describing the change","operations":[...]}',
          'Allowed operations (use the exact keys):',
          '  {"op":"rename_project","title":"New project name"}',
          '  {"op":"add_phase","title":"Phase name"}',
          '  {"op":"rename_phase","wbs":"2.0","title":"Phase name"}',
          '  {"op":"add_task","phaseWbs":"1.0","title":"Deliverable name","status":"todo","durationDays":5}',
          '  {"op":"update_task","id":"TSK-101","title":"optional","status":"todo|in-progress|review|done|backlog","startDay":1,"durationDays":5,"progress":0}',
          '  {"op":"delete_task","id":"TSK-102"}',
          'Rules: only reference phase wbs codes and task ids that exist in CURRENT PLAN; when adding a deliverable pick the phase the user named, otherwise the first phase; status must be one of the five listed values; startDay 1-34; durationDays 1-25; never invent ids; emit at most 20 operations; if the instruction is ambiguous return an empty operations array and explain in summary.'
        ].join('\n');
      }

      const planContext = body.plan ? JSON.stringify(body.plan).slice(0, 14000) : '';
      const templateNodesContext = (mode === 'template-fill' && Array.isArray(body.nodes) && body.nodes.length)
        ? JSON.stringify(body.nodes.slice(0, 60)).slice(0, 12000)
        : '';
      const userContent = planContext
        ? 'Instruction: ' + prompt + '\n\nCURRENT PLAN JSON:\n' + planContext
        : (templateNodesContext
            ? 'Topic / Prompt: ' + prompt + '\n\nEXISTING TEMPLATE NODES JSON:\n' + templateNodesContext
            : prompt);

      try {
        const ai = await callAiRouter({
          systemPrompt,
          userContent,
          temperature: 0.7,
          maxTokens: 650
        });

        if (!ai || !ai.content) {
          return sendJson(res, 502, { error: AI_UNAVAILABLE_MESSAGE });
        }

        const content = ai.content;

        let ideas = [];
        let structured = null;

        try {
          const objMatch = content.match(/\{[\s\S]*\}/);
          const arrMatch = content.match(/\[[\s\S]*\]/);
          if (mode === 'plan-edit' || mode === 'template-fill') {
            if (objMatch) structured = JSON.parse(objMatch[0]);
            if (mode === 'template-fill' && structured && structured.updates && typeof structured.updates === 'object') {
              ideas = Object.values(structured.updates).map(String);
            }
          } else if ((mode === 'mindmap' || mode === 'flow' || mode === 'kanban') && objMatch) {
            structured = JSON.parse(objMatch[0]);
            if (structured.branches && Array.isArray(structured.branches)) {
              ideas = structured.branches;
            } else if (structured.todo || structured.doing || structured.done) {
              ideas = [
                ...(structured.todo || []),
                ...(structured.doing || []),
                ...(structured.done || [])
              ];
            }
          } else if (arrMatch) {
            ideas = JSON.parse(arrMatch[0]);
          }
        } catch {
          ideas = content.split(/\r?\n/).map(l => l.replace(/^[-*â€¢\d.]+\s*/, '').trim()).filter(Boolean);
        }

        if (!Array.isArray(ideas) || !ideas.length) {
          ideas = mode === 'plan-edit' ? [] : [content];
        }

        return sendJson(res, 200, {
          success: true,
          model: ai.model || 'deepseek-chat',
          provider: ai.provider || 'ai',
          providerLabel: ai.label || ai.model || 'AI',
          mode,
          prompt,
          ideas,
          structured
        });
      } catch (err) {
        console.warn('[ai] generate failed:', err && err.message);
        return sendJson(res, 500, { error: AI_UNAVAILABLE_MESSAGE });
      }
    },

    /** GET /api/files - list the signed-in user's files and folders */
    async listFilesApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      await Promise.all([
        hydrateUserFilesAndFoldersFromConvex(user.id),
        hydrateUserPreferencesFromConvex(user.id),
        hydrateUserFileOrderFromConvex(user.id, 'root')
      ]);
      const files = listUserFiles(user.id);
      const folders = listUserFolders(user.id);
      const preferences = getUserPreferences(user.id);
      const fileOrder = getUserFileOrder(user.id, 'root');
      const totalBytes = files.reduce((sum, f) => sum + (Number(f.size) || 0), 0);
      return sendJson(res, 200, { success: true, files, folders, preferences, fileOrder, totalBytes, canWrite: true });
    },

    /** POST /api/files/signature - Cloudinary signed upload ticket */
    async fileSignatureApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const creds = parseCloudinaryUrl(config.cloudinary.url);
      if (!creds) return sendJson(res, 500, { error: 'Cloudinary not configured.' });
      const timestamp = Math.floor(Date.now() / 1000);
      const folder = config.cloudinary.folder;
      const signature = signCloudinary({ folder, timestamp }, creds.apiSecret);
      return sendJson(res, 200, {
        success: true,
        cloudName: creds.cloudName,
        apiKey: creds.apiKey,
        timestamp,
        folder,
        maxFileSize: 10 * 1024 * 1024,
        resourceType: 'auto',
        signature,
        uploadUrl: `https://api.cloudinary.com/v1_1/${creds.cloudName}/auto/upload`
      });
    },

    /** POST /api/files/vault-upload-url - Signed Convex _storage upload URL for PDF/ZIP/Vault files */
    async vaultUploadUrlApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const uploadUrl = await generateConvexUploadUrl(user.id);
        if (!uploadUrl) {
          return sendJson(res, 503, { success: false, error: 'Cloud storage upload URL unavailable.' });
        }
        return sendJson(res, 200, { success: true, uploadUrl });
      } catch (err) {
        return sendJson(res, 503, { success: false, error: err.message || 'Cloud storage unavailable.' });
      }
    },

    /** POST /api/files/save (and POST /api/files) - record metadata after Cloudinary or Convex _storage upload */
    async saveFileApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req, DOCUMENT_MAX_BYTES);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      const name = String(body.name || '').trim();
      let url = String(body.url || '').trim();
      let publicId = String(body.publicId || '').trim();
      let resourceType = String(body.resourceType || 'image');
      if (body.storageId) {
        const storageId = String(body.storageId).trim();
        const resolvedUrl = await getConvexFileUrl(storageId);
        if (resolvedUrl) url = resolvedUrl;
        publicId = `convex:${storageId}`;
        resourceType = 'raw';
      }
      if (!name || (!url && !publicId)) return sendJson(res, 400, { error: 'name and url are required.' });
      const ext = name.includes('.') ? name.split('.').pop().toLowerCase().slice(0, 12) : '';
      const id = 'file-' + crypto.randomUUID();
      const row = createUserFile(user.id, {
        id,
        folderId: body.folderId || null,
        name,
        size: Number(body.size) || 0,
        mimeType: String(body.type || body.mime || 'application/octet-stream'),
        extension: ext,
        url,
        publicId,
        resourceType,
        visibility: String(body.visibility || 'coordinators'),
        uploadedBy: user.name || user.email
      });
      if (row?._convexSyncPromise) await row._convexSyncPromise;
      triggerAutomaticBackup({ entityType: 'files', entityId: id, userId: user.id });
      return sendJson(res, 201, { success: true, file: row });
    },

    /** POST /api/files/upload - JSON base64 upload for PDF/ZIP persisted to Convex _storage + local cache */
    async uploadFileApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req, 16 * 1024 * 1024);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      const name = String(body.name || '').trim();
      const dataBase64 = String(body.dataBase64 || '');
      if (!name || !dataBase64) return sendJson(res, 400, { error: 'name and file data are required.' });
      const ext = name.includes('.') ? name.split('.').pop().toLowerCase().slice(0, 12) : '';
      const mimeType = String(body.mimeType || 'application/octet-stream');
      const rawBuffer = Buffer.from(dataBase64, 'base64');
      const id = 'file-' + crypto.randomUUID();

      // Persist durably to Convex _storage so Vercel serverless cold starts never lose uploaded PDF/ZIP bytes.
      let cloudUrl = '';
      let cloudPublicId = '';
      if (!config.isTest) {
        try {
          const uploaded = await uploadBufferToConvex(rawBuffer, mimeType, user.id);
          if (uploaded && uploaded.storageId) {
            cloudPublicId = `convex:${uploaded.storageId}`;
            cloudUrl = uploaded.url || '';
          }
        } catch (err) {
          console.warn('[files] Convex _storage upload fallback to local DB:', err.message);
        }
      }

      const row = createUserFile(user.id, {
        id,
        folderId: body.folderId || null,
        name,
        size: Number(body.size) || rawBuffer.length,
        mimeType,
        extension: ext,
        url: cloudUrl,
        publicId: cloudPublicId,
        resourceType: 'raw',
        visibility: String(body.visibility || 'coordinators'),
        uploadedBy: user.name || user.email,
        dataBase64
      });
      if (row?._convexSyncPromise) await row._convexSyncPromise;
      triggerAutomaticBackup({ entityType: 'files', entityId: id, userId: user.id });
      return sendJson(res, 201, { success: true, file: row });
    },

    /** POST /api/files/:id/share - Mint a 7-day HMAC-signed shareable URL for any file */
    async shareFileLinkApi(req, res, fileId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let file = getUserFile(user.id, fileId);
      if (!file) {
        await hydrateUserFilesAndFoldersFromConvex(user.id);
        file = getUserFile(user.id, fileId);
      }
      if (!file) return sendJson(res, 404, { error: 'File not found.' });

      const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
      const payloadB64 = Buffer.from(JSON.stringify({ uid: Number(user.id), fid: String(fileId), exp }), 'utf8').toString('base64url');
      const sig = crypto.createHmac('sha256', config.session.secret).update(payloadB64).digest('base64url');
      const shareToken = `${payloadB64}.${sig}`;

      const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || 'http';
      const host = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim() || req.headers.host || 'localhost';
      const shareUrl = `${proto}://${host}/api/files/${encodeURIComponent(fileId)}/content?share=${encodeURIComponent(shareToken)}`;
      return sendJson(res, 200, { success: true, url: shareUrl, expiresAt: exp });
    },

    /** GET /api/files/:id/content - stream file bytes (or ?preview=html) from DB, Convex _storage, Cloudinary, or Vault seed */
    async getFileContentApi(req, res, fileId) {
      const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const shareParam = reqUrl.searchParams.get('share') || '';

      let targetUserId = null;
      const user = await auth(req, res);
      if (user) {
        targetUserId = user.id;
      } else if (shareParam) {
        const parts = shareParam.split('.');
        if (parts.length === 2) {
          const [payloadB64, sigB64] = parts;
          const expectedSig = crypto.createHmac('sha256', config.session.secret).update(payloadB64).digest();
          const actualSig = Buffer.from(sigB64, 'base64url');
          if (expectedSig.length === actualSig.length && crypto.timingSafeEqual(expectedSig, actualSig)) {
            try {
              const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
              if (parsed && parsed.fid === String(fileId) && Number(parsed.exp) > Date.now() && Number(parsed.uid) > 0) {
                targetUserId = Number(parsed.uid);
              }
            } catch {}
          }
        }
      }
      if (!targetUserId) return sendJson(res, 401, { error: 'Not authenticated.' });

      let file = getUserFile(targetUserId, fileId);
      // On cold Vercel serverless instances, /tmp/data/app.db has no remote user files yet: hydrate from Convex!
      if (!file || (!file.data_base64 && !file.url && !String(file.id || '').startsWith('file-seed-'))) {
        await hydrateUserFilesAndFoldersFromConvex(targetUserId);
        file = getUserFile(targetUserId, fileId);
      }
      if (!file || file.visibility === '__deleted__') return sendJson(res, 404, { error: 'File not found.' });

      const forceDownload = reqUrl.searchParams.get('download') === '1';
      const previewMode = reqUrl.searchParams.get('preview') || '';
      const asciiName = String(file.name || 'download').replace(/["\\\r\n]/g, '_');
      const utf8Name = encodeURIComponent(String(file.name || 'download'));
      const disposition = `${forceDownload ? 'attachment' : 'inline'}; filename="${asciiName}"; filename*=UTF-8''${utf8Name}`;

      const sendBuffer = (buf, contentType) => {
        if (previewMode === 'html') {
          const ext = String(file.extension || (String(file.name || '').includes('.') ? String(file.name).split('.').pop() : '')).toLowerCase();
          const html = renderOfficePreviewHtml(buf, ext, file.name);
          const htmlBuf = Buffer.from(html, 'utf8');
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': String(htmlBuf.length),
            'Cache-Control': 'private, no-store'
          });
          return res.end(htmlBuf);
        }
        res.writeHead(200, {
          'Content-Type': contentType || file.mime_type || 'application/octet-stream',
          'Content-Length': String(buf.length),
          'Content-Disposition': disposition,
          'Cache-Control': 'private, no-store'
        });
        return res.end(buf);
      };

      // 1. Local SQLite base64 cache
      if (file.data_base64) {
        return sendBuffer(Buffer.from(file.data_base64, 'base64'), file.mime_type);
      }

      // 2. Convex _storage durable blob (public_id = "convex:<storageId>")
      const pubId = String(file.public_id || '');
      if (pubId.startsWith('convex:')) {
        const storageId = pubId.slice('convex:'.length).trim();
        let targetUrl = file.url || '';
        try {
          if (!targetUrl) {
            targetUrl = (await getConvexFileUrl(storageId)) || '';
          }
          let upstream = targetUrl ? await fetch(targetUrl) : null;
          if (!upstream || !upstream.ok) {
            const refreshedUrl = await getConvexFileUrl(storageId);
            if (refreshedUrl && refreshedUrl !== targetUrl) {
              upstream = await fetch(refreshedUrl);
            }
          }
          if (upstream && upstream.ok) {
            const buf = Buffer.from(await upstream.arrayBuffer());
            return sendBuffer(buf, file.mime_type || upstream.headers.get('content-type'));
          }
        } catch {}
      }

      // 3. Upstream Cloudinary / HTTPS URL (with signed Cloudinary fallback for restricted PDF/raw assets)
      if (file.url) {
        try {
          let upstream = await fetch(file.url);
          if (!upstream.ok && pubId && !pubId.startsWith('convex:')) {
            const creds = parseCloudinaryUrl(config.cloudinary.url);
            if (creds) {
              const candidateTypes = Array.from(new Set([
                ['image', 'video', 'raw'].includes(file.resource_type) ? file.resource_type : 'raw',
                'raw',
                'image'
              ]));
              for (const rt of candidateTypes) {
                const timestamp = Math.floor(Date.now() / 1000);
                const sigParams = { public_id: pubId, timestamp };
                if (file.extension && rt !== 'raw') sigParams.format = file.extension;
                const signature = signCloudinary(sigParams, creds.apiSecret);
                const qs = new URLSearchParams({
                  public_id: pubId,
                  timestamp: String(timestamp),
                  api_key: creds.apiKey,
                  signature
                });
                if (sigParams.format) qs.set('format', sigParams.format);
                const signedDlUrl = `https://api.cloudinary.com/v1_1/${creds.cloudName}/${rt}/download?${qs.toString()}`;
                const retryRes = await fetch(signedDlUrl);
                if (retryRes.ok) {
                  upstream = retryRes;
                  break;
                }
              }
            }
          }
          if (!upstream.ok) {
            return sendJson(res, upstream.status === 401 || upstream.status === 403 ? 503 : 404, {
              error: 'Could not retrieve file from Cloudinary.'
            });
          }
          const buf = Buffer.from(await upstream.arrayBuffer());
          return sendBuffer(buf, file.mime_type || upstream.headers.get('content-type'));
        } catch {
          return sendJson(res, 502, { error: 'Upstream storage unavailable.' });
        }
      }

      // 4. Seeded workspace reference documents (`file-seed-*` or legacy unhydrated vault rows)
      if (String(file.id || '').startsWith('file-seed-') || (!file.url && !file.public_id)) {
        const synthesized = buildSeededFileBuffer(file);
        return sendBuffer(synthesized.buffer, synthesized.mimeType);
      }

      return sendJson(res, 404, { error: 'File content not available.' });
    },

    /** POST /api/files/:id/move */
    async moveFileApi(req, res, fileId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      if (!getUserFile(user.id, fileId)) {
        await hydrateUserFilesAndFoldersFromConvex(user.id);
      }
      const result = moveUserFile(user.id, fileId, body.folderId || null);
      if (result?._convexSyncPromise) await result._convexSyncPromise;
      return sendJson(res, 200, { success: true, ...result });
    },

    /** DELETE /api/files/:id or POST /api/files/:id/delete */
    async deleteFileApi(req, res, fileIdArg) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const id = fileIdArg || (req.params && req.params.id) || (req.url.match(/\/api\/files\/([^/?]+)/) || [])[1];
      if (!getUserFile(user.id, id)) {
        await hydrateUserFilesAndFoldersFromConvex(user.id);
      }
      const row = deleteUserFile(user.id, id);
      if (!row) return sendJson(res, 404, { error: 'File not found.' });
      if (row?._convexSyncPromise) await row._convexSyncPromise;
      try {
        if (row.publicId && !String(row.publicId).startsWith('convex:')) {
          const creds = parseCloudinaryUrl(config.cloudinary.url);
          if (creds) {
            const timestamp = Math.floor(Date.now() / 1000);
            const rt = ['image', 'video', 'raw'].includes(row.resourceType) ? row.resourceType : 'image';
            const signature = signCloudinary({ public_id: row.publicId, timestamp }, creds.apiSecret);
            const form = new URLSearchParams();
            form.set('public_id', row.publicId);
            form.set('timestamp', String(timestamp));
            form.set('api_key', creds.apiKey);
            form.set('signature', signature);
            await fetch(`https://api.cloudinary.com/v1_1/${creds.cloudName}/${rt}/destroy`, {
              method: 'POST',
              body: form
            });
          }
        }
      } catch {}
      return sendJson(res, 200, { success: true, ok: true, id: row.id, name: row.name });
    },

    /** GET /api/folders */
    async listFoldersApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      await hydrateUserFilesAndFoldersFromConvex(user.id);
      return sendJson(res, 200, { success: true, folders: listUserFolders(user.id) });
    },

    /** POST /api/folders */
    async saveFolderApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const wsRole = getEffectiveWorkspaceRole(user);
      if (!capabilitiesForRole(wsRole).canManageAdminFolders) {
        return sendJson(res, 403, { error: 'Only workspace Owners and Admins can manage folders.' });
      }
      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      try {
        const folder = saveUserFolder(user.id, {
          key: body.key,
          name: body.name,
          parentId: body.parentId || null
        });
        if (folder?._convexSyncPromise) await folder._convexSyncPromise;
        return sendJson(res, 200, { success: true, folder });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** POST /api/folders/:key/delete */
    async deleteFolderApi(req, res, key) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const wsRole = getEffectiveWorkspaceRole(user);
      if (!capabilitiesForRole(wsRole).canManageAdminFolders) {
        return sendJson(res, 403, { error: 'Only workspace Owners and Admins can delete folders.' });
      }
      const result = deleteUserFolder(user.id, key);
      if (result?._convexSyncPromise) await result._convexSyncPromise;
      return sendJson(res, 200, { success: true, ...result });
    },

    /** GET /api/files/order?folderId=... */
    async getFileOrderApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const urlObj = new URL(req.url, 'http://localhost');
      const folderId = urlObj.searchParams.get('folderId') || 'root';
      await hydrateUserFileOrderFromConvex(user.id, folderId);
      const order = getUserFileOrder(user.id, folderId);
      return sendJson(res, 200, { success: true, folderId, order });
    },

    /** PUT /api/files/order */
    async saveFileOrderApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      const folderId = String(body.folderId || 'root').trim() || 'root';
      const order = saveUserFileOrder(user.id, folderId, body.order || {});
      if (order?._convexSyncPromise) await order._convexSyncPromise;
      return sendJson(res, 200, { success: true, folderId, order });
    },

    /** GET /api/preferences */
    async getPreferencesApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      await hydrateUserPreferencesFromConvex(user.id);
      const preferences = getUserPreferences(user.id);
      return sendJson(res, 200, { success: true, preferences });
    },

    /** PATCH /api/preferences (and PUT /api/preferences) */
    async savePreferencesApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      const preferences = saveUserPreferences(user.id, body);
      if (preferences?._convexSyncPromise) await preferences._convexSyncPromise;
      return sendJson(res, 200, { success: true, preferences });
    },
    /** GET /api/quotation */
    async getQuotationApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const saved = await getUserQuotation(user.id);
        return sendJson(res, 200, { success: true, quotation: saved ? saved.data : null, updatedAt: saved ? saved.updatedAt : null });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message || 'Failed to load quotation.' });
      }
    },

    /** PUT /api/quotation */
    async saveQuotationApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      try {
        const result = await saveUserQuotation(user.id, body && body.quotation);
        const q = body && body.quotation ? body.quotation : {};
        recordActivity({
          req,
          actor: user,
          actionType: 'Updated',
          description: `Saved Quotation ${q.qno ? `#${q.qno}` : ''}${q.toOrg || q.toName ? ` for ${q.toOrg || q.toName}` : ''}`.trim(),
          target: { name: q.qno ? `Quotation #${q.qno}` : 'Quotation', link: '/dashboard/quotation/', id: q.qno || 'quotation' },
          after: { qno: q.qno || '', client: q.toOrg || q.toName || '', lineItems: Array.isArray(q.rows) ? q.rows.length : 0 }
        });
        triggerAutomaticBackup({ entityType: 'quotations', userId: user.id });
        return sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** POST /api/quotation/logo - Upload quotation logo image to Convex Cloud Storage (<= 5MB) */
    async uploadQuotationLogoApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });

      const rawContentType = (req.headers['content-type'] || '').toLowerCase();
      const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml'];
      const mimeType = rawContentType.split(';')[0].trim();
      if (!ALLOWED_IMAGE_TYPES.includes(mimeType)) {
        return sendJson(res, 400, {
          error: 'Invalid file format. Please upload a PNG, JPG, WebP, GIF, or SVG image.'
        });
      }

      let buffer;
      try {
        buffer = await readBuffer(req, 5 * 1024 * 1024);
      } catch (err) {
        return sendJson(res, err.status || 400, {
          error: err.message || 'File size exceeds 5MB limit. Please upload an image 5MB or below.'
        });
      }

      if (!buffer || buffer.length === 0) {
        return sendJson(res, 400, { error: 'No image data provided.' });
      }

      if (buffer.length > 5 * 1024 * 1024) {
        return sendJson(res, 413, {
          error: 'File size exceeds the 5MB limit. Please upload an image 5MB or below.'
        });
      }

      try {
        const { storageId, url } = await uploadBufferToConvex(buffer, mimeType, user.id);
        return sendJson(res, 200, {
          ok: true,
          logoUrl: url || '',
          storageId: storageId || '',
          message: 'Quotation logo uploaded to Convex.'
        });
      } catch (err) {
        return sendJson(res, 502, {
          error: 'Failed to upload logo to Convex: ' + (err.message || 'Unknown error')
        });
      }
    },

    /** GET /api/invoice */
    async getInvoiceApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const saved = await getUserInvoice(user.id);
        return sendJson(res, 200, { success: true, invoice: saved ? saved.data : null, updatedAt: saved ? saved.updatedAt : null });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message || 'Failed to load invoice.' });
      }
    },

    /** PUT /api/invoice */
    async saveInvoiceApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      try {
        const result = await saveUserInvoice(user.id, body && body.invoice);
        const inv = body && body.invoice ? body.invoice : {};
        recordActivity({
          req,
          actor: user,
          actionType: 'Updated',
          description: `Saved Invoice ${inv.qno ? `#${inv.qno}` : ''}${inv.toOrg || inv.toName ? ` for ${inv.toOrg || inv.toName}` : ''}`.trim(),
          target: { name: inv.qno ? `Invoice #${inv.qno}` : 'Invoice', link: '/dashboard/invoice/', id: inv.qno || 'invoice' },
          after: { qno: inv.qno || '', client: inv.toOrg || inv.toName || '', lineItems: Array.isArray(inv.rows) ? inv.rows.length : 0 }
        });
        triggerAutomaticBackup({ entityType: 'invoices', userId: user.id });
        return sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** POST /api/invoice/logo - Upload invoice logo image to Convex Cloud Storage (<= 5MB) */
    async uploadInvoiceLogoApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });

      const rawContentType = (req.headers['content-type'] || '').toLowerCase();
      const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml'];
      const mimeType = rawContentType.split(';')[0].trim();
      if (!ALLOWED_IMAGE_TYPES.includes(mimeType)) {
        return sendJson(res, 400, {
          error: 'Invalid file format. Please upload a PNG, JPG, WebP, GIF, or SVG image.'
        });
      }

      let buffer;
      try {
        buffer = await readBuffer(req, 5 * 1024 * 1024);
      } catch (err) {
        return sendJson(res, err.status || 400, {
          error: err.message || 'File size exceeds 5MB limit. Please upload an image 5MB or below.'
        });
      }

      if (!buffer || buffer.length === 0) {
        return sendJson(res, 400, { error: 'No image data provided.' });
      }

      if (buffer.length > 5 * 1024 * 1024) {
        return sendJson(res, 413, {
          error: 'File size exceeds the 5MB limit. Please upload an image 5MB or below.'
        });
      }

      try {
        const { storageId, url } = await uploadBufferToConvex(buffer, mimeType, user.id);
        return sendJson(res, 200, {
          ok: true,
          logoUrl: url || '',
          storageId: storageId || '',
          message: 'Invoice logo uploaded to Convex.'
        });
      } catch (err) {
        return sendJson(res, 502, {
          error: 'Failed to upload logo to Convex: ' + (err.message || 'Unknown error')
        });
      }
    },

    /** GET /api/receipt */
    async getReceiptApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const saved = await getUserReceipt(user.id);
        return sendJson(res, 200, { success: true, receipt: saved ? saved.data : null, updatedAt: saved ? saved.updatedAt : null });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message || 'Failed to load receipt.' });
      }
    },

    /** PUT /api/receipt */
    async saveReceiptApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      try {
        const result = await saveUserReceipt(user.id, body && body.receipt);
        const rcp = body && body.receipt ? body.receipt : {};
        recordActivity({
          req,
          actor: user,
          actionType: 'Updated',
          description: `Saved Receipt ${rcp.qno ? `#${rcp.qno}` : ''}${rcp.toOrg || rcp.toName ? ` for ${rcp.toOrg || rcp.toName}` : ''}`.trim(),
          target: { name: rcp.qno ? `Receipt #${rcp.qno}` : 'Receipt', link: '/dashboard/receipt/', id: rcp.qno || 'receipt' },
          after: { qno: rcp.qno || '', client: rcp.toOrg || rcp.toName || '', lineItems: Array.isArray(rcp.items) ? rcp.items.length : 0 }
        });
        triggerAutomaticBackup({ entityType: 'receipts', userId: user.id });
        return sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** POST /api/receipt/logo - Upload receipt logo image to Convex Cloud Storage (<= 5MB) */
    async uploadReceiptLogoApi(req, res) {
      return this.uploadInvoiceLogoApi(req, res);
    },

    /** GET /api/notepad */
    async getNotepadApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const saved = await getUserNotepad(user.id);
        return sendJson(res, 200, { success: true, notes: saved ? saved.notes : [], updatedAt: saved ? saved.updatedAt : null });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message || 'Failed to load notes.' });
      }
    },

    /** PUT /api/notepad */
    async saveNotepadApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req, 4 * 1024 * 1024);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      try {
        const result = await saveUserNotepad(user.id, body && body.notes);
        triggerAutomaticBackup({ entityType: 'notepads', userId: user.id });
        return sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** GET /api/todos */
    async listTodosApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const data = await listUserTodos(user.id);
        return sendJson(res, 200, { success: true, ...data });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message || 'Failed to load tasks.' });
      }
    },

    /** POST /api/todos */
    async createTodoApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const result = await createUserTodo(user.id, body || {});
        return sendJson(res, 201, { success: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** PATCH /api/todos/:id */
    async updateTodoApi(req, res, todoId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const result = await updateUserTodo(user.id, todoId, body || {});
        return sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** POST /api/todos/:id/toggle */
    async toggleTodoApi(req, res, todoId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const result = await toggleUserTodo(user.id, todoId, body || {});
        return sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** DELETE /api/todos/:id */
    async deleteTodoApi(req, res, todoId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const result = await deleteUserTodo(user.id, todoId);
        return sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** POST /api/todos/clear-completed */
    async clearCompletedTodosApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const result = await clearCompletedUserTodos(user.id);
        return sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message });
      }
    },

    /** POST /api/todos/reorder */
    async reorderTodosApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const result = await reorderUserTodos(user.id, body && body.orderedIds);
        return sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** PUT /api/todos/settings */
    async saveTodoSettingsApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const result = await saveUserTodoSettings(user.id, body || {});
        return sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** GET /api/knowledge */
    async getKnowledgeHubApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        await hydrateEcosystemFromConvex(user.id);
        let saved = getUserKnowledgeHub(user.id);
        if (!config.isTest) {
          const remote = await getKnowledgeHubFromConvex(user.id);
          if (remote && remote.state && (!saved || Number(remote.updatedAt || 0) >= Number(saved.updatedAt || 0))) {
            db.prepare(`
              INSERT INTO knowledge_hub (user_id, state_json, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(user_id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at
            `).run(user.id, JSON.stringify(remote.state), Number(remote.updatedAt || Date.now()));
            saved = remote;
          }
        }
        const ecosystem = getKnowledgeEcosystemSnapshot(user.id);
        return sendJson(res, 200, {
          success: true,
          state: saved ? saved.state : null,
          updatedAt: saved ? saved.updatedAt : null,
          ecosystem
        });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message || 'Failed to load Knowledge Hub.' });
      }
    },

    /** PUT /api/knowledge */
    async saveKnowledgeHubApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req, 4 * 1024 * 1024);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      try {
        const result = saveUserKnowledgeHub(user.id, body && body.state);
        const convexRes = await syncKnowledgeHubToConvex(user.id, body && body.state, result.updatedAt);
        triggerAutomaticBackup({ entityType: 'knowledge', userId: user.id });
        return sendJson(res, 200, { success: true, ...result, convexSynced: Boolean(convexRes) });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** GET /api/os */
    async getOsWorkspaceApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        await hydrateEcosystemFromConvex(user.id);
        let saved = getUserOsWorkspace(user.id);
        if (!config.isTest) {
          const remote = await getOsWorkspaceFromConvex(user.id);
          if (remote && remote.state && (!saved || Number(remote.updatedAt || 0) >= Number(saved.updatedAt || 0))) {
            db.prepare(`
              INSERT INTO os_workspace (user_id, state_json, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(user_id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at
            `).run(user.id, JSON.stringify(remote.state), Number(remote.updatedAt || Date.now()));
            saved = remote;
          }
        }
        const ecosystem = getKnowledgeEcosystemSnapshot(user.id);
        const knowledge = getUserKnowledgeHub(user.id);
        return sendJson(res, 200, {
          success: true,
          state: saved ? saved.state : null,
          updatedAt: saved ? saved.updatedAt : null,
          ecosystem,
          knowledgeSummary: knowledge && knowledge.state ? {
            objectsCount: Array.isArray(knowledge.state.objects) ? knowledge.state.objects.length : 0,
            decisionsCount: Array.isArray(knowledge.state.decisions) ? knowledge.state.decisions.length : 0,
            sopsCount: Array.isArray(knowledge.state.sops) ? knowledge.state.sops.length : 0
          } : null
        });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message || 'Failed to load Organisational OS.' });
      }
    },

    /** PUT /api/os */
    async saveOsWorkspaceApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req, 4 * 1024 * 1024);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      try {
        const result = saveUserOsWorkspace(user.id, body && body.state);
        const convexRes = await syncOsWorkspaceToConvex(user.id, body && body.state, result.updatedAt);
        triggerAutomaticBackup({ entityType: 'os', userId: user.id });
        return sendJson(res, 200, { success: true, ...result, convexSynced: Boolean(convexRes) });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** GET /api/leaf — Load Leaf workspace (Convex authoritative -> SQLite/Redis fallback) */
    async getLeafApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const cacheKey = `leaf:${user.id}`;
        let saved = await getLeafFromConvex(user.id);
        if (!saved) {
          const localLeaf = db.prepare('SELECT workspace_json FROM user_leaf_workspaces WHERE user_id = ?').get(user.id);
          if (localLeaf && localLeaf.workspace_json) {
            try { saved = JSON.parse(localLeaf.workspace_json); } catch {}
          }
        }
        if (!saved) {
          const cached = await cacheGet(cacheKey);
          if (cached && cached.workspace) saved = cached.workspace;
        }
        if (saved) {
          db.prepare('INSERT OR REPLACE INTO user_leaf_workspaces (user_id, workspace_json, updated_at) VALUES (?, ?, ?)').run(
            user.id,
            JSON.stringify(saved),
            Number(saved.updatedAt || Date.now())
          );
          cacheSet(cacheKey, { workspace: saved }, 120).catch(() => {});
          indexLeafPagesInRedis(user.id, saved.pages).catch(() => {});
        }
        return sendJson(res, 200, { ok: true, workspace: saved || null, source: 'convex' });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message || 'Failed to load Leaf workspace.' });
      }
    },

    /** PUT /api/leaf — Save Leaf workspace to Convex + refresh Redis cache & search index */
    async saveLeafApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req, 6 * 1024 * 1024);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      if (!body || typeof body.spaces !== 'object' || typeof body.pages !== 'object') {
        return sendJson(res, 400, { error: 'spaces and pages objects are required.' });
      }
      try {
        const expectedUpdatedAt = Number(body.expectedUpdatedAt || 0);
        if (expectedUpdatedAt > 0) {
          const localRow = db.prepare('SELECT workspace_json, updated_at FROM user_leaf_workspaces WHERE user_id = ?').get(user.id);
          const serverTs = Number((localRow && localRow.updated_at) || 0);
          if (serverTs > expectedUpdatedAt) {
            let remoteWs = null;
            try { remoteWs = localRow && localRow.workspace_json ? JSON.parse(localRow.workspace_json) : null; } catch {}
            return sendJson(res, 409, {
              error: 'A newer version of this Leaf workspace exists.',
              serverUpdatedAt: serverTs,
              workspace: remoteWs
            });
          }
        }
        const now = Date.now();
        const synced = await syncLeafToConvex(user.id, body, now);
        const workspace = { ...body, updatedAt: now };
        delete workspace.expectedUpdatedAt;
        db.prepare('INSERT OR REPLACE INTO user_leaf_workspaces (user_id, workspace_json, updated_at) VALUES (?, ?, ?)').run(
          user.id,
          JSON.stringify(workspace),
          now
        );
        cacheSet(`leaf:${user.id}`, { workspace }, 120).catch(() => {});
        indexLeafPagesInRedis(user.id, body.pages).catch(() => {});
        recordActivity({
          req,
          actor: user,
          actionType: 'Updated',
          description: `Saved Leaf workspace (${Object.keys(body.pages || {}).length} pages)`,
          target: { name: 'Leaf Workspace', link: '/dashboard/leaf/', id: 'leaf' },
          after: { spaces: Object.keys(body.spaces || {}).length, pages: Object.keys(body.pages || {}).length }
        });
        triggerAutomaticBackup({ entityType: 'leaf', userId: user.id });
        return sendJson(res, 200, { ok: true, updatedAt: now, convexSynced: Boolean(synced) });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message || 'Failed to save Leaf workspace.' });
      }
    },

    /** PATCH /api/leaf/page/:pageId — Targeted single-page save without re-uploading entire workspace */
    async patchLeafPageApi(req, res, pageId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const cleanPageId = String(pageId || '').trim();
      if (!cleanPageId || cleanPageId.length > 160) {
        return sendJson(res, 400, { error: 'Valid pageId is required.' });
      }
      let body;
      try {
        body = await readJson(req, 3 * 1024 * 1024);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      if (!body || !body.page || typeof body.page !== 'object') {
        return sendJson(res, 400, { error: 'page object is required.' });
      }
      try {
        const localRow = db.prepare('SELECT workspace_json, updated_at FROM user_leaf_workspaces WHERE user_id = ?').get(user.id);
        let existing = null;
        if (localRow && localRow.workspace_json) {
          try { existing = JSON.parse(localRow.workspace_json); } catch {}
        }
        if (!existing) {
          existing = await getLeafFromConvex(user.id);
        }
        if (!existing || typeof existing !== 'object' || typeof existing.pages !== 'object') {
          return sendJson(res, 404, { error: 'Leaf workspace not initialized.' });
        }

        const expectedUpdatedAt = Number(body.expectedUpdatedAt || 0);
        const serverTs = Number((localRow && localRow.updated_at) || existing.updatedAt || 0);
        if (expectedUpdatedAt > 0 && serverTs > expectedUpdatedAt) {
          return sendJson(res, 409, {
            error: 'A newer version of this Leaf workspace exists.',
            serverUpdatedAt: serverTs,
            workspace: existing
          });
        }

        const now = Date.now();
        const updatedPages = { ...(existing.pages || {}), [cleanPageId]: body.page };
        const workspace = {
          ...existing,
          pages: updatedPages,
          cur: body.cur || existing.cur,
          curSpace: body.curSpace || existing.curSpace,
          updatedAt: now
        };

        let synced = null;
        try {
          synced = await patchLeafPageInConvex(user.id, cleanPageId, body.page, {
            cur: workspace.cur,
            curSpace: workspace.curSpace,
            updatedAt: now
          });
        } catch {
          // Fall back to full workspace sync if Convex deployment does not yet have leaf:patchPage
          synced = await syncLeafToConvex(user.id, workspace, now);
        }

        db.prepare('INSERT OR REPLACE INTO user_leaf_workspaces (user_id, workspace_json, updated_at) VALUES (?, ?, ?)').run(
          user.id,
          JSON.stringify(workspace),
          now
        );
        cacheSet(`leaf:${user.id}`, { workspace }, 120).catch(() => {});
        indexLeafPagesInRedis(user.id, { [cleanPageId]: body.page }).catch(() => {});
        triggerAutomaticBackup({ entityType: 'leaf', userId: user.id });
        return sendJson(res, 200, { ok: true, pageId: cleanPageId, updatedAt: now, convexSynced: Boolean(synced) });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message || 'Failed to save Leaf page.' });
      }
    },

    /** POST /api/leaf/image — Upload embedded Leaf image to Convex Cloud Storage (<= 8MB) */
    async uploadLeafImageApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const rawContentType = (req.headers['content-type'] || '').toLowerCase();
      const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml'];
      const mimeType = rawContentType.split(';')[0].trim();
      if (!ALLOWED.includes(mimeType)) {
        return sendJson(res, 400, { error: 'Unsupported image format. Use PNG, JPG, WebP, GIF, or SVG.' });
      }
      let buffer;
      try {
        buffer = await readBuffer(req, 8 * 1024 * 1024);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message || 'Image exceeds 8MB limit.' });
      }
      if (!buffer || !buffer.length) {
        return sendJson(res, 400, { error: 'No image data provided.' });
      }
      try {
        const { storageId, url } = await uploadBufferToConvex(buffer, mimeType, user.id);
        return sendJson(res, 200, { ok: true, url: url || '', storageId: storageId || '' });
      } catch (err) {
        return sendJson(res, 502, { error: 'Failed to upload image to Convex: ' + (err.message || 'Unknown error') });
      }
    },

    /** GET /api/crm — Load CRM workspace (Convex authoritative -> SQLite/Redis fallback) */
    async getCrmApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const cacheKey = `crm:${user.id}`;
        let saved = await getCrmFromConvex(user.id);
        if (!saved) {
          const localCrm = db.prepare('SELECT data_json, updated_at FROM user_crm_workspaces WHERE user_id = ?').get(user.id);
          if (localCrm && localCrm.data_json) {
            try { saved = { data: JSON.parse(localCrm.data_json), updatedAt: localCrm.updated_at }; } catch {}
          }
        }
        if (!saved) {
          const cached = await cacheGet(cacheKey);
          if (cached && cached.data) saved = { data: cached.data, updatedAt: cached.updatedAt };
        }
        if (saved && saved.data) {
          db.prepare('INSERT OR REPLACE INTO user_crm_workspaces (user_id, data_json, updated_at) VALUES (?, ?, ?)').run(
            user.id,
            JSON.stringify(saved.data),
            Number(saved.updatedAt || Date.now())
          );
          cacheSet(cacheKey, { data: saved.data, updatedAt: saved.updatedAt }, 120).catch(() => {});
          indexCrmContactsInRedis(user.id, saved.data.contacts).catch(() => {});
        }
        return sendJson(res, 200, { ok: true, data: saved ? saved.data : null, updatedAt: saved ? saved.updatedAt : null, source: 'convex' });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message || 'Failed to load CRM data.' });
      }
    },

    /** PUT /api/crm — Save CRM workspace to Convex + refresh Redis cache & RediSearch contacts */
    async saveCrmApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req, 6 * 1024 * 1024);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      if (!body || typeof body.data !== 'object') {
        return sendJson(res, 400, { error: 'CRM data object is required.' });
      }
      try {
        const now = Number(body.updatedAt) || Date.now();
        const synced = await syncCrmToConvex(user.id, body.data, now);
        db.prepare('INSERT OR REPLACE INTO user_crm_workspaces (user_id, data_json, updated_at) VALUES (?, ?, ?)').run(
          user.id,
          JSON.stringify(body.data),
          now
        );
        cacheSet(`crm:${user.id}`, { data: body.data, updatedAt: now }, 120).catch(() => {});
        indexCrmContactsInRedis(user.id, body.data.contacts).catch(() => {});
        recordActivity({
          req,
          actor: user,
          actionType: 'Updated',
          description: `Synced CRM workspace (${Array.isArray(body.data.contacts) ? body.data.contacts.length : 0} contacts, ${Array.isArray(body.data.deals) ? body.data.deals.length : 0} deals)`,
          target: { name: 'CRM Workspace', link: '/dashboard/crm/', id: 'crm' },
          after: {
            contacts: Array.isArray(body.data.contacts) ? body.data.contacts.length : 0,
            deals: Array.isArray(body.data.deals) ? body.data.deals.length : 0,
            tasks: Array.isArray(body.data.tasks) ? body.data.tasks.length : 0
          }
        });
        triggerAutomaticBackup({ entityType: 'crm', userId: user.id });
        return sendJson(res, 200, { ok: true, updatedAt: now, convexSynced: Boolean(synced) });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message || 'Failed to save CRM data.' });
      }
    },

    /** POST /api/leads — Persist marketing / enterprise contact form leads to Convex */
    async createLeadApi(req, res) {
      if (!guard(req, res, 'leads')) return;
      let body;
      try {
        body = await readJson(req, 64 * 1024);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      const email = String(body?.email || '').trim().toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        return sendJson(res, 400, { error: 'Please enter a valid email address.' });
      }
      try {
        const saved = await createLeadInConvex({
          source: body?.source === 'enterprise_contact' ? 'enterprise_contact' : 'hero',
          email,
          name: body?.name,
          company: body?.company,
          teamSize: body?.teamSize,
          message: body?.message
        });
        return sendJson(res, 201, { ok: true, convexSynced: Boolean(saved) });
      } catch (err) {
        return sendJson(res, 500, { error: err.message || 'Failed to save inquiry.' });
      }
    },

    /** POST /api/documents/generate — AI-powered document & slide synthesis */
    async generateDocumentApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });

      let body;
      try {
        body = await readJson(req, 256 * 1024);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }

      const docType = String(body.type || 'Project Charter').trim();
      const sourceCategory = String(body.source || '').trim();
      const sourceLabel = String(body.sourceLabel || 'Projects').trim();
      const rawSourceItems = Array.isArray(body.sourceItems) && body.sourceItems.length
        ? body.sourceItems
        : (Array.isArray(body.items) ? body.items : []);
      const items = rawSourceItems
        .map((x) => (typeof x === 'object' && x ? String(x.title || x.label || x.id || '').trim() : String(x || '').trim()))
        .filter(Boolean);
      const audience = String(body.audience || 'Executive team').trim();
      const length = Math.max(1, Math.min(3, Number(body.length || 2)));
      const notes = String(body.notes || '').trim();
      const clientContext = String(body.sourceContext || '').trim();
      const requestedTitle = String(body.title || '').trim();
      const defaultSections = Array.isArray(body.defaultSections) && body.defaultSections.length
        ? body.defaultSections.map((s) => String(s))
        : ['Executive Summary', 'Context & Scope', 'Strategy & Plan', 'Risks & Mitigation', 'Next Steps'];

      if (!rawSourceItems.length && !notes && !clientContext) {
        return sendJson(res, 400, {
          error: 'Please select at least one item from the source list (or provide instructions in Notes) before generating.'
        });
      }

      const reqStartedAt = Date.now();
      const maxWallMs = process.env.VERCEL ? 25000 : 50000;

      if (rawSourceItems.length) {
        const requestedBoardIds = rawSourceItems
          .map((x) => {
            if (!x || typeof x !== 'object') return '';
            if (x.boardId) return String(x.boardId).trim();
            const idStr = String(x.id || '').trim();
            if (idStr.startsWith('doc:')) return idStr.split(':')[1] || '';
            if (idStr.startsWith('ECO-BRD-')) return idStr.slice('ECO-BRD-'.length);
            return idStr;
          })
          .filter(Boolean);
        await hydrateEcosystemFromConvex(user.id, requestedBoardIds, {
          onlySpecific: requestedBoardIds.length > 0,
          maxWaitMs: 5000
        });
      }

      const sourceCtx = rawSourceItems.length
        ? getDocumentSourceContext(user.id, sourceCategory, rawSourceItems)
        : { items: [], missingOrEmptyTitles: [], combinedContext: '' };

      const primaryContext = [sourceCtx.combinedContext, clientContext].filter(Boolean).join('\n\n').trim();

      if (rawSourceItems.length && !primaryContext) {
        const missingList = sourceCtx.missingOrEmptyTitles.length
          ? sourceCtx.missingOrEmptyTitles.join(', ')
          : items.join(', ');
        return sendJson(res, 422, {
          error: `The selected source item (${missingList}) could not be loaded or contains no content yet. Add notes, cards, or tasks to it first, or select a different item.`
        });
      }

      const srcDisplay = items.length ? items.join(', ') : sourceLabel;
      const fallbackTitle = requestedTitle || `${docType}: ${items[0] || sourceLabel}`;

      const contextSnippets = primaryContext
        .split(/\r?\n/)
        .map((l) => l.replace(/^\s*-\s*/, '').trim())
        .filter((l) => l && !/^===/.test(l) && !/^Workspace Title:/i.test(l))
        .slice(0, 18);

      const buildFallback = () => ({
        title: fallbackTitle,
        aiProvider: 'local-engine',
        sections: defaultSections.map((h, idx) => {
          const snippet = contextSnippets[idx % Math.max(1, contextSnippets.length)] || srcDisplay;
          const paragraphs = [
            `Grounded in ${srcDisplay} (${sourceLabel}): ${snippet}. Written for ${audience.toLowerCase()} as part of ${h.toLowerCase()}.`
          ];
          if (length >= 2) {
            paragraphs.push(notes
              ? `Key operational focus: ${notes}`
              : `Additional context from ${srcDisplay}: ${contextSnippets.slice(0, 3).join('; ') || snippet}.`);
          }
          if (length >= 3) {
            paragraphs.push(`Cross-functional dependencies and governance reviews ensure ${srcDisplay} meets target quality, timeline, and compliance standards.`);
          }
          return {
            heading: h,
            kicker: `SECTION ${String(idx + 1).padStart(2, '0')}`,
            paragraphs,
            bullets: contextSnippets.length
              ? contextSnippets.slice(idx * 2, idx * 2 + 3).concat(contextSnippets.slice(0, 3)).slice(0, 3)
              : [
                  `Primary objective for ${h.toLowerCase()} grounded in ${items[0] || sourceLabel}`,
                  `Assigned owner and review checkpoint for ${audience.toLowerCase()}`,
                  `Key risk mitigation and measurable success indicator`
                ],
            speakerNotes: `Present ${h} to ${audience}: highlight ${snippet}.`
          };
        })
      });

      if (!hasAnyAiProvider()) {
        return sendJson(res, 200, { success: true, document: buildFallback() });
      }

      const parseAiDocumentResponse = (raw) => {
        if (!raw || typeof raw !== 'string') return null;
        let text = raw
          .replace(/<think>[\s\S]*?<\/think>/gi, '')
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```\s*$/i, '')
          .trim();

        const tryParse = (candidate) => {
          if (!candidate) return null;
          try {
            const p = JSON.parse(candidate);
            if (p && Array.isArray(p.sections) && p.sections.length) return p;
          } catch {}
          // Repair common LLM JSON glitches: trailing commas and unescaped control chars inside strings
          try {
            let fixed = candidate.replace(/,\s*([}\]])/g, '$1');
            // Escape raw newlines/tabs inside JSON string literals
            let inStr = false;
            let escNext = false;
            let rebuilt = '';
            for (let i = 0; i < fixed.length; i += 1) {
              const ch = fixed[i];
              if (escNext) {
                rebuilt += ch;
                escNext = false;
                continue;
              }
              if (ch === '\\') {
                rebuilt += ch;
                escNext = true;
                continue;
              }
              if (ch === '"') {
                inStr = !inStr;
                rebuilt += ch;
                continue;
              }
              if (inStr && ch === '\n') {
                rebuilt += '\\n';
                continue;
              }
              if (inStr && ch === '\r') {
                continue;
              }
              if (inStr && ch === '\t') {
                rebuilt += ' ';
                continue;
              }
              rebuilt += ch;
            }
            const p2 = JSON.parse(rebuilt);
            if (p2 && Array.isArray(p2.sections) && p2.sections.length) return p2;
          } catch {}
          return null;
        };

        // 1. Direct parse
        let parsed = tryParse(text);
        if (parsed) return parsed;

        // 2. Find JSON object containing "sections"
        const secIdx = text.indexOf('"sections"');
        if (secIdx !== -1) {
          const startIdx = text.lastIndexOf('{', secIdx);
          const endIdx = text.lastIndexOf('}');
          if (startIdx !== -1 && endIdx > startIdx) {
            parsed = tryParse(text.slice(startIdx, endIdx + 1));
            if (parsed) return parsed;
          }
        }

        // 3. Outermost braces fallback
        const firstBrace = text.indexOf('{');
        const lastBrace = text.lastIndexOf('}');
        if (firstBrace !== -1 && lastBrace > firstBrace) {
          parsed = tryParse(text.slice(firstBrace, lastBrace + 1));
          if (parsed) return parsed;
        }

        // 4. Fallback: extract markdown headings if model returned markdown instead of JSON
        const mdBlocks = text.split(/\n(?=#{1,3}\s+)/).map((b) => b.trim()).filter(Boolean);
        if (mdBlocks.length >= 2 && /^#{1,3}\s+/.test(mdBlocks[0])) {
          const mdSections = [];
          let mdTitle = fallbackTitle;
          for (const block of mdBlocks) {
            const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
            const hMatch = lines[0].match(/^(#{1,3})\s+(.+)/);
            if (!hMatch) continue;
            if (hMatch[1] === '#' && mdSections.length === 0) {
              mdTitle = hMatch[2].replace(/\*\*/g, '').trim();
              continue;
            }
            const heading = hMatch[2].replace(/\*\*/g, '').trim();
            const paragraphs = [];
            const bullets = [];
            for (const ln of lines.slice(1)) {
              if (/^[-*•]\s+/.test(ln)) bullets.push(ln.replace(/^[-*•]\s+/, '').trim());
              else paragraphs.push(ln.replace(/\*\*/g, '').trim());
            }
            if (paragraphs.length || bullets.length) {
              mdSections.push({
                heading,
                kicker: `SECTION ${String(mdSections.length + 1).padStart(2, '0')}`,
                paragraphs: paragraphs.slice(0, 3),
                bullets: bullets.slice(0, 5),
                speakerNotes: `Present ${heading} to ${audience}.`
              });
            }
          }
          if (mdSections.length) return { title: mdTitle, sections: mdSections };
        }

        return null;
      };

      const systemPrompt = [
        'You are a Principal Enterprise Document & Presentation Architect for QuantalFlow.',
        'Generate a crisp, boardroom-ready business document that exports cleanly to PDF, DOCX, PPTX, HTML, and Markdown.',
        'CRITICAL GROUNDING RULE: You MUST strictly rely on, reference, and synthesize the actual facts, ideas, numbers, examples, sticky notes, nodes, tasks, decisions, and content inside the SOURCE CONTENT provided in the user prompt.',
        'Do NOT invent unrelated topics, generic business platitudes, or placeholder text. Every section must directly reflect and cite the specific items from the SOURCE CONTENT.',
        'Return ONLY valid, strictly escaped JSON with no markdown code fences and no commentary before or after:',
        '{"title":"string","sections":[{"heading":"string","kicker":"SHORT UPPERCASE EYEBROW","paragraphs":["1-2 concise executive paragraphs"],"bullets":["3-4 concrete, scannable takeaways"],"speakerNotes":"1-2 sentence presenter note for PPTX slides"}]}',
        `Use these exact section headings: ${defaultSections.join(', ')}.`,
        'Inside JSON strings, never use unescaped double quotes or raw line breaks.'
      ].join('\n');

      const userPrompt = [
        `Document Type: ${docType}`,
        `Title preference: ${requestedTitle || `Create a strong executive title grounded in "${items[0] || sourceLabel}"`}`,
        `Source Category: ${sourceLabel}`,
        `Selected Source Item(s): ${srcDisplay}`,
        `Audience: ${audience}`,
        `Detail Level: ${length === 1 ? 'Brief (1 paragraph + 3 concise bullets per section)' : length === 3 ? 'Detailed (2-3 rich paragraphs + 4 bullets per section)' : 'Standard (1-2 sharp paragraphs + 3-4 bullets per section)'}`,
        notes ? `Additional Instructions: ${notes}` : '',
        primaryContext ? `\nSOURCE CONTENT (PRIMARY GROUNDING DATA — SYNTHESIZE STRICTLY FROM THIS):\n${primaryContext.slice(0, 18000)}` : ''
      ].filter(Boolean).join('\n');

      let lastAiError = '';
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const remainingMs = maxWallMs - (Date.now() - reqStartedAt);
        if (attempt > 0 && remainingMs < 7000) break;
        try {
          const ai = await callAiRouter({
            systemPrompt,
            userContent: attempt === 0
              ? userPrompt
              : `${userPrompt}\n\nIMPORTANT: Return ONLY valid JSON matching {"title":"...","sections":[...]}.`,
            temperature: attempt === 0 ? 0.35 : 0.2,
            maxTokens: 2800,
            timeoutMs: Math.min(16000, Math.max(5000, remainingMs - 1000)),
            totalBudgetMs: Math.max(6000, remainingMs - 1000)
          });

          const parsed = ai && ai.content ? parseAiDocumentResponse(ai.content) : null;
          if (parsed && Array.isArray(parsed.sections) && parsed.sections.length) {
            return sendJson(res, 200, {
              success: true,
              document: {
                title: String(parsed.title || fallbackTitle).trim(),
                aiProvider: ai.label,
                sections: parsed.sections.map((s, idx) => ({
                  heading: String(s.heading || defaultSections[idx] || `Section ${idx + 1}`).trim(),
                  kicker: String(s.kicker || `SECTION ${String(idx + 1).padStart(2, '0')}`).trim(),
                  paragraphs: Array.isArray(s.paragraphs) ? s.paragraphs.map((p) => String(p).trim()).filter(Boolean) : [],
                  bullets: Array.isArray(s.bullets) ? s.bullets.map((b) => String(b).trim()).filter(Boolean) : [],
                  speakerNotes: String(s.speakerNotes || '').trim()
                }))
              }
            });
          }
          lastAiError = `Unparseable AI response from ${ai ? ai.label : 'provider'}`;
          console.warn(`[documents/generate] Attempt ${attempt + 1} returned unparseable output from ${ai ? ai.label : 'unknown'}`);
        } catch (err) {
          lastAiError = err.message || 'AI provider error';
          console.warn(`[documents/generate] Attempt ${attempt + 1} error:`, err.message);
        }
      }

      return sendJson(res, 200, {
        success: true,
        aiWarning: lastAiError || 'AI providers unavailable — configure OPENROUTER_API_KEY or DEEPSEEK_API_KEY in deployment environment.',
        document: buildFallback()
      });
    },

    /** POST /api/documents/ai-edit — AI inline rewrite (Shorten / Expand / Grammar) */
    async aiEditDocumentApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });

      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }

      const action = String(body.action || 'Fix grammar').trim();
      const title = String(body.title || 'Document').trim();
      const html = String(body.html || '').trim();
      if (!html) return sendJson(res, 400, { error: 'Document content is empty.' });

      if (hasAnyAiProvider()) {
        try {
          const ai = await callAiRouter({
            systemPrompt: 'You are an executive editor. Transform the provided HTML document according to the instruction while preserving clean <h2>, <p>, <ul>, <li> structure. Output ONLY the updated inner HTML with no markdown fences or outer <html> tags.',
            userContent: `Instruction: ${action}\nDocument Title: ${title}\n\nHTML:\n${html.slice(0, 12000)}`,
            temperature: 0.4,
            maxTokens: 2000
          });
          if (ai && ai.content) {
            const out = ai.content
              .replace(/^```html?\s*/i, '')
              .replace(/\s*```$/i, '')
              .trim();
            if (out && out.includes('<')) {
              return sendJson(res, 200, { success: true, html: out, aiProvider: ai.label });
            }
          }
        } catch {}
      }

      // Deterministic local refinement fallback
      const norm = normalizeDocumentPayload({ title, html });
      const refined = norm.sections.map((s) => {
        let paras = s.paragraphs.slice();
        let bullets = s.bullets.slice();
        if (/short/i.test(action)) {
          paras = paras.slice(0, 1).map((p) => p.split(/(?<=[.!?])\s+/).slice(0, 2).join(' '));
          bullets = bullets.slice(0, 3);
        } else if (/expand/i.test(action)) {
          paras.push(`Additional operational detail for ${s.heading.toLowerCase()}: confirm milestone owners, governance sign-off criteria, and measurable KPI targets.`);
          if (!bullets.length) bullets.push(`Key deliverable for ${s.heading}`, 'Owner & target date', 'Success metric');
        } else {
          paras = paras.map((p) => p.replace(/\s+/g, ' ').trim().replace(/^[a-z]/, (c) => c.toUpperCase()));
        }
        return `<h2>${s.heading}</h2>` +
          paras.map((p) => `<p>${p}</p>`).join('') +
          (bullets.length ? `<ul>${bullets.map((b) => `<li>${b}</li>`).join('')}</ul>` : '');
      }).join('');

      return sendJson(res, 200, { success: true, html: refined, aiProvider: 'local-engine' });
    },

    /** POST /api/documents/export — Binary PPTX, DOCX, HTML, and Markdown generator */
    async exportDocumentApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });

      let body;
      try {
        body = await readJson(req, 2 * 1024 * 1024);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }

      const format = String(body.format || 'pptx').toLowerCase().trim();
      const doc = body.document || body;
      const safeName = String(doc.title || 'QuantalFlow_Document').replace(/[^\w-]+/g, '_').slice(0, 72) || 'QuantalFlow_Document';

      try {
        let buf;
        let mime;
        let ext;
        if (format === 'pptx') {
          buf = buildPptxBuffer(doc);
          mime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
          ext = 'pptx';
        } else if (format === 'docx') {
          buf = buildDocxBuffer(doc);
          mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
          ext = 'docx';
        } else if (format === 'html') {
          buf = Buffer.from(buildHtmlDocument(doc), 'utf8');
          mime = 'text/html; charset=utf-8';
          ext = 'html';
        } else if (format === 'md' || format === 'markdown') {
          buf = Buffer.from(buildMarkdownDocument(doc), 'utf8');
          mime = 'text/markdown; charset=utf-8';
          ext = 'md';
        } else {
          return sendJson(res, 400, { error: 'Unsupported export format.' });
        }

        res.writeHead(200, {
          'Content-Type': mime,
          'Content-Length': buf.length,
          'Content-Disposition': `attachment; filename="${safeName}.${ext}"`,
          'Cache-Control': 'no-store'
        });
        return res.end(buf);
      } catch (err) {
        console.error('[documents/export] failed:', err);
        return sendJson(res, 500, { error: 'Export failed: ' + (err.message || 'Unknown error') });
      }
    },

    /* ---------------- Workspace & Board Member Collaboration ---------------- */

    /** GET /api/workspace/members */
    async listWorkspaceMembersApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const data = listWorkspaceMembers(user.id);
        return sendJson(res, 200, { ok: true, ...data });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message });
      }
    },

    /** POST /api/workspace/invitations */
    async inviteWorkspaceMembersApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      try {
        const result = inviteWorkspaceMembers({
          actorUserId: user.id,
          emails: body.emails !== undefined ? body.emails : body.email,
          permission: body.permission || 'editor'
        });
        recordActivity({
          req,
          actor: user,
          actionType: 'Created',
          description: `Invited workspace member(s) as ${body.permission || 'editor'}`,
          target: { name: 'Team Members', link: '/dashboard/team/', id: 'workspace_members' },
          after: { emails: body.emails !== undefined ? body.emails : body.email, permission: body.permission || 'editor' }
        });
        return sendJson(res, 201, { ok: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** PATCH /api/workspace/members/:id */
    async updateWorkspaceMemberApi(req, res, memberId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      try {
        const result = updateWorkspaceMemberRole({
          actorUserId: user.id,
          memberId,
          permission: body.permission
        });
        recordActivity({
          req,
          actor: user,
          actionType: 'Status',
          description: `Changed workspace member #${memberId} role to ${body.permission}`,
          target: { name: 'Team Members', link: '/dashboard/team/', id: String(memberId) },
          after: { memberId, permission: body.permission }
        });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** DELETE /api/workspace/members/:id */
    async removeWorkspaceMemberApi(req, res, memberId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const result = removeWorkspaceMember({ actorUserId: user.id, memberId });
        recordActivity({
          req,
          actor: user,
          actionType: 'Deleted',
          description: `Removed workspace member #${memberId}`,
          target: { name: 'Team Members', link: '/dashboard/team/', id: String(memberId) },
          before: { memberId }
        });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /* ---------------- Immutable Read-Only Activity Log API ---------------- */

    /** GET /api/activity — Role-scoped, paginated, newest-first activity logs */
    async listActivityApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const wsRole = getEffectiveWorkspaceRole(user);
      const isAdmin = isActivityAdmin(user, wsRole);
      const data = queryActivityLogs({
        viewer: user,
        isAdmin,
        search: url.searchParams.get('q') || '',
        actionType: url.searchParams.get('actionType') || 'all',
        actorId: url.searchParams.get('actorId') || 'all',
        dateFrom: url.searchParams.get('from') || '',
        dateTo: url.searchParams.get('to') || '',
        page: url.searchParams.get('page') || 1,
        pageSize: url.searchParams.get('pageSize') || 20
      });
      return sendJson(res, 200, { ok: true, ...data });
    },

    /** GET /api/activity/export — Export filtered activity logs as CSV */
    async exportActivityCsvApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const wsRole = getEffectiveWorkspaceRole(user);
      const isAdmin = isActivityAdmin(user, wsRole);
      const csv = exportActivityLogsCsv({
        viewer: user,
        isAdmin,
        search: url.searchParams.get('q') || '',
        actionType: url.searchParams.get('actionType') || 'all',
        actorId: url.searchParams.get('actorId') || 'all',
        dateFrom: url.searchParams.get('from') || '',
        dateTo: url.searchParams.get('to') || ''
      });
      const stamp = new Date().toISOString().slice(0, 10);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="activity-log-${stamp}.csv"`,
        'Cache-Control': 'no-store'
      });
      res.end(csv);
    },

    /** GET /api/activity/:id — Fetch a single immutable activity log entry */
    async getActivityDetailApi(req, res, id) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const wsRole = getEffectiveWorkspaceRole(user);
      const isAdmin = isActivityAdmin(user, wsRole);
      const entry = getActivityLogById({ id, viewer: user, isAdmin });
      if (!entry) return sendJson(res, 404, { error: 'Activity log entry not found.' });
      return sendJson(res, 200, { ok: true, entry });
    },

    /* ---------------- Multi-Tenant Organisations API ---------------- */

    /** GET /api/orgs */
    async listOrgsApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      acceptPendingOrgInvitationsForUser(user);
      let ctx = getActiveOrgContext(user.id);
      if (!ctx.organizations.length && !config.isTest) {
        await hydrateOrgDirectoryFromConvex(user.id);
        ctx = getActiveOrgContext(user.id);
      }
      return sendJson(res, 200, {
        ok: true,
        ...ctx,
        roles: ORG_ROLES,
        orgTypes: ORG_TYPES,
        orgModules: ORG_MODULES,
        plans: BILLING_PLANS
      });
    },

    /** POST /api/orgs — Create Organisation (5-step onboarding / new org) */
    async createOrgApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const ctx = await createOrganization({
          owner: user,
          name: body.name,
          logoUrl: body.logoUrl || '',
          orgType: body.orgType || 'Business',
          industry: body.industry || '',
          country: body.country || '',
          timezone: body.timezone || 'UTC',
          teamSize: body.teamSize || '1-10',
          website: body.website || '',
          description: body.description || '',
          modules: body.modules,
          plan: body.plan || 'free',
          invites: body.invites || []
        });
        await markUserOnboardingComplete(user.id);
        recordActivity({
          req,
          actor: user,
          actionType: 'Created',
          description: `Created organisation "${ctx.activeOrg.name}" (${ctx.activeOrg.orgType})`,
          target: { name: ctx.activeOrg.name, link: '/dashboard/people/', id: ctx.activeOrg.id },
          after: { name: ctx.activeOrg.name, orgType: ctx.activeOrg.orgType, plan: ctx.activeOrg.plan }
        });
        triggerAutomaticBackup({ entityType: 'orgs', orgId: ctx.activeOrg.id, userId: user.id });
        return sendJson(res, 201, { ok: true, ...ctx });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** POST /api/orgs/switch — Switch active organisation without logging out */
    async switchOrgApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const ctx = switchActiveOrganization(user.id, body.orgId);
        recordActivity({
          req,
          actor: user,
          actionType: 'Status',
          description: `Switched active organisation to "${ctx.activeOrg.name}"`,
          target: { name: ctx.activeOrg.name, link: '/dashboard/people/', id: ctx.activeOrg.id }
        });
        return sendJson(res, 200, { ok: true, ...ctx });
      } catch (err) {
        return sendJson(res, err.status || 403, { error: err.message });
      }
    },

    /** PATCH /api/orgs/current — Update org profile, modules, billing plan, security */
    async updateCurrentOrgApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      if (ctx.permissions && !ctx.permissions.canEditContent) {
        return sendJson(res, 403, { error: 'Forbidden: edit permission required for this organisation action.' });
      }
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const updated = updateOrganization({ orgId: ctx.activeOrg.id, actor: user, patch: body });
        recordActivity({
          req,
          actor: user,
          actionType: 'Updated',
          description: `Updated organisation settings for "${updated.name}"`,
          target: { name: updated.name, link: '/dashboard/people/', id: updated.id },
          before: { name: ctx.activeOrg.name, plan: ctx.activeOrg.plan },
          after: { name: updated.name, plan: updated.plan }
        });
        triggerAutomaticBackup({ entityType: 'orgs', orgId: updated.id, userId: user.id });
        return sendJson(res, 200, { ok: true, organization: updated });
      } catch (err) {
        return sendJson(res, err.status || 403, { error: err.message });
      }
    },

    /** DELETE /api/orgs/current — Owner-only delete organisation */
    async deleteCurrentOrgApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      try {
        deleteOrganization({ orgId: ctx.activeOrg.id, actor: user });
        recordActivity({
          req,
          actor: user,
          actionType: 'Deleted',
          description: `Deleted organisation "${ctx.activeOrg.name}"`,
          target: { name: ctx.activeOrg.name, link: '/onboarding/', id: ctx.activeOrg.id }
        });
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, err.status || 403, { error: err.message });
      }
    },

    /** GET /api/orgs/current/directory — People, Depts, Teams, Invites, Memory, Analytics (Convex-hydrated) */
    async getOrgDirectoryApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const convexStatus = await hydrateOrgDirectoryFromConvex(user.id);
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) {
        return sendJson(res, 200, { ok: true, needsOnboarding: true, convexSynced: Boolean(convexStatus && convexStatus.synced), directory: null });
      }
      const directory = getOrgDirectoryAndAnalytics(ctx.activeOrg.id);
      return sendJson(res, 200, {
        ok: true,
        needsOnboarding: false,
        convexSynced: Boolean(convexStatus && convexStatus.synced),
        callerUserId: user.id,
        permissions: ctx.permissions,
        roles: ORG_ROLES,
        plans: BILLING_PLANS,
        ...directory
      });
    },

    /** GET /api/orgs/current/experts?q=... — Expert Finder */
    async searchOrgExpertsApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 200, { ok: true, experts: [] });
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const experts = searchOrgExperts(ctx.activeOrg.id, url.searchParams.get('q') || '');
      return sendJson(res, 200, { ok: true, experts });
    },

    /** POST /api/orgs/current/departments */
    async createOrgDepartmentApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      if (ctx.permissions && !ctx.permissions.canEditContent) {
        return sendJson(res, 403, { error: 'Forbidden: edit permission required for this organisation action.' });
      }
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const dept = createDepartment({
          orgId: ctx.activeOrg.id,
          actor: user,
          name: body.name,
          description: body.description || '',
          headUserId: body.headUserId || null,
          goals: body.goals || []
        });
        recordActivity({
          req,
          actor: user,
          actionType: 'Created',
          description: `Created department "${dept.name}" in ${ctx.activeOrg.name}`,
          target: { name: dept.name, link: '/dashboard/people/', id: dept.id }
        });
        triggerAutomaticBackup({ entityType: 'orgs', orgId: ctx.activeOrg.id, entityId: dept.id, userId: user.id });
        return sendJson(res, 201, { ok: true, department: dept });
      } catch (err) {
        return sendJson(res, err.status || 403, { error: err.message });
      }
    },

    /** PATCH /api/orgs/current/departments/:id */
    async updateOrgDepartmentApi(req, res, deptId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      if (ctx.permissions && !ctx.permissions.canEditContent) {
        return sendJson(res, 403, { error: 'Forbidden: edit permission required for this organisation action.' });
      }
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const dept = updateDepartment({
          orgId: ctx.activeOrg.id,
          actor: user,
          deptId,
          name: body.name,
          description: body.description,
          headUserId: body.headUserId
        });
        return sendJson(res, 200, { ok: true, department: dept });
      } catch (err) {
        return sendJson(res, err.status || 403, { error: err.message });
      }
    },

    /** DELETE /api/orgs/current/departments/:id */
    async deleteOrgDepartmentApi(req, res, deptId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      try {
        deleteDepartment({ orgId: ctx.activeOrg.id, actor: user, deptId });
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, err.status || 403, { error: err.message });
      }
    },

    /** POST /api/orgs/current/teams */
    async createOrgTeamApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      if (ctx.permissions && !ctx.permissions.canEditContent) {
        return sendJson(res, 403, { error: 'Forbidden: edit permission required for this organisation action.' });
      }
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const team = createTeam({
          orgId: ctx.activeOrg.id,
          actor: user,
          departmentId: body.departmentId || null,
          name: body.name,
          description: body.description || '',
          leadUserId: body.leadUserId || null,
          needs: Array.isArray(body.needs) ? body.needs : [],
          memberUserIds: Array.isArray(body.memberUserIds) ? body.memberUserIds : []
        });
        recordActivity({
          req,
          actor: user,
          actionType: 'Created',
          description: `Created team "${team.name}" in ${ctx.activeOrg.name}`,
          target: { name: team.name, link: '/dashboard/people/', id: team.id }
        });
        triggerAutomaticBackup({ entityType: 'orgs', orgId: ctx.activeOrg.id, entityId: team.id, userId: user.id });
        return sendJson(res, 201, { ok: true, team });
      } catch (err) {
        return sendJson(res, err.status || 403, { error: err.message });
      }
    },

    /** PATCH /api/orgs/current/teams/:id */
    async updateOrgTeamApi(req, res, teamId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      if (ctx.permissions && !ctx.permissions.canEditContent) {
        return sendJson(res, 403, { error: 'Forbidden: edit permission required for this organisation action.' });
      }
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const team = updateTeam({
          orgId: ctx.activeOrg.id,
          actor: user,
          teamId,
          name: body.name,
          description: body.description,
          departmentId: body.departmentId,
          leadUserId: body.leadUserId,
          needs: body.needs,
          addUserIds: body.addUserIds,
          removeUserIds: body.removeUserIds
        });
        return sendJson(res, 200, { ok: true, team });
      } catch (err) {
        return sendJson(res, err.status || 403, { error: err.message });
      }
    },

    /** DELETE /api/orgs/current/teams/:id */
    async deleteOrgTeamApi(req, res, teamId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      try {
        deleteTeam({ orgId: ctx.activeOrg.id, actor: user, teamId });
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, err.status || 403, { error: err.message });
      }
    },

    /** POST /api/orgs/current/invitations — Email, Share Link, or Bulk CSV */
    async createOrgInvitationApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      if (ctx.permissions && !ctx.permissions.canEditContent) {
        return sendJson(res, 403, { error: 'Forbidden: edit permission required for this organisation action.' });
      }
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const created = [];
        if (body.inviteType === 'link') {
          const inv = await createOrgInvitation({
            orgId: ctx.activeOrg.id,
            inviter: user,
            email: '',
            role: body.role || 'MEMBER',
            departmentId: body.departmentId || '',
            teamId: body.teamId || '',
            inviteType: 'link'
          });
          created.push(inv);
        } else {
          const rawEmails = Array.isArray(body.emails)
            ? body.emails
            : String(body.email || body.emails || '').split(/[\s,;]+/).filter(Boolean);
          for (const em of rawEmails.slice(0, 100)) {
            if (!EMAIL_RE.test(em)) continue;
            const inv = await createOrgInvitation({
              orgId: ctx.activeOrg.id,
              inviter: user,
              email: em,
              role: body.role || 'MEMBER',
              departmentId: body.departmentId || '',
              teamId: body.teamId || '',
              inviteType: rawEmails.length > 1 ? 'bulk' : 'email'
            });
            created.push(inv);
          }
        }
        recordActivity({
          req,
          actor: user,
          actionType: 'Created',
          description: `Sent ${created.length} organisation invitation(s) (${body.role || 'MEMBER'})`,
          target: { name: ctx.activeOrg.name, link: '/dashboard/people/', id: ctx.activeOrg.id }
        });
        triggerAutomaticBackup({ entityType: 'orgs', orgId: ctx.activeOrg.id, userId: user.id });
        return sendJson(res, 201, { ok: true, invitations: created });
      } catch (err) {
        return sendJson(res, err.status || 403, { error: err.message });
      }
    },

    /** PATCH /api/orgs/current/people-state — Persist Leave, Roles matrix, Saved Views, Join Requests & People Log */
    async updatePeopleStateApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      if (ctx.permissions && !ctx.permissions.canEditContent) {
        return sendJson(res, 403, { error: 'Forbidden: edit permission required for this organisation action.' });
      }
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const peopleWorkspace = updatePeopleWorkspaceState({ orgId: ctx.activeOrg.id, actor: user, patch: body });
        return sendJson(res, 200, { ok: true, peopleWorkspace });
      } catch (err) {
        return sendJson(res, err.status || 403, { error: err.message });
      }
    },

    /** PATCH /api/orgs/current/invitations/:id — Renew / resend invitation */
    async renewOrgInvitationApi(req, res, inviteId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      try {
        const invitation = renewOrgInvitation({ orgId: ctx.activeOrg.id, actor: user, inviteId });
        return sendJson(res, 200, { ok: true, invitation });
      } catch (err) {
        return sendJson(res, err.status || 403, { error: err.message });
      }
    },

    /** DELETE /api/orgs/current/invitations/:id */
    async revokeOrgInvitationApi(req, res, inviteId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      try {
        revokeOrgInvitation({ orgId: ctx.activeOrg.id, actor: user, inviteId });
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, err.status || 403, { error: err.message });
      }
    },

    /** POST /api/orgs/current/members — Directly add/provision an individual member (to make up a team) */
    async addOrgMemberDirectApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      if (ctx.permissions && !ctx.permissions.canEditContent) {
        return sendJson(res, 403, { error: 'Forbidden: edit permission required for this organisation action.' });
      }
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const member = addOrgMemberDirect({
          orgId: ctx.activeOrg.id,
          actor: user,
          name: body.name,
          email: body.email,
          role: body.role || 'MEMBER',
          departmentId: body.departmentId || '',
          teamId: body.teamId || '',
          jobTitle: body.jobTitle || '',
          availability: body.availability || 'Available',
          workload: body.workload !== undefined ? Number(body.workload) : 40,
          location: body.location || '',
          skills: body.skills || null
        });
        recordActivity({
          req,
          actor: user,
          actionType: 'Created',
          description: `Added member "${member.name}" (${member.email}) to ${ctx.activeOrg.name}`,
          target: { name: member.name, link: '/dashboard/people/', id: String(member.userId) }
        });
        return sendJson(res, 201, { ok: true, member });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** PATCH /api/orgs/current/members/:userId */
    async updateOrgMemberApi(req, res, targetUserId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      if (ctx.permissions && !ctx.permissions.canEditContent) {
        return sendJson(res, 403, { error: 'Forbidden: edit permission required for this organisation action.' });
      }
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        updateOrgMember({ orgId: ctx.activeOrg.id, actor: user, targetUserId, patch: body });
        recordActivity({
          req,
          actor: user,
          actionType: body.role ? 'Status' : 'Updated',
          description: `Updated member #${targetUserId} in ${ctx.activeOrg.name}`,
          target: { name: ctx.activeOrg.name, link: '/dashboard/people/', id: String(targetUserId) },
          after: body
        });
        triggerAutomaticBackup({ entityType: 'orgs', orgId: ctx.activeOrg.id, userId: user.id });
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, err.status || 403, { error: err.message });
      }
    },

    /** DELETE /api/orgs/current/members/:userId */
    async removeOrgMemberApi(req, res, targetUserId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      try {
        removeOrgMember({ orgId: ctx.activeOrg.id, actor: user, targetUserId });
        recordActivity({
          req,
          actor: user,
          actionType: 'Deleted',
          description: `Removed member #${targetUserId} from ${ctx.activeOrg.name}`,
          target: { name: ctx.activeOrg.name, link: '/dashboard/people/', id: String(targetUserId) }
        });
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, err.status || 403, { error: err.message });
      }
    },

    /** POST /api/orgs/current/memory */
    async addOrgMemoryApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (!ctx.activeOrg) return sendJson(res, 404, { error: 'No active organisation.' });
      if (ctx.permissions && !ctx.permissions.canEditContent) {
        return sendJson(res, 403, { error: 'Forbidden: edit permission required for this organisation action.' });
      }
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      const id = addOrgMemoryItem({
        orgId: ctx.activeOrg.id,
        sourceType: body.sourceType || 'decision',
        title: body.title,
        summary: body.summary || '',
        link: body.link || '',
        authorId: user.id,
        tags: Array.isArray(body.tags) ? body.tags : []
      });
      triggerAutomaticBackup({ entityType: 'orgs', orgId: ctx.activeOrg.id, entityId: id, userId: user.id });
      return sendJson(res, 201, { ok: true, id });
    },

    /* ---------------- AI Organisational Memory Engine API ---------------- */

    /** GET /api/memory — List institutional memory register, counts & settings */
    async listMemoryApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      const scopeOrgId = resolveMemoryScopeOrgId(user, ctx.activeOrg);
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const data = listMemoryRecords({
        orgId: scopeOrgId,
        category: url.searchParams.get('category') || 'all',
        search: url.searchParams.get('q') || '',
        source: url.searchParams.get('source') || 'all',
        status: url.searchParams.get('status') || 'active',
        limit: url.searchParams.get('limit') || 100
      });
      return sendJson(res, 200, {
        ok: true,
        orgName: ctx.activeOrg ? ctx.activeOrg.name : 'Personal Workspace',
        ...data
      });
    },

    /** POST /api/memory — Create a manual Validated memory record (strict validation) */
    async createMemoryApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (ctx.activeOrg && ctx.permissions && !ctx.permissions.canEditContent) {
        return sendJson(res, 403, { error: 'Forbidden: Viewers and Guests cannot create memory records.' });
      }
      const scopeOrgId = resolveMemoryScopeOrgId(user, ctx.activeOrg);
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const record = createMemoryRecord({
          orgId: scopeOrgId,
          category: body.category || 'decision',
          projectName: body.projectName || 'Workspace',
          title: body.title,
          summary: body.summary || '',
          whyHappened: body.whyHappened || '',
          lessonLearned: body.lessonLearned || '',
          recommendation: body.recommendation || '',
          impactLevel: body.impactLevel || 'Medium',
          confidence: 100,
          status: 'Validated',
          aiGenerated: false,
          sourceLabel: 'Manual entry',
          tags: Array.isArray(body.tags)
            ? body.tags
            : String(body.tags || '').split(',').map((s) => s.trim()).filter(Boolean),
          author: user
        });
        recordActivity({
          req,
          actor: user,
          actionType: 'Created',
          description: `Recorded Organisational Memory (${record.category}): "${record.title}"`,
          target: { name: record.title, link: '/dashboard/memory/', id: record.id }
        });
        triggerAutomaticBackup({ entityType: 'memory', orgId: scopeOrgId, entityId: record.id, userId: user.id });
        return sendJson(res, 201, { ok: true, record });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message, fieldErrors: err.fieldErrors || null });
      }
    },

    /** GET /api/memory/:id — Fetch full record with hydrated Activity Log evidence */
    async getMemoryDetailApi(req, res, id) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      const scopeOrgId = resolveMemoryScopeOrgId(user, ctx.activeOrg);
      const record = getMemoryRecordById({ orgId: scopeOrgId, id });
      if (!record) return sendJson(res, 404, { error: 'Memory record not found.' });
      return sendJson(res, 200, { ok: true, record });
    },

    /** PATCH /api/memory/:id — Validate, Archive, Restore, or Edit a memory record */
    async updateMemoryApi(req, res, id) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (ctx.activeOrg && ctx.permissions && !ctx.permissions.canEditContent) {
        return sendJson(res, 403, { error: 'Forbidden: Viewers and Guests cannot modify memory records.' });
      }
      const scopeOrgId = resolveMemoryScopeOrgId(user, ctx.activeOrg);
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const record = updateMemoryRecord({ orgId: scopeOrgId, id, patch: body });
        recordActivity({
          req,
          actor: user,
          actionType: body.status ? 'Status' : 'Updated',
          description: body.status
            ? `Marked memory record "${record.title}" as ${record.status}`
            : `Edited memory record "${record.title}"`,
          target: { name: record.title, link: '/dashboard/memory/', id: record.id }
        });
        triggerAutomaticBackup({ entityType: 'memory', orgId: scopeOrgId, entityId: record.id, userId: user.id });
        return sendJson(res, 200, { ok: true, record });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message, fieldErrors: err.fieldErrors || null });
      }
    },

    /** DELETE /api/memory/:id — Delete a memory record */
    async deleteMemoryApi(req, res, id) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (ctx.activeOrg && ctx.permissions && !ctx.permissions.canEditContent) {
        return sendJson(res, 403, { error: 'Forbidden: Viewers and Guests cannot delete memory records.' });
      }
      const scopeOrgId = resolveMemoryScopeOrgId(user, ctx.activeOrg);
      const result = deleteMemoryRecord({ orgId: scopeOrgId, id, actorId: user.id });
      if (!result.deleted) return sendJson(res, 404, { error: 'Memory record not found.' });
      recordActivity({
        req,
        actor: user,
        actionType: 'Deleted',
        description: `Deleted memory record ${id}`,
        target: { name: 'Organisational Memory', link: '/dashboard/memory/', id }
      });
      return sendJson(res, 200, { ok: true });
    },

    /** GET /api/memory/settings */
    async getMemorySettingsApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      const scopeOrgId = resolveMemoryScopeOrgId(user, ctx.activeOrg);
      return sendJson(res, 200, { ok: true, settings: getMemorySettings(scopeOrgId) });
    },

    /** PATCH /api/memory/settings — Adjust minimum evidence threshold (2..10) */
    async updateMemorySettingsApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (ctx.activeOrg && ctx.permissions && !ctx.permissions.canEditContent) {
        return sendJson(res, 403, { error: 'Forbidden: edit permission required to update memory settings.' });
      }
      const scopeOrgId = resolveMemoryScopeOrgId(user, ctx.activeOrg);
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      const settings = updateMemorySettings(scopeOrgId, body);
      return sendJson(res, 200, { ok: true, settings });
    },

    /** POST /api/memory/synthesize — Run AI Memory Engine on Activity Logs & Projects */
    async synthesizeMemoryApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      if (ctx.activeOrg && ctx.permissions && !ctx.permissions.canEditContent) {
        return sendJson(res, 403, { error: 'Forbidden: edit permission required to synthesize memory.' });
      }
      const scopeOrgId = resolveMemoryScopeOrgId(user, ctx.activeOrg);
      try {
        const result = await synthesizeMemoryFromActivity({ orgId: scopeOrgId, actor: user });
        recordActivity({
          req,
          actor: user,
          actionType: 'System',
          description: `AI Memory Engine run: ${result.createdCount} proposed, ${result.updatedCount} updated (min ${result.minEvidenceThreshold} events)`,
          target: { name: 'Organisational Memory', link: '/dashboard/memory/', id: scopeOrgId }
        });
        return sendJson(res, 200, { ok: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message || 'Synthesis failed.' });
      }
    },

    /** POST /api/memory/ask — Query the AI Memory Assistant */
    async askMemoryAssistantApi(req, res) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      const ctx = getActiveOrgContext(user.id);
      const scopeOrgId = resolveMemoryScopeOrgId(user, ctx.activeOrg);
      let body = {};
      try { body = await readJson(req); } catch (err) { return sendJson(res, err.status || 400, { error: err.message }); }
      try {
        const result = await askMemoryAssistant({ orgId: scopeOrgId, question: body.question });
        return sendJson(res, 200, { ok: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** GET /api/boards/:id/members */
    async listBoardMembersApi(req, res, boardId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const result = listBoardMembers({ boardId, actorUserId: user.id });
        return sendJson(res, 200, { ok: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 404, { error: err.message });
      }
    },

    /** POST /api/boards/:id/invitations */
    async inviteBoardMembersApi(req, res, boardId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      try {
        const result = inviteBoardMembers({
          boardId,
          actorUserId: user.id,
          emails: body.emails !== undefined ? body.emails : body.email,
          permission: body.permission || 'editor'
        });
        return sendJson(res, 201, { ok: true, ...result });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** PATCH /api/boards/:id/members/:memberId */
    async updateBoardMemberApi(req, res, boardId, memberId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
      try {
        const result = updateBoardMemberRole({
          boardId,
          actorUserId: user.id,
          memberId,
          permission: body.permission
        });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** DELETE /api/boards/:id/members/:memberId */
    async removeBoardMemberApi(req, res, boardId, memberId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      try {
        const result = removeBoardMember({ boardId, actorUserId: user.id, memberId });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    },

    /** GET /api/boards/:id/access - Live presence heartbeat + real-time permission enforcement */
    async getBoardAccessApi(req, res, boardId) {
      const user = await auth(req, res);
      if (!user) return sendJson(res, 401, { error: 'Not authenticated.' });
      let access = resolveBoardAccess(boardId, user.id);
      if (!access) {
        await hydrateBoardFromConvex(boardId, user.id);
        access = resolveBoardAccess(boardId, user.id);
      }
      if (!access) {
        if (boardExistsInDb(boardId)) {
          return sendJson(res, 403, { error: 'Access to this board has been revoked.', revoked: true });
        }
        return sendJson(res, 404, { error: 'Board not saved yet.', revoked: false });
      }
      const presence = recordBoardPresence(access.internalId, user, access.role);
      return sendJson(res, 200, {
        ok: true,
        permission: access.role,
        capabilities: capabilitiesForRole(access.role),
        presence
      });
    }
  };
}

function parseCloudinaryUrl(url) {
  const m = String(url || '').match(/^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/);
  if (!m) return null;
  return { apiKey: m[1], apiSecret: m[2], cloudName: m[3] };
}

function signCloudinary(params, secret) {
  const keys = Object.keys(params).sort();
  const str = keys.map((k) => `${k}=${params[k]}`).join('&') + (secret || '');
  return crypto.createHash('sha1').update(str).digest('hex');
}
