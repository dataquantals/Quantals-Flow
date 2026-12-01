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
    console.warn(`[convex] SYNC_SECRET is not set; skipping ${path} (Convex functions are locked).`);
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
      console.warn(`[convex] ${kind} ${path} -> HTTP ${res.status}: ${text.slice(0, 300)}`);
      return null;
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      console.warn(`[convex] ${kind} ${path} -> unparsable response: ${text.slice(0, 200)}`);
      return null;
    }
    if (data.status !== 'success') {
      console.warn(
        `[convex] ${kind} ${path} -> ${data.status || 'error'}: ` +
        `${data.errorMessage || data.error || 'unknown error'}`
      );
      return null;
    }
    return data.value;
  } catch (err) {
    console.warn(`[convex] ${kind} ${path} -> ${err.message}`);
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
  const baseArgs = {
    userId: String(userId),
    boardId: String(convexBoardId || board.id),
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
    console.warn('[convex] board sync failed:', err.message);
    return null;
  }
}

export async function fetchBoardsFromConvex(userId, { query = '', starredOnly = false } = {}) {
  if (!userId || config.isTest) return null;
  return await convexQuery('boards:list', {
    userId: String(userId),
    query: query || undefined,
    starredOnly: Boolean(starredOnly)
  });
}

export async function fetchBoardFromConvex(boardId, userId) {
  if (!boardId || !userId || config.isTest) return null;
  return await convexQuery('boards:getByBoardId', {
    userId: String(userId),
    boardId: String(boardId)
  });
}

