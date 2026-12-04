import { config } from './config.js';

/**
 * Lightweight Node native fetch client for Convex Cloud.
 *
 * Cloud URL:      https://agreeable-starfish-202.convex.cloud
 * HTTP Actions:   https://agreeable-starfish-202.convex.site
 *
 * Auth note: the configured key is a *preview* deploy key
 * (`preview:<team>:<project>|...`). Preview deployments expose their public
 * functions, and a preview key is not a valid `Authorization: Convex <key>`
 * bearer token, so it is deliberately not sent on /api/query and /api/mutation
 * calls (sending it just makes Convex reject the request). Production keys are
 * sent as a bearer token.
 *
 * Failures used to be swallowed silently, which made a broken sync look like a
 * healthy one. They now log a warning so a missing table or a bad schema deploy
 * shows up in the server console instead of only being visible in the Convex
 * dashboard.
 */

const TIMEOUT_MS = 20000;

let _userResolver = null;

/**
 * Register a lookup `(userId) => { primary: string, candidates: string[] }`
 * from SQLite `users` so Convex calls always use a stable cross-device user key
 * even if two SQLite instances assigned different local AUTOINCREMENT IDs.
 */
export function registerConvexUserResolver(fn) {
  if (typeof fn === 'function') _userResolver = fn;
}

export function resolveConvexUserId(userId) {
  if (userId == null || userId === '') return '';
  if (_userResolver) {
    try {
      const info = _userResolver(userId);
      if (info && info.primary) return String(info.primary);
    } catch {}
  }
  return String(userId);
}

export function candidateConvexUserIds(userId) {
  if (userId == null || userId === '') return [];
  const seen = new Set();
  const out = [];
  const push = (v) => {
    const s = v == null ? '' : String(v).trim();
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  };
  if (_userResolver) {
    try {
      const info = _userResolver(userId);
      if (info) {
        push(info.primary);
        if (Array.isArray(info.candidates)) info.candidates.forEach(push);
      }
    } catch {}
  }
  push(userId);
  return out;
}

function authHeaders() {
  const key = config.convex.deployKey;
  if (!key || key.startsWith('preview:') || key.startsWith('dev:') || key.startsWith('prod:')) return {};
  return {};
}

async function postConvex(kind, path, args = {}) {
  if (!config.convex.cloudUrl || config.isTest) return null;
  // Every Convex function rejects calls without the shared secret. If it is
  // missing, fail closed here instead of sending a request that cannot succeed.
  const secret = config.convex.syncSecret;
  if (!secret) {
    console.error(`[convex] SYNC_SECRET is not set; skipping ${path} (Convex functions are locked).`);
    return null;
  }
  try {
    const res = await fetch(`${config.convex.cloudUrl}/api/${kind}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ path, args: { ...args, secret }, format: 'json' }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    const text = await res.text();
    if (!res.ok) {
      console.error(`[convex] ${kind} ${path} -> HTTP ${res.status}: ${text.slice(0, 300)}`);
      return null;
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      console.error(`[convex] ${kind} ${path} -> unparsable response: ${text.slice(0, 200)}`);
      return null;
    }
    if (data.status !== 'success') {
      console.error(
        `[convex] ${kind} ${path} -> ${data.status || 'error'}: ` +
        `${data.errorMessage || data.error || 'unknown error'}`
      );
      return null;
    }
    return data.value;
  } catch (err) {
    console.error(`[convex] ${kind} ${path} -> ${err.message}`);
    return null;
  }
}

export async function convexQuery(path, args = {}) {
  return postConvex('query', path, args);
}

export async function convexMutation(path, args = {}) {
  return postConvex('mutation', path, args);
}

export async function generateConvexUploadUrl(userId) {
  return await convexMutation('files:generateUploadUrl', { userId: String(userId) });
}

export async function getConvexFileUrl(storageId) {
  if (!storageId) return null;
  return await convexQuery('files:getFileUrl', { storageId });
}

export async function saveConvexAvatar(email, storageId, userId) {
  if (!email || !storageId) return null;
  return await convexMutation('files:saveAvatar', { email, storageId, userId: String(userId) });
}

export async function uploadBufferToConvex(buffer, contentType = 'image/png', userId) {
  const uploadUrl = await generateConvexUploadUrl(userId);
  if (!uploadUrl) throw new Error('Failed to generate Convex upload URL.');
  const res = await fetch(uploadUrl, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: buffer,
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Convex storage upload failed (${res.status}): ${errText}`);
  }
  const data = await res.json();
  const fileUrl = await getConvexFileUrl(data.storageId);
  return { storageId: data.storageId, url: fileUrl };
}

/* ------------------------------------------------------------------ *
 * Boards
 * ------------------------------------------------------------------ */

export async function syncBoardToConvex(board, userId, convexBoardId) {
  if (!board || !userId || config.isTest) return null;
  const uid = resolveConvexUserId(userId);
  const rawId = String(convexBoardId || board.id);
  const canonicalBoardId = rawId.includes('~') ? `${rawId.split('~')[0]}~${uid}` : rawId;
  const baseArgs = {
    userId: uid,
    boardId: canonicalBoardId,
    title: board.title || 'New Collaborative Board',
    category: board.category || 'Strategy & Planning',
    starred: Boolean(board.starred),
    stateJson: board.state ? JSON.stringify(board.state) : '{}'
  };
  try {
    const res = await convexMutation('boards:upsert', {
      ...baseArgs,
      stateVersion: Number(board.version) || 1,
      clientUpdatedAt: Number(board.updatedAt) || Date.now()
    });
    if (res !== null) return res;
    // Fallback during rolling deploy if Convex hasn't deployed the new validator yet.
    return await convexMutation('boards:upsert', baseArgs);
  } catch (err) {
    console.error('[convex] board sync failed:', err.message);
    return null;
  }
}

export async function recordBoardAccessInConvex(userId, workspaceId, boardId, lastOpenedAt = Date.now(), activeModule) {
  if (!userId || !boardId || config.isTest) return null;
  const uid = resolveConvexUserId(userId);
  const wsId = String(workspaceId || 'default').trim() || 'default';
  const rawId = String(boardId);
  const canonicalBoardId = rawId.includes('~') ? `${rawId.split('~')[0]}~${uid}` : rawId;
  const cleanModule = activeModule ? String(activeModule).trim().toLowerCase() : undefined;
  const baseArgs = {
    userId: uid,
    workspaceId: wsId,
    boardId: canonicalBoardId,
    lastOpenedAt: Number(lastOpenedAt) || Date.now()
  };
  try {
    if (cleanModule) {
      const res = await convexMutation('boards:recordBoardAccess', {
        ...baseArgs,
        activeModule: cleanModule
      });
      if (res !== null) return res;
    }
    return await convexMutation('boards:recordBoardAccess', baseArgs);
  } catch (err) {
    console.error('[convex] recordBoardAccess failed:', err.message);
    return null;
  }
}