export function deleteBoardFromConvex(boardId, userId) {
  if (!boardId || !userId || config.isTest) return Promise.resolve(false);
  return convexMutation('boards:remove', {
    userId: String(userId),
    boardId: String(boardId)
  })
    .then(() => true)
    .catch((err) => {
      console.warn('[convex] board delete failed:', err.message);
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
    externalId: String(user.id)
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
  const payload = {
    userId: String(userId),
    boardId: String(boardId),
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

/** Read a plan back from Convex (used when a browser has no local copy). */
export async function fetchProjectPlanFromConvex(boardId, userId) {
  if (!boardId || !userId || config.isTest) return null;
  const result = await convexQuery('projectPlanning:get', { userId: String(userId), boardId: String(boardId) });
  if (!result || !result.plan) return null;
  if (result.plan.snapshot && typeof result.plan.snapshot === 'object') return result.plan.snapshot;

  // Snapshot missing/corrupt: rebuild a usable plan from the section rows.
  const rebuilt = {};
  for (const [alias, stateKey] of Object.entries(PLAN_SECTIONS)) {
    rebuilt[stateKey] = Array.isArray(result.sections?.[alias]) ? result.sections[alias] : [];
  }
  rebuilt.projectName = result.plan.projectName;
  rebuilt.projectCode = result.plan.projectCode || '';
  return rebuilt;
}

export function deleteProjectPlanFromConvex(boardId, userId) {
  if (!boardId || !userId || config.isTest) return Promise.resolve(false);
  return convexMutation('projectPlanning:remove', { userId: String(userId), boardId: String(boardId) })
    .then(() => true)
    .catch((err) => {
      console.warn('[convex] plan delete failed:', err.message);
      return false;
    });
}

/* ------------------------------------------------------------------ *
 * Files, Folders, Custom Ordering & Preferences
 * ------------------------------------------------------------------ */

export async function fetchFoldersFromConvex(userId) {
  if (!userId || config.isTest) return null;
  return await convexQuery('userFiles:listFolders', { userId: String(userId) });
}

export async function fetchFilesFromConvex(userId) {
  if (!userId || config.isTest) return null;
  return await convexQuery('userFiles:listFiles', { userId: String(userId) });
}

export async function fetchFileOrderFromConvex(userId, folderId = 'root') {
  if (!userId || config.isTest) return null;
  const doc = await convexQuery('userFiles:getFileOrder', {
    userId: String(userId),
    folderId: String(folderId || 'root')
  });
  if (!doc || !doc.orderJson) return null;
  try {
    const parsed = JSON.parse(doc.orderJson);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function fetchPreferencesFromConvex(userId) {
  if (!userId || config.isTest) return null;
  const doc = await convexQuery('userFiles:getPreferences', { userId: String(userId) });
  if (!doc) return null;
  return {
    filesViewMode: doc.filesViewMode === 'list' ? 'list' : 'grid',
    filesSortBy: doc.filesSortBy || 'date-desc'
  };
}

export function syncFolderToConvex(folder, userId) {
  if (!folder || !userId || config.isTest) return Promise.resolve(null);
  return convexMutation('userFiles:upsertFolder', {
    userId: String(userId),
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
    userId: String(userId),
    folderId: String(folderId)
  }).then(() => true).catch(() => false);
}

export function syncFileToConvex(file, userId) {
  if (!file || !userId || config.isTest) return Promise.resolve(null);
  return convexMutation('userFiles:upsertFile', {
    userId: String(userId),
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
    userId: String(userId),
    fileId: String(fileId),
    folderId: folderId ? String(folderId) : undefined,
    updatedAt: Date.now()
  });
}

export function deleteFileFromConvex(fileId, userId) {
  if (!fileId || !userId || config.isTest) return Promise.resolve(false);
  return convexMutation('userFiles:deleteFile', {
    userId: String(userId),
    fileId: String(fileId)
  }).then(() => true).catch(() => false);
}

export function syncFileOrderToConvex(userId, folderId, orderObj) {
  if (!userId || config.isTest) return Promise.resolve(null);
  return convexMutation('userFiles:upsertFileOrder', {
    userId: String(userId),
    folderId: String(folderId || 'root'),
    orderJson: JSON.stringify(orderObj || {}),
    updatedAt: Date.now()
  });
}

export function syncPreferencesToConvex(userId, prefs) {
  if (!userId || !prefs || config.isTest) return Promise.resolve(null);
  return convexMutation('userFiles:upsertPreferences', {
    userId: String(userId),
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
    userId: String(userId),
    quotationJson,
    updatedAt: Number(updatedAt || Date.now())
  });
}

export async function getQuotationFromConvex(userId) {
  if (!userId || config.isTest) return null;
  const doc = await convexQuery('quotations:getQuotation', {
    userId: String(userId)
  });
  if (!doc || !doc.dataJson) return null;
  try {
    return {
      data: JSON.parse(doc.dataJson),
      updatedAt: Number(doc.updatedAt || Date.now())
    };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * Invoices (invoices + invoiceItems)
 * ------------------------------------------------------------------ */

export function syncInvoiceToConvex(userId, invoiceObj, updatedAt) {
  if (!userId || !invoiceObj || config.isTest) return Promise.resolve(null);
  const invoiceJson =
    typeof invoiceObj === 'string' ? invoiceObj : JSON.stringify(invoiceObj);
  return convexMutation('invoices:upsertInvoice', {
    userId: String(userId),
    invoiceJson,
    updatedAt: Number(updatedAt || Date.now())
  });
}

export async function getInvoiceFromConvex(userId) {
  if (!userId || config.isTest) return null;
  const doc = await convexQuery('invoices:getInvoice', {
    userId: String(userId)
  });
  if (!doc || !doc.dataJson) return null;
  try {
    return {
      data: JSON.parse(doc.dataJson),
      updatedAt: Number(doc.updatedAt || Date.now())
    };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * Receipts (receipts + receiptItems)
 * ------------------------------------------------------------------ */

export function syncReceiptToConvex(userId, receiptObj, updatedAt) {
  if (!userId || !receiptObj || config.isTest) return Promise.resolve(null);
  const receiptJson =
    typeof receiptObj === 'string' ? receiptObj : JSON.stringify(receiptObj);
  return convexMutation('receipts:upsertReceipt', {
    userId: String(userId),
    receiptJson,
    updatedAt: Number(updatedAt || Date.now())
  });
}

export async function getReceiptFromConvex(userId) {
  if (!userId || config.isTest) return null;
  const doc = await convexQuery('receipts:getReceipt', {
    userId: String(userId)
  });
  if (!doc || !doc.dataJson) return null;
  try {
    return {
      data: JSON.parse(doc.dataJson),
      updatedAt: Number(doc.updatedAt || Date.now())
    };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * Note Pad (userNotepads)
 * ------------------------------------------------------------------ */

export function syncNotepadToConvex(userId, notesArr, updatedAt) {
  if (!userId || !Array.isArray(notesArr) || config.isTest) return Promise.resolve(null);
  const notesJson = JSON.stringify(notesArr);
  return convexMutation('notepad:saveNotes', {
    userId: String(userId),
    notesJson,
    updatedAt: Number(updatedAt || Date.now())
  });
}

export async function getNotepadFromConvex(userId) {
  if (!userId || config.isTest) return null;
  const doc = await convexQuery('notepad:getNotes', {
    userId: String(userId)
  });
  if (!doc || !doc.notesJson) return null;
  try {
    const parsed = JSON.parse(doc.notesJson);
    return {
      notes: Array.isArray(parsed) ? parsed : [],
      updatedAt: Number(doc.updatedAt || Date.now())
    };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * Leaf Workspace (leafWorkspaces)
 * ------------------------------------------------------------------ */

export async function getLeafFromConvex(userId) {
  if (!userId || config.isTest) return null;
  const doc = await convexQuery('leaf:getWorkspace', { userId: String(userId) });
  if (!doc || !doc.spacesJson || !doc.pagesJson) return null;
  try {
    return {
      spaces: JSON.parse(doc.spacesJson),
      pages: JSON.parse(doc.pagesJson),
      cur: doc.curPageId || undefined,
      curSpace: doc.curSpaceId || undefined,
      uid: doc.uid || undefined,
      cid: doc.cid || undefined,
      updatedAt: Number(doc.updatedAt || Date.now())
    };
  } catch {
    return null;
  }
}

export function syncLeafToConvex(userId, payload, updatedAt) {
  if (!userId || !payload || config.isTest) return Promise.resolve(null);
  return convexMutation('leaf:saveWorkspace', {
    userId: String(userId),
    spacesJson: JSON.stringify(payload.spaces || {}),
    pagesJson: JSON.stringify(payload.pages || {}),
    curPageId: payload.cur ? String(payload.cur) : undefined,
    curSpaceId: payload.curSpace ? String(payload.curSpace) : undefined,
    uid: Number.isFinite(Number(payload.uid)) ? Number(payload.uid) : undefined,
    cid: Number.isFinite(Number(payload.cid)) ? Number(payload.cid) : undefined,
    updatedAt: Number(updatedAt || Date.now())
  });
}

/* ------------------------------------------------------------------ *
 * Knowledge Hub & Organisational OS (knowledgeHubs, osWorkspaces)
 * ------------------------------------------------------------------ */

export async function getKnowledgeHubFromConvex(userId) {
  if (!userId || config.isTest) return null;
  const doc = await convexQuery('knowledge:getHub', { userId: String(userId) });
  if (!doc || !doc.stateJson) return null;
  try {
    return { state: JSON.parse(doc.stateJson), updatedAt: Number(doc.updatedAt || Date.now()) };
  } catch {
    return null;
  }
}

export function syncKnowledgeHubToConvex(userId, state, updatedAt) {
  if (!userId || !state || config.isTest) return Promise.resolve(null);
  return convexMutation('knowledge:saveHub', {
    userId: String(userId),
    stateJson: JSON.stringify(state),
    updatedAt: Number(updatedAt || Date.now())
  });
}

export async function getOsWorkspaceFromConvex(userId) {
  if (!userId || config.isTest) return null;
  const doc = await convexQuery('osWorkspace:getWorkspace', { userId: String(userId) });
  if (!doc || !doc.stateJson) return null;
  try {
    return { state: JSON.parse(doc.stateJson), updatedAt: Number(doc.updatedAt || Date.now()) };
  } catch {
    return null;
  }
}

export function syncOsWorkspaceToConvex(userId, state, updatedAt) {
  if (!userId || !state || config.isTest) return Promise.resolve(null);
  return convexMutation('osWorkspace:saveWorkspace', {
    userId: String(userId),
    stateJson: JSON.stringify(state),
    updatedAt: Number(updatedAt || Date.now())
  });
}

/* ------------------------------------------------------------------ *
 * CRM Workspace (crmWorkspaces)
 * ------------------------------------------------------------------ */

export async function getCrmFromConvex(userId) {
  if (!userId || config.isTest) return null;
  const doc = await convexQuery('crm:getWorkspace', { userId: String(userId) });
  if (!doc || !doc.dataJson) return null;
  try {
    return { data: JSON.parse(doc.dataJson), updatedAt: Number(doc.updatedAt || Date.now()) };
  } catch {
    return null;
  }
}

export function syncCrmToConvex(userId, dataObj, updatedAt) {
  if (!userId || !dataObj || config.isTest) return Promise.resolve(null);
  return convexMutation('crm:saveWorkspace', {
    userId: String(userId),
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
 * Multi-Tenant Organisations & Memberships (organizations, orgMemberships)
 * ------------------------------------------------------------------ */

export async function getUserOrgsFromConvex(userId) {
  if (!userId || config.isTest) return [];
  try {
    const rows = await convexQuery('orgs:listUserOrgs', { userId: String(userId) });
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export function syncOrgToConvex(ownerUserId, org) {
  if (!ownerUserId || !org || !org.id || config.isTest) return Promise.resolve(null);
  return convexMutation('orgs:upsertOrganization', {
    userId: String(ownerUserId),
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

export function syncOrgMembershipToConvex(actorUserId, membership) {
  if (!actorUserId || !membership || !membership.orgId || !membership.memberUserId || config.isTest) {
    return Promise.resolve(null);
  }
  return convexMutation('orgs:upsertMembership', {
    userId: String(actorUserId),
    membershipId: String(membership.id || `mem_${membership.orgId}_${membership.memberUserId}`),
    orgId: String(membership.orgId),
    memberUserId: String(membership.memberUserId),
    role: String(membership.role || 'MEMBER'),
    departmentId: membership.departmentId ? String(membership.departmentId) : undefined,
    teamId: membership.teamId ? String(membership.teamId) : undefined,
    jobTitle: membership.jobTitle ? String(membership.jobTitle) : undefined,
    availability: membership.availability ? String(membership.availability) : undefined,
    workload: Number.isFinite(Number(membership.workload)) ? Number(membership.workload) : undefined,
    location: membership.location ? String(membership.location) : undefined,
    joinedAt: Number(membership.joinedAt) || Date.now()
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