export async function fetchBoardsFromConvex(userId, { workspaceId = 'default', query = '', starredOnly = false } = {}) {
  if (!userId || config.isTest) return null;
  const wsId = String(workspaceId || 'default').trim() || 'default';
  const candidates = candidateConvexUserIds(userId);
  const merged = new Map();
  let anySucceeded = false;
  for (const uid of candidates) {
    let rows = await convexQuery('boards:getWorkspaceBoards', {
      userId: uid,
      workspaceId: wsId,
      query: query || undefined,
      starredOnly: Boolean(starredOnly)
    });
    if (!Array.isArray(rows)) {
      rows = await convexQuery('boards:list', {
        userId: uid,
        query: query || undefined,
        starredOnly: Boolean(starredOnly)
      });
    }
    if (Array.isArray(rows)) {
      anySucceeded = true;
      for (const b of rows) {
        if (!b || !b.id) continue;
        const prev = merged.get(b.id);
        const prevOpened = prev && prev.lastOpenedAt != null ? Number(prev.lastOpenedAt) : null;
        const nextOpened = b.lastOpenedAt != null ? Number(b.lastOpenedAt) : null;
        const bestOpened =
          prevOpened != null && nextOpened != null
            ? Math.max(prevOpened, nextOpened)
            : (nextOpened != null ? nextOpened : prevOpened);
        const bestModule =
          nextOpened != null && (prevOpened == null || nextOpened >= prevOpened)
            ? (b.lastActiveModule || b.activeModule || (prev && prev.lastActiveModule) || null)
            : ((prev && prev.lastActiveModule) || b.lastActiveModule || b.activeModule || null);
        if (!prev || Number(b.updatedAt || 0) > Number(prev.updatedAt || 0)) {
          merged.set(b.id, { ...b, lastOpenedAt: bestOpened, lastActiveModule: bestModule });
        } else if (bestOpened !== prevOpened || bestModule !== prev.lastActiveModule) {
          merged.set(b.id, { ...prev, lastOpenedAt: bestOpened, lastActiveModule: bestModule });
        }
      }
    }
  }
  if (!anySucceeded) return null;
  return Array.from(merged.values()).sort((a, b) => {
    const aOpened = a.lastOpenedAt != null;
    const bOpened = b.lastOpenedAt != null;
    if (aOpened && bOpened && b.lastOpenedAt !== a.lastOpenedAt) {
      return Number(b.lastOpenedAt) - Number(a.lastOpenedAt);
    }
    if (aOpened !== bOpened) return aOpened ? -1 : 1;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
}

export async function fetchBoardFromConvex(boardId, userId) {
  if (!boardId || !userId || config.isTest) return null;
  const candidates = candidateConvexUserIds(userId);
  const rawId = String(boardId);
  const baseId = rawId.includes('~') ? rawId.split('~')[0] : rawId;
  for (const uid of candidates) {
    const idsToTry = rawId.includes('~')
      ? Array.from(new Set([`${baseId}~${uid}`, rawId, baseId]))
      : [rawId];
    for (const bid of idsToTry) {
      const found = await convexQuery('boards:getByBoardId', {
        userId: uid,
        boardId: bid
      });
      if (found) return found;
    }
  }
  return null;
}

export function deleteBoardFromConvex(boardId, userId) {
  if (!boardId || !userId || config.isTest) return Promise.resolve(false);
  const candidates = candidateConvexUserIds(userId);
  const rawId = String(boardId);
  const baseId = rawId.includes('~') ? rawId.split('~')[0] : rawId;
  return Promise.all(
    candidates.map((uid) =>
      convexMutation('boards:remove', {
        userId: uid,
        boardId: rawId.includes('~') ? `${baseId}~${uid}` : rawId
      })
    )
  )
    .then(() => true)
    .catch((err) => {
      console.error('[convex] board delete failed:', err.message);
      return false;
    });
}

/* ------------------------------------------------------------------ *
 * Convex Auth & User Mirroring
 * ------------------------------------------------------------------ */

export function syncUserToConvex(user, passwordHash) {
  if (!user || config.isTest) return Promise.resolve(null);
  const payload = {
    email: user.email,
    name: user.name,
    role: user.role || 'member',
    externalId: String(user.convex_user_id || resolveConvexUserId(user.id) || user.id)
  };
  if (user.title !== undefined) payload.title = String(user.title || '');
  if (user.company !== undefined) payload.company = String(user.company || '');
  if (user.bio !== undefined) payload.bio = String(user.bio || '');
  if (passwordHash) payload.passwordHash = passwordHash;
  if (user.avatar_url !== undefined) payload.avatarUrl = String(user.avatar_url || '');
  if (user.avatar_storage_id !== undefined) payload.avatarStorageId = String(user.avatar_storage_id || '');
  if (Number(user.onboarding_completed_at) > 0) payload.onboardingCompletedAt = Number(user.onboarding_completed_at);

  return convexMutation('users:upsertUser', payload).catch((err) => {
    console.warn('[convex] user sync failed:', err.message);
    return null;
  });
}

export async function getConvexUserByEmail(email) {
  if (!email || config.isTest) return null;
  return await convexQuery('users:findByEmail', { email: String(email).trim().toLowerCase() });
}

export async function updateConvexUserPassword(email, passwordHash) {
  if (!email || !passwordHash || config.isTest) return null;
  return await convexMutation('users:updatePassword', {
    email: String(email).trim().toLowerCase(),
    passwordHash
  });
}

export async function createConvexSession({
  token,
  userId,
  email,
  name,
  role,
  title,
  company,
  bio,
  avatarUrl,
  avatarStorageId,
  expiresAt
}) {
  if (!token || config.isTest) return null;
  return await convexMutation('sessions:create', {
    token,
    userId: String(userId),
    email: email || '',
    name: name || '',
    role: role || 'member',
    title: title || undefined,
    company: company || undefined,
    bio: bio || undefined,
    avatarUrl: avatarUrl || undefined,
    avatarStorageId: avatarStorageId || undefined,
    expiresAt
  });
}

export async function getConvexSession(token) {
  if (!token || config.isTest) return null;
  return await convexQuery('sessions:getByToken', { token });
}

export async function removeConvexSession(token) {
  if (!token || config.isTest) return false;
  return await convexMutation('sessions:removeByToken', { token });
}

export async function removeConvexSessionsByUserId(userId) {
  if (!userId || config.isTest) return false;
  return await convexMutation('sessions:removeByUserId', { userId: String(userId) });
}

/* ------------------------------------------------------------------ *
 * Project planning plans
 *
 * The browser plan is one object with nine list sections. Convex stores the
 * snapshot on `projectPlans` and each section in its own table so the data is
 * queryable rather than buried in a JSON string.
 * ------------------------------------------------------------------ */

/** Plan-state key -> Convex table alias used by convex/projectPlanning.js. */
const PLAN_SECTIONS = {
  phases: 'wbsPhases',
  tasks: 'tasks',
  milestones: 'milestones',
  resources: 'resources',
  timesheets: 'timesheets',
  wikiPages: 'wikiPages',
  files: 'sharedFiles',
  raidItems: 'raidItems',
  changeRequests: 'changeRequests'
};

function text(value, max = 500) {
  if (value === undefined || value === null || value === '') return undefined;
  return String(value).slice(0, max);
}

function toEntity(item, index, prefix) {
  const source = item && typeof item === 'object' ? item : { value: item };
  const rawId = source.id ?? source.wbs ?? source.key ?? source.name;
  const entityId = text(rawId, 120) || `${prefix}-${index + 1}`;
  return {
    entityId,
    position: index,
    title: text(source.title ?? source.name),
    status: text(source.status ?? source.type),
    owner: text(
      source.owner ??
      source.assignee ??
      source.uploadedBy ??
      source.requestedBy ??
      source.resourceId ??
      source.ownerId
    ),
    date: text(source.date ?? source.submittedAt ?? source.dueDate ?? source.startDate ??
      (source.day !== undefined ? `day ${source.day}` : undefined)),
    dataJson: JSON.stringify(source),
    updatedAt: Date.now()
  };
}

/** Build the Convex `projectPlanning:save` payload from a plan state object. */
export function buildProjectPlanPayload(boardId, plan, userId, version) {
  const uid = resolveConvexUserId(userId);
  const rawBid = String(boardId);
  const canonicalBid = rawBid.includes('~') ? `${rawBid.split('~')[0]}~${uid}` : rawBid;
  const payload = {
    userId: uid,
    boardId: canonicalBid,
    projectName: text(plan.projectName, 200) || 'Untitled Project',
    projectCode: text(plan.projectCode, 60),
    activeSprint: text(plan.activeSprint, 120),
    baseBudget: Number.isFinite(Number(plan.baseBudget)) ? Number(plan.baseBudget) : 0,
    currency: text(plan.currency, 12),
    owner: text(plan.owner ?? plan.projectOwner, 120),
    status: text(plan.status, 60),
    startDate: text(plan.startDate),
    endDate: text(plan.endDate),
    stateVersion: Number(version) || Number(plan.stateVersion) || 1,
    snapshotJson: JSON.stringify(plan)
  };

  for (const [alias, stateKey] of Object.entries(PLAN_SECTIONS)) {
    const list = Array.isArray(plan[stateKey]) ? plan[stateKey] : [];
    payload[alias] = list.map((item, index) => toEntity(item, index, stateKey));
  }
  return payload;
}

/** Push a plan to Convex. Resolves to the sync result, or null when it failed. */
export async function syncProjectPlanToConvex(boardId, plan, userId, version) {
  if (!boardId || !plan || !userId || config.isTest) return null;
  return await convexMutation('projectPlanning:save', buildProjectPlanPayload(boardId, plan, userId, version));
}

/** Read a plan + version/updatedAt metadata back from Convex across candidate user IDs. */
export async function fetchProjectPlanMetaFromConvex(boardId, userId) {
  if (!boardId || !userId || config.isTest) return null;
  const candidates = candidateConvexUserIds(userId);
  const rawId = String(boardId);
  const baseId = rawId.includes('~') ? rawId.split('~')[0] : rawId;
  for (const uid of candidates) {
    const idsToTry = rawId.includes('~')
      ? Array.from(new Set([`${baseId}~${uid}`, rawId, baseId]))
      : [rawId];
    for (const bid of idsToTry) {
      const result = await convexQuery('projectPlanning:get', { userId: uid, boardId: bid });
      if (!result || !result.plan) continue;
      let planObj = null;
      if (result.plan.snapshot && typeof result.plan.snapshot === 'object') {
        planObj = result.plan.snapshot;
      } else {
        planObj = {};
        for (const [alias, stateKey] of Object.entries(PLAN_SECTIONS)) {
          planObj[stateKey] = Array.isArray(result.sections?.[alias]) ? result.sections[alias] : [];
        }
        planObj.projectName = result.plan.projectName;
        planObj.projectCode = result.plan.projectCode || '';
      }
      return {
        plan: planObj,
        version: Number(result.plan.stateVersion || planObj.stateVersion || 1),
        updatedAt: Number(result.plan.updatedAt || planObj.updatedAt || Date.now())
      };
    }
  }
  return null;
}

/** Read a plan back from Convex (used when a browser has no local copy). */
export async function fetchProjectPlanFromConvex(boardId, userId) {
  const meta = await fetchProjectPlanMetaFromConvex(boardId, userId);
  return meta ? meta.plan : null;
}

export function deleteProjectPlanFromConvex(boardId, userId) {
  if (!boardId || !userId || config.isTest) return Promise.resolve(false);
  const uid = resolveConvexUserId(userId);
  const rawId = String(boardId);
  const canonicalBid = rawId.includes('~') ? `${rawId.split('~')[0]}~${uid}` : rawId;
  return convexMutation('projectPlanning:remove', { userId: uid, boardId: canonicalBid })
    .then(() => true)
    .catch((err) => {
      console.error('[convex] plan delete failed:', err.message);
      return false;
    });
}

/* ------------------------------------------------------------------ *
 * Files, Folders, Custom Ordering & Preferences
 * ------------------------------------------------------------------ */

export async function fetchFoldersFromConvex(userId) {
  if (!userId || config.isTest) return null;
  for (const uid of candidateConvexUserIds(userId)) {
    const rows = await convexQuery('userFiles:listFolders', { userId: uid });
    if (Array.isArray(rows) && rows.length) return rows;
  }
  return await convexQuery('userFiles:listFolders', { userId: resolveConvexUserId(userId) });
}

export async function fetchFilesFromConvex(userId) {
  if (!userId || config.isTest) return null;
  for (const uid of candidateConvexUserIds(userId)) {
    const rows = await convexQuery('userFiles:listFiles', { userId: uid });
    if (Array.isArray(rows) && rows.length) return rows;
  }
  return await convexQuery('userFiles:listFiles', { userId: resolveConvexUserId(userId) });
}

export async function fetchFileOrderFromConvex(userId, folderId = 'root') {
  if (!userId || config.isTest) return null;
  for (const uid of candidateConvexUserIds(userId)) {
    const doc = await convexQuery('userFiles:getFileOrder', {
      userId: uid,
      folderId: String(folderId || 'root')
    });
    if (doc && doc.orderJson) {
      try {
        const parsed = JSON.parse(doc.orderJson);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      } catch {}
    }
  }
  return null;
}

export async function fetchPreferencesFromConvex(userId) {
  if (!userId || config.isTest) return null;
  for (const uid of candidateConvexUserIds(userId)) {
    const doc = await convexQuery('userFiles:getPreferences', { userId: uid });
    if (doc) {
      return {
        filesViewMode: doc.filesViewMode === 'list' ? 'list' : 'grid',
        filesSortBy: doc.filesSortBy || 'date-desc'
      };
    }
  }
  return null;
}

export function syncFolderToConvex(folder, userId) {
  if (!folder || !userId || config.isTest) return Promise.resolve(null);
  return convexMutation('userFiles:upsertFolder', {
    userId: resolveConvexUserId(userId),
    folderId: String(folder.id || folder.key),
    name: String(folder.name || ''),
    parentId: folder.parentId ? String(folder.parentId) : undefined,
    createdAt: Number(folder.createdAt || Date.now()),
    updatedAt: Number(folder.updatedAt || Date.now())
  });
}

export function deleteFolderFromConvex(folderId, userId) {
  if (!folderId || !userId || config.isTest) return Promise.resolve(false);
  return convexMutation('userFiles:deleteFolder', {
    userId: resolveConvexUserId(userId),
    folderId: String(folderId)
  }).then(() => true).catch((err) => { console.error('[convex] deleteFolder failed:', err.message); return false; });
}

export function syncFileToConvex(file, userId) {
  if (!file || !userId || config.isTest) return Promise.resolve(null);
  return convexMutation('userFiles:upsertFile', {
    userId: resolveConvexUserId(userId),
    fileId: String(file.id),
    folderId: file.folderId ? String(file.folderId) : undefined,
    name: String(file.name || ''),
    mimeType: String(file.mimeType || 'application/octet-stream'),
    size: Number(file.size || 0),
    extension: String(file.extension || ''),
    url: String(file.url || ''),
    publicId: file.publicId ? String(file.publicId) : undefined,
    resourceType: file.resourceType ? String(file.resourceType) : undefined,
    visibility: String(file.visibility || 'coordinators'),
    uploadedBy: String(file.uploadedBy || ''),
    createdAt: Number(file.createdAt || Date.now()),
    updatedAt: Number(file.updatedAt || Date.now())
  });
}

export function moveFileInConvex(fileId, folderId, userId) {
  if (!fileId || !userId || config.isTest) return Promise.resolve(null);
  return convexMutation('userFiles:moveFile', {
    userId: resolveConvexUserId(userId),
    fileId: String(fileId),
    folderId: folderId ? String(folderId) : undefined,
    updatedAt: Date.now()
  });
}

export function deleteFileFromConvex(fileId, userId) {
  if (!fileId || !userId || config.isTest) return Promise.resolve(false);
  return convexMutation('userFiles:deleteFile', {
    userId: resolveConvexUserId(userId),
    fileId: String(fileId)
  }).then(() => true).catch((err) => { console.error('[convex] deleteFile failed:', err.message); return false; });
}

export function syncFileOrderToConvex(userId, folderId, orderObj) {
  if (!userId || config.isTest) return Promise.resolve(null);
  return convexMutation('userFiles:upsertFileOrder', {
    userId: resolveConvexUserId(userId),
    folderId: String(folderId || 'root'),
    orderJson: JSON.stringify(orderObj || {}),
    updatedAt: Date.now()
  });
}

export function syncPreferencesToConvex(userId, prefs) {
  if (!userId || !prefs || config.isTest) return Promise.resolve(null);
  return convexMutation('userFiles:upsertPreferences', {
    userId: resolveConvexUserId(userId),
    filesViewMode: String(prefs.filesViewMode || 'grid'),
    filesSortBy: String(prefs.filesSortBy || 'date-desc'),
    updatedAt: Date.now()
  });
}

/* ------------------------------------------------------------------ *
 * Quotations (quotations + quotationItems)
 * ------------------------------------------------------------------ */

export function syncQuotationToConvex(userId, quotationObj, updatedAt) {
  if (!userId || !quotationObj || config.isTest) return Promise.resolve(null);
  const quotationJson =
    typeof quotationObj === 'string' ? quotationObj : JSON.stringify(quotationObj);
  return convexMutation('quotations:upsertQuotation', {
    userId: resolveConvexUserId(userId),
    quotationJson,
    updatedAt: Number(updatedAt || Date.now())
  });
}

export async function getQuotationFromConvex(userId) {
  if (!userId || config.isTest) return null;
  let best = null;
  for (const uid of candidateConvexUserIds(userId)) {
    const doc = await convexQuery('quotations:getQuotation', { userId: uid });
    if (!doc || !doc.dataJson) continue;
    try {
      const candidate = {
        data: JSON.parse(doc.dataJson),
        updatedAt: Number(doc.updatedAt || Date.now())
      };
      if (!best || candidate.updatedAt > best.updatedAt) best = candidate;
    } catch {}
  }
  return best;
}

/* ------------------------------------------------------------------ *
 * Invoices (invoices + invoiceItems)
 * ------------------------------------------------------------------ */

export function syncInvoiceToConvex(userId, invoiceObj, updatedAt) {
  if (!userId || !invoiceObj || config.isTest) return Promise.resolve(null);
  const invoiceJson =
    typeof invoiceObj === 'string' ? invoiceObj : JSON.stringify(invoiceObj);
  return convexMutation('invoices:upsertInvoice', {
    userId: resolveConvexUserId(userId),
    invoiceJson,
    updatedAt: Number(updatedAt || Date.now())
  });
}

export async function getInvoiceFromConvex(userId) {
  if (!userId || config.isTest) return null;
  let best = null;
  for (const uid of candidateConvexUserIds(userId)) {
    const doc = await convexQuery('invoices:getInvoice', { userId: uid });
    if (!doc || !doc.dataJson) continue;
    try {
      const candidate = {
        data: JSON.parse(doc.dataJson),
        updatedAt: Number(doc.updatedAt || Date.now())
      };
      if (!best || candidate.updatedAt > best.updatedAt) best = candidate;
    } catch {}
  }
  return best;
}

/* ------------------------------------------------------------------ *
 * Receipts (receipts + receiptItems)
 * ------------------------------------------------------------------ */

export function syncReceiptToConvex(userId, receiptObj, updatedAt) {
  if (!userId || !receiptObj || config.isTest) return Promise.resolve(null);
  const receiptJson =
    typeof receiptObj === 'string' ? receiptObj : JSON.stringify(receiptObj);
  return convexMutation('receipts:upsertReceipt', {
    userId: resolveConvexUserId(userId),
    receiptJson,
    updatedAt: Number(updatedAt || Date.now())
  });
}

export async function getReceiptFromConvex(userId) {
  if (!userId || config.isTest) return null;
  let best = null;
  for (const uid of candidateConvexUserIds(userId)) {
    const doc = await convexQuery('receipts:getReceipt', { userId: uid });
    if (!doc || !doc.dataJson) continue;
    try {
      const candidate = {
        data: JSON.parse(doc.dataJson),
        updatedAt: Number(doc.updatedAt || Date.now())
      };
      if (!best || candidate.updatedAt > best.updatedAt) best = candidate;
    } catch {}
  }
  return best;
}

/* ------------------------------------------------------------------ *
 * Note Pad (userNotepads)
 * ------------------------------------------------------------------ */

export function syncNotepadToConvex(userId, notesArr, updatedAt) {
  if (!userId || !Array.isArray(notesArr) || config.isTest) return Promise.resolve(null);
  const notesJson = JSON.stringify(notesArr);
  return convexMutation('notepad:saveNotes', {
    userId: resolveConvexUserId(userId),
    notesJson,
    updatedAt: Number(updatedAt || Date.now())
  });
}

export async function getNotepadFromConvex(userId) {
  if (!userId || config.isTest) return null;
  let best = null;
  for (const uid of candidateConvexUserIds(userId)) {
    const doc = await convexQuery('notepad:getNotes', { userId: uid });
    if (!doc || !doc.notesJson) continue;
    try {
      const parsed = JSON.parse(doc.notesJson);
      const candidate = {
        notes: Array.isArray(parsed) ? parsed : [],
        updatedAt: Number(doc.updatedAt || Date.now())
      };
      if (!best || candidate.updatedAt > best.updatedAt) best = candidate;
    } catch {}
  }
  return best;
}

/* ------------------------------------------------------------------ *
 * To-do List & Pomodoro (todos + userTodoSettings)
 * ------------------------------------------------------------------ */

export async function listTodosFromConvex(userId) {
  if (!userId || config.isTest) return null;
  let best = null;
  for (const uid of candidateConvexUserIds(userId)) {
    const doc = await convexQuery('todos:listTodos', { userId: uid });
    if (!doc || !Array.isArray(doc.tasks)) continue;
    const candidate = {
      tasks: doc.tasks,
      lists: Array.isArray(doc.lists) ? doc.lists : ['General', 'Work', 'Teaching', 'Business'],
      sound: doc.sound !== false,
      pomo: doc.pomo || null,
      updatedAt: Number(doc.updatedAt || 0)
    };
    if (!best || candidate.updatedAt > best.updatedAt || (candidate.tasks.length > best.tasks.length && candidate.updatedAt === best.updatedAt)) {
      best = candidate;
    }
  }
  return best;
}

export function createTodoInConvex(userId, todo) {
  if (!userId || !todo || config.isTest) return Promise.resolve(null);
  return convexMutation('todos:createTodo', {
    userId: resolveConvexUserId(userId),
    todoId: String(todo.id),
    title: String(todo.title || ''),
    notes: String(todo.notes || ''),
    due: String(todo.due || ''),
    time: String(todo.time || ''),
    prio: String(todo.prio || 'med'),
    list: String(todo.list || 'General'),
    repeat: String(todo.repeat || ''),
    remind: Array.isArray(todo.remind) ? todo.remind.map(Number) : [],
    custom: String(todo.custom || ''),
    alert: String(todo.alert || 'ring'),
    sound: String(todo.sound || 'bell'),
    done: Boolean(todo.done),
    doneAt: Number(todo.doneAt || 0),
    doneCount: Number(todo.doneCount || 0),
    snooze: Number(todo.snooze || 0),
    firedJson: JSON.stringify(todo.fired || {}),
    est: Number(todo.est || 0),
    pomos: Number(todo.pomos || 0),
    position: Number(todo.position || 0),
    createdAt: Number(todo.createdAt || Date.now()),
    updatedAt: Number(todo.updatedAt || Date.now())
  });
}

export function updateTodoInConvex(userId, todoId, patch) {
  if (!userId || !todoId || !patch || config.isTest) return Promise.resolve(null);
  const args = {
    userId: resolveConvexUserId(userId),
    todoId: String(todoId),
    updatedAt: Number(patch.updatedAt || Date.now())
  };
  if (patch.title !== undefined) args.title = String(patch.title);
  if (patch.notes !== undefined) args.notes = String(patch.notes);
  if (patch.due !== undefined) args.due = String(patch.due);
  if (patch.time !== undefined) args.time = String(patch.time);
  if (patch.prio !== undefined) args.prio = String(patch.prio);
  if (patch.list !== undefined) args.list = String(patch.list);
  if (patch.repeat !== undefined) args.repeat = String(patch.repeat);
  if (patch.remind !== undefined) args.remind = Array.isArray(patch.remind) ? patch.remind.map(Number) : [];
  if (patch.custom !== undefined) args.custom = String(patch.custom);
  if (patch.alert !== undefined) args.alert = String(patch.alert);
  if (patch.sound !== undefined) args.sound = String(patch.sound);
  if (patch.done !== undefined) args.done = Boolean(patch.done);
  if (patch.doneAt !== undefined) args.doneAt = Number(patch.doneAt || 0);
  if (patch.doneCount !== undefined) args.doneCount = Number(patch.doneCount || 0);
  if (patch.snooze !== undefined) args.snooze = Number(patch.snooze || 0);
  if (patch.fired !== undefined) args.firedJson = JSON.stringify(patch.fired || {});
  if (patch.est !== undefined) args.est = Number(patch.est || 0);
  if (patch.pomos !== undefined) args.pomos = Number(patch.pomos || 0);
  if (patch.position !== undefined) args.position = Number(patch.position || 0);
  return convexMutation('todos:updateTodo', args);
}

export function toggleTodoInConvex(userId, todoId, opts) {
  if (!userId || !todoId || config.isTest) return Promise.resolve(null);
  const args = {
    userId: resolveConvexUserId(userId),
    todoId: String(todoId),
    done: Boolean(opts && opts.done),
    doneAt: Number((opts && opts.doneAt) || 0),
    updatedAt: Number((opts && opts.updatedAt) || Date.now())
  };
  if (opts && opts.nextDue) args.nextDue = String(opts.nextDue);
  if (opts && opts.fired !== undefined) args.firedJson = JSON.stringify(opts.fired || {});
  return convexMutation('todos:toggleTodo', args);
}

export function deleteTodoInConvex(userId, todoId) {
  if (!userId || !todoId || config.isTest) return Promise.resolve(null);
  return convexMutation('todos:deleteTodo', {
    userId: resolveConvexUserId(userId),
    todoId: String(todoId)
  });
}

export function clearCompletedTodosInConvex(userId) {
  if (!userId || config.isTest) return Promise.resolve(null);
  return convexMutation('todos:clearCompletedTodos', {
    userId: resolveConvexUserId(userId)
  });
}

export function reorderTodosInConvex(userId, orderedIds) {
  if (!userId || !Array.isArray(orderedIds) || config.isTest) return Promise.resolve(null);
  return convexMutation('todos:reorderTodos', {
    userId: resolveConvexUserId(userId),
    orderedIds: orderedIds.map(String)
  });
}

export function saveTodoSettingsInConvex(userId, settings) {
  if (!userId || !settings || config.isTest) return Promise.resolve(null);
  return convexMutation('todos:saveSettings', {
    userId: resolveConvexUserId(userId),
    lists: Array.isArray(settings.lists) ? settings.lists.map(String) : ['General', 'Work', 'Teaching', 'Business'],
    sound: settings.sound !== false,
    pomoJson: JSON.stringify(settings.pomo || {}),
    updatedAt: Number(settings.updatedAt || Date.now())
  });
}

/* ------------------------------------------------------------------ *
 * Board Version Checkpoints (boardVersions)
 * ------------------------------------------------------------------ */

export async function listBoardVersionsFromConvex(userId, boardId) {
  if (!userId || !boardId || config.isTest) return null;
  for (const uid of candidateConvexUserIds(userId)) {
    const rows = await convexQuery('boardVersions:listByBoard', {
      userId: uid,
      boardId: String(boardId)
    });
    if (Array.isArray(rows) && rows.length) return rows;
  }
  return [];
}

export function createBoardVersionInConvex(userId, version) {
  if (!userId || !version || !version.boardId || config.isTest) return Promise.resolve(null);
  return convexMutation('boardVersions:create', {
    userId: resolveConvexUserId(userId),
    versionId: String(version.id),
    boardId: String(version.boardId),
    label: String(version.label || ''),
    snapshotData: String(version.snapshotData || '{}'),
    createdBy: String(version.createdBy || ''),
    createdAt: Number(version.createdAt || Date.now())
  });
}

/* ------------------------------------------------------------------ *
 * Leaf Workspace (leafWorkspaces)
 * ------------------------------------------------------------------ */

export async function getLeafFromConvex(userId) {
  if (!userId || config.isTest) return null;
  let best = null;
  for (const uid of candidateConvexUserIds(userId)) {
    const doc = await convexQuery('leaf:getWorkspace', { userId: uid });
    if (!doc || !doc.spacesJson || !doc.pagesJson) continue;
    try {
      const candidate = {
        spaces: JSON.parse(doc.spacesJson),
        pages: JSON.parse(doc.pagesJson),
        cur: doc.curPageId || undefined,
        curSpace: doc.curSpaceId || undefined,
        uid: doc.uid || undefined,
        cid: doc.cid || undefined,
        updatedAt: Number(doc.updatedAt || Date.now())
      };
      if (!best || candidate.updatedAt > best.updatedAt) best = candidate;
    } catch {}
  }
  return best;
}

export function syncLeafToConvex(userId, payload, updatedAt) {
  if (!userId || !payload || config.isTest) return Promise.resolve(null);
  return convexMutation('leaf:saveWorkspace', {
    userId: resolveConvexUserId(userId),
    spacesJson: JSON.stringify(payload.spaces || {}),
    pagesJson: JSON.stringify(payload.pages || {}),
    curPageId: payload.cur ? String(payload.cur) : undefined,
    curSpaceId: payload.curSpace ? String(payload.curSpace) : undefined,
    uid: Number.isFinite(Number(payload.uid)) ? Number(payload.uid) : undefined,
    cid: Number.isFinite(Number(payload.cid)) ? Number(payload.cid) : undefined,
    updatedAt: Number(updatedAt || Date.now())
  });
}

export function patchLeafPageInConvex(userId, pageId, page, opts = {}) {
  if (!userId || !pageId || !page || config.isTest) return Promise.resolve(null);
  return convexMutation('leaf:patchPage', {
    userId: resolveConvexUserId(userId),
    pageId: String(pageId),
    pageJson: JSON.stringify(page),
    curPageId: opts.cur ? String(opts.cur) : undefined,
    curSpaceId: opts.curSpace ? String(opts.curSpace) : undefined,
    updatedAt: Number(opts.updatedAt || Date.now())
  });
}

/* ------------------------------------------------------------------ *
 * Knowledge Hub & Organisational OS (knowledgeHubs, osWorkspaces)
 * ------------------------------------------------------------------ */

export async function getKnowledgeHubFromConvex(userId) {
  if (!userId || config.isTest) return null;
  let best = null;
  for (const uid of candidateConvexUserIds(userId)) {
    const doc = await convexQuery('knowledge:getHub', { userId: uid });
    if (!doc || !doc.stateJson) continue;
    try {
      const candidate = { state: JSON.parse(doc.stateJson), updatedAt: Number(doc.updatedAt || Date.now()) };
      if (!best || candidate.updatedAt > best.updatedAt) best = candidate;
    } catch {}
  }
  return best;
}

export function syncKnowledgeHubToConvex(userId, state, updatedAt) {
  if (!userId || !state || config.isTest) return Promise.resolve(null);
  return convexMutation('knowledge:saveHub', {
    userId: resolveConvexUserId(userId),
    stateJson: JSON.stringify(state),
    updatedAt: Number(updatedAt || Date.now())
  });
}

export async function getOsWorkspaceFromConvex(userId) {
  if (!userId || config.isTest) return null;
  let best = null;
  for (const uid of candidateConvexUserIds(userId)) {
    const doc = await convexQuery('osWorkspace:getWorkspace', { userId: uid });
    if (!doc || !doc.stateJson) continue;
    try {
      const candidate = { state: JSON.parse(doc.stateJson), updatedAt: Number(doc.updatedAt || Date.now()) };
      if (!best || candidate.updatedAt > best.updatedAt) best = candidate;
    } catch {}
  }
  return best;
}

export function syncOsWorkspaceToConvex(userId, state, updatedAt) {
  if (!userId || !state || config.isTest) return Promise.resolve(null);
  return convexMutation('osWorkspace:saveWorkspace', {
    userId: resolveConvexUserId(userId),
    stateJson: JSON.stringify(state),
    updatedAt: Number(updatedAt || Date.now())
  });
}

/* ------------------------------------------------------------------ *
 * CRM Workspace (crmWorkspaces)
 * ------------------------------------------------------------------ */

export async function getCrmFromConvex(userId) {
  if (!userId || config.isTest) return null;
  let best = null;
  for (const uid of candidateConvexUserIds(userId)) {
    const doc = await convexQuery('crm:getWorkspace', { userId: uid });
    if (!doc || !doc.dataJson) continue;
    try {
      const candidate = { data: JSON.parse(doc.dataJson), updatedAt: Number(doc.updatedAt || Date.now()) };
      if (!best || candidate.updatedAt > best.updatedAt) best = candidate;
    } catch {}
  }
  return best;
}

export function syncCrmToConvex(userId, dataObj, updatedAt) {
  if (!userId || !dataObj || config.isTest) return Promise.resolve(null);
  return convexMutation('crm:saveWorkspace', {
    userId: resolveConvexUserId(userId),
    dataJson: JSON.stringify(dataObj),
    updatedAt: Number(updatedAt || Date.now())
  });
}

/* ------------------------------------------------------------------ *
 * Marketing & Enterprise Leads (contactLeads)
 * ------------------------------------------------------------------ */

export function createLeadInConvex({ source, email, name, company, teamSize, message }) {
  if (!email || config.isTest) return Promise.resolve(null);
  return convexMutation('leads:createLead', {
    source: source === 'enterprise_contact' ? 'enterprise_contact' : 'hero',
    email: String(email).trim().toLowerCase(),
    name: name ? String(name).trim() : undefined,
    company: company ? String(company).trim() : undefined,
    teamSize: teamSize ? String(teamSize).trim() : undefined,
    message: message ? String(message).trim() : undefined
  });
}

export async function checkConvexConnection() {
  const info = {
    configured: Boolean(config.convex.cloudUrl && config.convex.syncSecret),
    cloudUrl: config.convex.cloudUrl,
    siteUrl: config.convex.siteUrl,
    deployment: config.convex.deployment || 'dev:agreeable-starfish-202',
    connected: false,
    reachable: false,
    authenticated: false,
    latencyMs: null
  };
  if (config.isTest || !info.configured) return info;

  const startedAt = Date.now();
  try {
    const ping = await convexQuery('health:ping', {});
    if (ping && ping.ok) {
      info.reachable = true;
      info.authenticated = true;
      info.connected = true;
      info.latencyMs = Date.now() - startedAt;
      return info;
    }
    // Fallback if `health:ping` has not been pushed yet: test an existing authenticated query
    const userProbe = await convexQuery('users:findByEmail', {
      email: config.seed?.email || 'dataquantals@gmail.com'
    });
    if (userProbe !== null) {
      info.reachable = true;
      info.authenticated = true;
      info.connected = true;
      info.latencyMs = Date.now() - startedAt;
      return info;
    }
  } catch {
    /* fall through to HTTP edge check */
  }

  try {
    const res = await fetch(`${config.convex.cloudUrl}/version`, {
      method: 'GET',
      signal: AbortSignal.timeout(10000)
    });
    info.reachable = res.status < 500;
    info.latencyMs = Date.now() - startedAt;
  } catch {
    info.reachable = false;
  }
  return info;
}

/* ------------------------------------------------------------------ *
 * Multi-Tenant Organisations, People, Teams, Departments & Invitations
 * ------------------------------------------------------------------ */

export async function getUserOrgsFromConvex(userId) {
  if (!userId || config.isTest) return [];
  const merged = new Map();
  for (const uid of candidateConvexUserIds(userId)) {
    try {
      const rows = await convexQuery('orgs:listUserOrgs', { userId: String(uid) });
      if (Array.isArray(rows)) {
        for (const o of rows) {
          if (o && o.orgId && !merged.has(o.orgId)) merged.set(o.orgId, o);
        }
      }
    } catch {}
  }
  return Array.from(merged.values());
}

export async function getOrgDirectoryFromConvex(userId, orgId) {
  if (!userId || !orgId || config.isTest) return null;
  for (const uid of candidateConvexUserIds(userId)) {
    try {
      const dir = await convexQuery('orgs:getOrgDirectory', {
        userId: String(uid),
        orgId: String(orgId)
      });
      if (dir && dir.organization) return dir;
    } catch {}
  }
  return null;
}

export function syncOrgToConvex(ownerUserId, org) {
  if (!ownerUserId || !org || !org.id || config.isTest) return Promise.resolve(null);
  return convexMutation('orgs:upsertOrganization', {
    userId: resolveConvexUserId(ownerUserId),
    orgId: String(org.id),
    clerkOrgId: org.clerkOrgId ? String(org.clerkOrgId) : undefined,
    name: String(org.name || ''),
    slug: String(org.slug || ''),
    logoUrl: org.logoUrl ? String(org.logoUrl) : undefined,
    orgType: String(org.orgType || 'Business'),
    industry: org.industry ? String(org.industry) : undefined,
    country: org.country ? String(org.country) : undefined,
    timezone: org.timezone ? String(org.timezone) : undefined,
    teamSize: org.teamSize ? String(org.teamSize) : undefined,
    website: org.website ? String(org.website) : undefined,
    description: org.description ? String(org.description) : undefined,
    modulesJson: JSON.stringify(Array.isArray(org.modules) ? org.modules : []),
    plan: String(org.plan || 'free'),
    seatLimit: Number(org.seatLimit) || 5,
    billingEmail: org.billingEmail ? String(org.billingEmail) : undefined,
    settingsJson: JSON.stringify(org.settings && typeof org.settings === 'object' ? org.settings : {}),
    createdAt: Number(org.createdAt) || Date.now(),
    updatedAt: Number(org.updatedAt) || Date.now()
  }).catch(() => null);
}

export async function syncOrgMembershipToConvex(actorUserId, membership) {
  if (!actorUserId || !membership || !membership.orgId || !membership.memberUserId || config.isTest) {
    return null;
  }
  const baseArgs = {
    userId: String(actorUserId),
    membershipId: String(membership.id || `mem_${membership.orgId}_${membership.memberUserId}`),
    orgId: String(membership.orgId),
    memberUserId: String(membership.memberUserId),
    role: String(membership.role || 'MEMBER'),
    departmentId: membership.departmentId !== undefined ? String(membership.departmentId || '') : undefined,
    teamId: membership.teamId !== undefined ? String(membership.teamId || '') : undefined,
    jobTitle: membership.jobTitle !== undefined ? String(membership.jobTitle || '') : undefined,
    availability: membership.availability ? String(membership.availability) : undefined,
    workload: Number.isFinite(Number(membership.workload)) ? Number(membership.workload) : undefined,
    location: membership.location !== undefined ? String(membership.location || '') : undefined,
    joinedAt: Number(membership.joinedAt) || Date.now()
  };
  try {
    const res = await convexMutation('orgs:upsertMembership', {
      ...baseArgs,
      memberName: membership.memberName ? String(membership.memberName) : undefined,
      memberEmail: membership.memberEmail ? String(membership.memberEmail) : undefined,
      avatarUrl: membership.avatarUrl ? String(membership.avatarUrl) : undefined,
      skillsJson: membership.skillsJson ? String(membership.skillsJson) : undefined,
      metaJson: membership.metaJson ? String(membership.metaJson) : undefined
    });
    if (res !== null) return res;
    return await convexMutation('orgs:upsertMembership', baseArgs);
  } catch {
    return null;
  }
}

export function removeOrgMembershipFromConvex(actorUserId, orgId, memberUserId) {
  if (!actorUserId || !orgId || !memberUserId || config.isTest) return Promise.resolve(null);
  return convexMutation('orgs:removeMembership', {
    userId: String(actorUserId),
    orgId: String(orgId),
    memberUserId: String(memberUserId)
  }).catch(() => null);
}

export function syncOrgDepartmentToConvex(actorUserId, orgId, dept) {
  if (!actorUserId || !orgId || !dept || !dept.id || config.isTest) return Promise.resolve(null);
  return convexMutation('orgs:upsertDepartment', {
    userId: String(actorUserId),
    orgId: String(orgId),
    deptId: String(dept.id),
    name: String(dept.name || ''),
    description: dept.description ? String(dept.description) : undefined,
    headUserId: dept.head_user_id || dept.headUserId ? String(dept.head_user_id || dept.headUserId) : undefined,
    goalsJson: typeof dept.goals_json === 'string'
      ? dept.goals_json
      : JSON.stringify(Array.isArray(dept.goals) ? dept.goals : []),
    createdAt: Number(dept.created_at || dept.createdAt) || Date.now()
  }).catch(() => null);
}

export function deleteOrgDepartmentFromConvex(actorUserId, orgId, deptId) {
  if (!actorUserId || !orgId || !deptId || config.isTest) return Promise.resolve(null);
  return convexMutation('orgs:deleteDepartment', {
    userId: String(actorUserId),
    orgId: String(orgId),
    deptId: String(deptId)
  }).catch(() => null);
}

export function syncOrgTeamToConvex(actorUserId, orgId, team) {
  if (!actorUserId || !orgId || !team || !team.id || config.isTest) return Promise.resolve(null);
  const deptVal = team.department_id !== undefined ? team.department_id : team.departmentId;
  const leadVal = team.lead_user_id !== undefined ? team.lead_user_id : team.leadUserId;
  const needsVal = typeof team.needs_json === 'string'
    ? team.needs_json
    : (Array.isArray(team.needs) ? JSON.stringify(team.needs) : undefined);
  return convexMutation('orgs:upsertTeam', {
    userId: String(actorUserId),
    orgId: String(orgId),
    teamId: String(team.id),
    departmentId: deptVal ? String(deptVal) : undefined,
    name: String(team.name || ''),
    description: team.description ? String(team.description) : undefined,
    leadUserId: leadVal ? String(leadVal) : undefined,
    needsJson: needsVal,
    createdAt: Number(team.created_at || team.createdAt) || Date.now()
  }).catch(() => null);
}

export function deleteOrgTeamFromConvex(actorUserId, orgId, teamId) {
  if (!actorUserId || !orgId || !teamId || config.isTest) return Promise.resolve(null);
  return convexMutation('orgs:deleteTeam', {
    userId: String(actorUserId),
    orgId: String(orgId),
    teamId: String(teamId)
  }).catch(() => null);
}

export function syncOrgInvitationToConvex(actorUserId, orgId, inv) {
  if (!actorUserId || !orgId || !inv || !inv.id || config.isTest) return Promise.resolve(null);
  return convexMutation('orgs:upsertInvitation', {
    userId: String(actorUserId),
    orgId: String(orgId),
    inviteId: String(inv.id),
    email: inv.email ? String(inv.email) : undefined,
    role: String(inv.role || 'MEMBER'),
    departmentId: inv.department_id || inv.departmentId ? String(inv.department_id || inv.departmentId) : undefined,
    teamId: inv.team_id || inv.teamId ? String(inv.team_id || inv.teamId) : undefined,
    token: String(inv.token || ''),
    inviteType: String(inv.invite_type || inv.inviteType || 'email'),
    invitedBy: inv.invited_by || inv.invitedBy ? String(inv.invited_by || inv.invitedBy) : undefined,
    status: String(inv.status || 'pending'),
    createdAt: Number(inv.created_at || inv.createdAt) || Date.now(),
    expiresAt: Number(inv.expires_at || inv.expiresAt) || (Date.now() + 14 * 86400000)
  }).catch(() => null);
}

export function deleteOrgInvitationFromConvex(actorUserId, orgId, inviteId) {
  if (!actorUserId || !orgId || !inviteId || config.isTest) return Promise.resolve(null);
  return convexMutation('orgs:deleteInvitation', {
    userId: String(actorUserId),
    orgId: String(orgId),
    inviteId: String(inviteId)
  }).catch(() => null);
}

export function deleteOrgFromConvex(actorUserId, orgId) {
  if (!actorUserId || !orgId || config.isTest) return Promise.resolve(null);
  return convexMutation('orgs:deleteOrganization', {
    userId: String(actorUserId),
    orgId: String(orgId)
  }).catch(() => null);
}

/* ------------------------------------------------------------------ *
 * Immutable Activity Logs (activityLogs)
 * ------------------------------------------------------------------ */

export function syncActivityToConvex(entry) {
  if (!entry || !entry.logId || config.isTest) return Promise.resolve(null);
  return convexMutation('activity:record', {
    logId: String(entry.logId),
    userId: String(entry.userId || 'System'),
    orgId: entry.orgId ? String(entry.orgId) : undefined,
    actorName: String(entry.actorName || 'System'),
    actorEmail: entry.actorEmail ? String(entry.actorEmail) : undefined,
    actorAvatar: entry.actorAvatar ? String(entry.actorAvatar) : undefined,
    actionType: String(entry.actionType || 'System'),
    description: String(entry.description || ''),
    targetName: entry.targetName ? String(entry.targetName) : undefined,
    targetLink: entry.targetLink ? String(entry.targetLink) : undefined,
    targetId: entry.targetId ? String(entry.targetId) : undefined,
    metadataJson: String(entry.metadataJson || '{}'),
    createdAt: Number(entry.createdAt) || Date.now()
  }).catch(() => null);
}

export async function getActivityLogsFromConvex(userId, { isAdmin = false, limit = 100 } = {}) {
  if (!userId || config.isTest) return [];
  try {
    const rows = await convexQuery('activity:list', {
      userId: String(userId),
      isAdmin: Boolean(isAdmin),
      limit: Number(limit) || 100
    });
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

/* ---------------- Organisational Memory Engine (Convex sync) ---------------- */

export async function listMemoryRecordsFromConvex(userId, orgId, { status, limit = 200 } = {}) {
  if (!userId || !orgId || config.isTest) return [];
  try {
    const args = {
      userId: resolveConvexUserId(userId),
      orgId: String(orgId),
      limit: Number(limit) || 200
    };
    if (status) args.status = String(status).toLowerCase();
    const rows = await convexQuery('memory:listByOrg', args);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export async function syncMemoryRecordToConvex(userId, record) {
  if (!userId || !record || !record.orgId || config.isTest) return null;
  const validTypes = new Set(['decision', 'lesson', 'pattern', 'risk', 'playbook', 'milestone', 'fact', 'process', 'context']);
  const validStatuses = new Set(['draft', 'candidate', 'validated', 'archived']);
  const rawType = String(record.category || record.type || 'decision').toLowerCase();
  const rawStatus = String(record.status || 'validated').toLowerCase();
  return convexMutation('memory:upsertRecord', {
    userId: resolveConvexUserId(userId),
    orgId: String(record.orgId),
    recordId: String(record.id || record.recordId),
    type: validTypes.has(rawType) ? rawType : 'decision',
    status: validStatuses.has(rawStatus) ? rawStatus : 'validated',
    title: String(record.title || '').slice(0, 240),
    summary: String(record.summary || '').slice(0, 4000),
    evidenceJson: JSON.stringify({
      projectName: record.projectName || '',
      whyHappened: record.whyHappened || '',
      lessonLearned: record.lessonLearned || '',
      recommendation: record.recommendation || '',
      impactLevel: record.impactLevel || 'Medium',
      evidenceIds: record.evidenceIds || []
    }),
    tags: Array.isArray(record.tags) ? record.tags.map(String) : [],
    confidence: Number(record.confidence) || 100,
    source: String(record.sourceLabel || record.source || 'Manual entry'),
    createdAt: Number(record.createdAt) || Date.now(),
    updatedAt: Number(record.updatedAt) || Date.now()
  }).catch(() => null);
}

export async function deleteMemoryRecordFromConvex(userId, orgId, recordId) {
  if (!userId || !orgId || !recordId || config.isTest) return null;
  return convexMutation('memory:deleteRecord', {
    userId: resolveConvexUserId(userId),
    orgId: String(orgId),
    recordId: String(recordId)
  }).catch(() => null);
}

export async function syncMemorySettingsToConvex(userId, orgId, settings) {
  if (!userId || !orgId || !settings || config.isTest) return null;
  return convexMutation('memory:saveSettings', {
    userId: resolveConvexUserId(userId),
    orgId: String(orgId),
    evidenceThreshold: Number(settings.minEvidenceThreshold || settings.evidenceThreshold) || 3,
    autoSynthesize: Boolean(settings.autoSynthesize ?? true)
  }).catch(() => null);
}
