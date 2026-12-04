import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

/**
 * Entity row shared by every project-planning collection.
 *
 * `entityId` is the client-side id (e.g. TSK-101, res-3, MS-1) and is stable
 * across saves, so re-syncing a plan upserts rows instead of duplicating them.
 * `dataJson` keeps the full original object so nothing is lost if the client
 * adds fields, while the typed columns below make the data queryable from the
 * Convex dashboard and from server-side helpers.
 */
const planningEntity = {
  boardId: v.string(),
  // Owner (session user id). Optional only so pre-isolation rows still validate;
  // convex/migrations.js:claimLegacy backfills them and every function filters on it.
  userId: v.optional(v.string()),
  entityId: v.string(),
  position: v.number(),
  title: v.optional(v.string()),
  status: v.optional(v.string()),
  owner: v.optional(v.string()),
  date: v.optional(v.string()),
  dataJson: v.string(),
  updatedAt: v.number()
};

const planningIndexes = (table) =>
  table
    .index('by_board', ['boardId'])
    .index('by_board_entity', ['boardId', 'entityId'])
    .index('by_user', ['userId']);

export default defineSchema({
  users: defineTable({
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    role: v.optional(v.string()),
    title: v.optional(v.string()),
    company: v.optional(v.string()),
    bio: v.optional(v.string()),
    passwordHash: v.optional(v.string()),
    externalId: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    avatarStorageId: v.optional(v.string()),
    onboardingCompletedAt: v.optional(v.number()),
    createdAt: v.optional(v.number())
  })
    .index('by_email', ['email']),

  sessions: defineTable({
    token: v.string(),
    userId: v.string(),
    email: v.string(),
    name: v.string(),
    role: v.string(),
    title: v.optional(v.string()),
    company: v.optional(v.string()),
    bio: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    avatarStorageId: v.optional(v.string()),
    createdAt: v.number(),
    expiresAt: v.number()
  })
    .index('by_token', ['token'])
    .index('by_user', ['userId'])
    .index('by_expires', ['expiresAt']),

  boards: defineTable({
    boardId: v.string(),
    userId: v.optional(v.string()),
    title: v.string(),
    category: v.string(),
    starred: v.boolean(),
    stateVersion: v.optional(v.number()),
    stateJson: v.string(),
    createdAt: v.number(),
    updatedAt: v.number()
  })
    .index('by_board_id', ['boardId'])
    .index('by_user', ['userId'])
    .index('by_updated_at', ['updatedAt']),

  boardVersions: defineTable({
    versionId: v.string(),
    boardId: v.string(),
    userId: v.optional(v.string()),
    label: v.string(),
    snapshotData: v.string(),
    createdBy: v.string(),
    createdAt: v.number()
  })
    .index('by_board_id', ['boardId'])
    .index('by_board_created', ['boardId', 'createdAt']),

  userBoardActivity: defineTable({
    userId: v.string(),
    workspaceId: v.string(),
    boardId: v.string(),
    lastOpenedAt: v.number(),
    lastActiveModule: v.optional(v.string())
  })
    .index('by_user_workspace_lastOpened', ['userId', 'workspaceId', 'lastOpenedAt'])
    .index('by_user_board', ['userId', 'boardId']),

  /* ------------------------------------------------------------------ *
   * Project Planning workspace (one row per board, plus one collection
   * per plan section). Mirrors SQLite `project_plans` and the browser
   * plan so the data is queryable in Convex instead of living only in
   * a stateJson blob / localStorage.
   * ------------------------------------------------------------------ */
  projectPlans: defineTable({
    boardId: v.string(),
    userId: v.optional(v.string()),
    projectName: v.string(),
    projectCode: v.optional(v.string()),
    activeSprint: v.optional(v.string()),
    baseBudget: v.optional(v.number()),
    currency: v.optional(v.string()),
    owner: v.optional(v.string()),
    status: v.optional(v.string()),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
    stateVersion: v.optional(v.number()),
    // Authoritative full snapshot, so a client with a cold cache can restore
    // the exact plan (including UI state) in one read.
    snapshotJson: v.string(),
    taskCount: v.number(),
    milestoneCount: v.number(),
    resourceCount: v.number(),
    updatedAt: v.number()
  })
    .index('by_board_id', ['boardId'])
    .index('by_user', ['userId'])
    .index('by_updated_at', ['updatedAt']),

  projectPhases: planningIndexes(defineTable(planningEntity)),
  projectTasks: planningIndexes(defineTable(planningEntity)),
  projectMilestones: planningIndexes(defineTable(planningEntity)),
  projectResources: planningIndexes(defineTable(planningEntity)),
  projectTimesheets: planningIndexes(defineTable(planningEntity)),
  projectWikiPages: planningIndexes(defineTable(planningEntity)),
  projectFiles: planningIndexes(defineTable(planningEntity)),
  projectRaidItems: planningIndexes(defineTable(planningEntity)),
  projectChangeRequests: planningIndexes(defineTable(planningEntity)),

  /* ------------------------------------------------------------------ *
   * Files Manager, 3D Manila Folders, Custom Ordering & Preferences
   * ------------------------------------------------------------------ */
  userFolders: defineTable({
    folderId: v.string(),
    userId: v.string(),
    name: v.string(),
    parentId: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId'])
    .index('by_user_folder', ['userId', 'folderId'])
    .index('by_user_parent', ['userId', 'parentId']),

  userFiles: defineTable({
    fileId: v.string(),
    userId: v.string(),
    folderId: v.optional(v.string()),
    name: v.string(),
    mimeType: v.string(),
    size: v.number(),
    extension: v.string(),
    url: v.string(),
    publicId: v.optional(v.string()),
    resourceType: v.optional(v.string()),
    visibility: v.string(),
    uploadedBy: v.string(),
    createdAt: v.number(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId'])
    .index('by_user_file', ['userId', 'fileId'])
    .index('by_user_folder', ['userId', 'folderId']),

  userFileOrders: defineTable({
    userId: v.string(),
    folderId: v.string(),
    orderJson: v.string(),
    updatedAt: v.number()
  })
    .index('by_user_folder', ['userId', 'folderId']),

  userPreferences: defineTable({
    userId: v.string(),
    filesViewMode: v.string(),
    filesSortBy: v.string(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId']),

  /* ================================================================== *
   * Quotations (header document + individual line items)
   * ================================================================== */
  quotations: defineTable({
    userId: v.string(),
    quotationNumber: v.string(),
    companyName: v.string(),
    tagline: v.optional(v.string()),
    companyAddress1: v.optional(v.string()),
    companyAddress2: v.optional(v.string()),
    companyPhone: v.optional(v.string()),
    logoUrl: v.optional(v.string()),
    logoStorageId: v.optional(v.string()),
    date: v.string(),
    customerId: v.optional(v.string()),
    validUntil: v.optional(v.string()),
    preparedBy: v.optional(v.string()),
    toName: v.optional(v.string()),
    toOrg: v.optional(v.string()),
    toAddr1: v.optional(v.string()),
    toAddr2: v.optional(v.string()),
    toPhone: v.optional(v.string()),
    comments: v.optional(v.string()),
    salesperson: v.optional(v.string()),
    poNumber: v.optional(v.string()),
    shipDate: v.optional(v.string()),
    shipVia: v.optional(v.string()),
    fob: v.optional(v.string()),
    terms: v.optional(v.string()),
    notes: v.optional(v.string()),
    footer: v.optional(v.string()),
    taxRate: v.number(),
    other: v.number(),
    subtotal: v.number(),
    salesTax: v.number(),
    total: v.number(),
    itemCount: v.number(),
    dataJson: v.string(),
    createdAt: v.number(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId'])
    .index('by_user_qno', ['userId', 'quotationNumber'])
    .index('by_user_updated', ['userId', 'updatedAt']),

  quotationItems: defineTable({
    userId: v.string(),
    quotationNumber: v.string(),
    lineIndex: v.number(),
    quantity: v.number(),
    description: v.string(),
    unitPrice: v.number(),
    taxable: v.boolean(),
    amount: v.number(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId'])
    .index('by_user_qno', ['userId', 'quotationNumber'])
    .index('by_user_updated', ['userId', 'updatedAt']),

  /* ================================================================== *
   * Invoices (header document + individual line items)
   * ================================================================== */
  invoices: defineTable({
    userId: v.string(),
    invoiceNumber: v.string(),
    companyName: v.string(),
    tagline: v.optional(v.string()),
    companyAddress1: v.optional(v.string()),
    companyAddress2: v.optional(v.string()),
    companyPhone: v.optional(v.string()),
    logoUrl: v.optional(v.string()),
    logoStorageId: v.optional(v.string()),
    date: v.string(),
    customerId: v.optional(v.string()),
    dueDate: v.optional(v.string()),
    preparedBy: v.optional(v.string()),
    toName: v.optional(v.string()),
    toOrg: v.optional(v.string()),
    toAddr1: v.optional(v.string()),
    toAddr2: v.optional(v.string()),
    toPhone: v.optional(v.string()),
    comments: v.optional(v.string()),
    salesperson: v.optional(v.string()),
    poNumber: v.optional(v.string()),
    shipDate: v.optional(v.string()),
    shipVia: v.optional(v.string()),
    fob: v.optional(v.string()),
    terms: v.optional(v.string()),
    notes: v.optional(v.string()),
    footer: v.optional(v.string()),
    taxRate: v.number(),
    other: v.number(),
    subtotal: v.number(),
    salesTax: v.number(),
    total: v.number(),
    itemCount: v.number(),
    dataJson: v.string(),
    createdAt: v.number(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId'])
    .index('by_user_ino', ['userId', 'invoiceNumber'])
    .index('by_user_updated', ['userId', 'updatedAt']),

  invoiceItems: defineTable({
    userId: v.string(),
    invoiceNumber: v.string(),
    lineIndex: v.number(),
    quantity: v.number(),
    description: v.string(),
    unitPrice: v.number(),
    taxable: v.boolean(),
    amount: v.number(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId'])
    .index('by_user_ino', ['userId', 'invoiceNumber'])
    .index('by_user_updated', ['userId', 'updatedAt']),

  /* ================================================================== *
   * Receipts (header document + individual line items)
   * ================================================================== */
  receipts: defineTable({
    userId: v.string(),
    receiptNumber: v.string(),
    companyName: v.string(),
    tagline: v.optional(v.string()),
    companyAddress1: v.optional(v.string()),
    companyAddress2: v.optional(v.string()),
    companyPhone: v.optional(v.string()),
    logoUrl: v.optional(v.string()),
    logoStorageId: v.optional(v.string()),
    date: v.string(),
    customerId: v.optional(v.string()),
    validUntil: v.optional(v.string()),
    preparedBy: v.optional(v.string()),
    toName: v.optional(v.string()),
    toOrg: v.optional(v.string()),
    toAddr1: v.optional(v.string()),
    toAddr2: v.optional(v.string()),
    toPhone: v.optional(v.string()),
    comments: v.optional(v.string()),
    salesperson: v.optional(v.string()),
    poNumber: v.optional(v.string()),
    shipDate: v.optional(v.string()),
    shipVia: v.optional(v.string()),
    fob: v.optional(v.string()),
    terms: v.optional(v.string()),
    notes: v.optional(v.string()),
    footer: v.optional(v.string()),
    taxRate: v.number(),
    other: v.number(),
    subtotal: v.number(),
    salesTax: v.number(),
    total: v.number(),
    itemCount: v.number(),
    dataJson: v.string(),
    createdAt: v.number(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId'])
    .index('by_user_rno', ['userId', 'receiptNumber'])
    .index('by_user_updated', ['userId', 'updatedAt']),

  receiptItems: defineTable({
    userId: v.string(),
    receiptNumber: v.string(),
    lineIndex: v.number(),
    quantity: v.number(),
    description: v.string(),
    unitPrice: v.number(),
    taxable: v.boolean(),
    amount: v.number(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId'])
    .index('by_user_rno', ['userId', 'receiptNumber'])
    .index('by_user_updated', ['userId', 'updatedAt']),

  /* ================================================================== *
   * Note Pad (typed & drawn notes per user)
   * ================================================================== */
  userNotepads: defineTable({
    userId: v.string(),
    notesJson: v.string(),
    noteCount: v.number(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId']),

  /* ================================================================== *
   * Leaf Workspace (collaborative docs, spaces & pages per user)
   * ================================================================== */
  leafWorkspaces: defineTable({
    userId: v.string(),
    spacesJson: v.string(),
    pagesJson: v.string(),
    curPageId: v.optional(v.string()),
    curSpaceId: v.optional(v.string()),
    uid: v.optional(v.number()),
    cid: v.optional(v.number()),
    spaceCount: v.optional(v.number()),
    pageCount: v.optional(v.number()),
    updatedAt: v.number()
  })
    .index('by_user', ['userId']),

  leafPages: defineTable({
    userId: v.string(),
    pageId: v.string(),
    spaceId: v.string(),
    parentId: v.optional(v.string()),
    title: v.string(),
    icon: v.optional(v.string()),
    status: v.string(),
    html: v.string(),
    author: v.string(),
    starred: v.boolean(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId'])
    .index('by_user_page', ['userId', 'pageId'])
    .index('by_user_space', ['userId', 'spaceId']),

  /* ================================================================== *
   * Knowledge Hub & Organisational OS Workspaces
   * ================================================================== */
  knowledgeHubs: defineTable({
    userId: v.string(),
    stateJson: v.string(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId']),

  osWorkspaces: defineTable({
    userId: v.string(),
    stateJson: v.string(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId']),

  /* ================================================================== *
   * CRM Workspace (snapshot + normalized queryable entity tables)
   * ================================================================== */
  crmWorkspaces: defineTable({
    userId: v.string(),
    dataJson: v.string(),
    contactCount: v.optional(v.number()),
    dealCount: v.optional(v.number()),
    updatedAt: v.number()
  })
    .index('by_user', ['userId']),

  crmContacts: defineTable({
    userId: v.string(),
    contactId: v.string(),
    name: v.string(),
    company: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    source: v.optional(v.string()),
    status: v.string(),
    score: v.number(),
    owner: v.optional(v.string()),
    tags: v.array(v.string()),
    note: v.optional(v.string()),
    created: v.string(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId'])
    .index('by_user_contact', ['userId', 'contactId']),

  crmDeals: defineTable({
    userId: v.string(),
    dealId: v.string(),
    contactId: v.string(),
    title: v.string(),
    value: v.number(),
    stage: v.string(),
    created: v.string(),
    closed: v.optional(v.string()),
    updatedAt: v.number()
  })
    .index('by_user', ['userId'])
    .index('by_user_stage', ['userId', 'stage'])
    .index('by_user_deal', ['userId', 'dealId']),

  crmMessages: defineTable({
    userId: v.string(),
    messageId: v.string(),
    contactId: v.string(),
    channel: v.string(),
    dir: v.string(),
    text: v.string(),
    at: v.string(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId'])
    .index('by_user_contact', ['userId', 'contactId']),

  crmAppointments: defineTable({
    userId: v.string(),
    apptId: v.string(),
    contactId: v.string(),
    title: v.string(),
    date: v.string(),
    time: v.string(),
    duration: v.number(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId'])
    .index('by_user_date', ['userId', 'date']),

  crmTasks: defineTable({
    userId: v.string(),
    taskId: v.string(),
    contactId: v.string(),
    text: v.string(),
    due: v.string(),
    done: v.boolean(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId'])
    .index('by_user_done', ['userId', 'done']),

  crmWorkflows: defineTable({
    userId: v.string(),
    workflowId: v.string(),
    name: v.string(),
    active: v.boolean(),
    runs: v.number(),
    triggerJson: v.string(),
    stepsJson: v.string(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId']),

  crmCampaigns: defineTable({
    userId: v.string(),
    campaignId: v.string(),
    name: v.string(),
    channel: v.string(),
    tag: v.optional(v.string()),
    subject: v.optional(v.string()),
    body: v.string(),
    status: v.string(),
    sent: v.number(),
    opened: v.number(),
    clicked: v.number(),
    at: v.string(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId']),

  crmActivity: defineTable({
    userId: v.string(),
    position: v.number(),
    text: v.string(),
    at: v.string(),
    updatedAt: v.number()
  })
    .index('by_user', ['userId']),

  /* ================================================================== *
   * Marketing / Enterprise Contact Leads
   * ================================================================== */
  contactLeads: defineTable({
    source: v.union(v.literal('hero'), v.literal('enterprise_contact')),
    email: v.string(),
    name: v.optional(v.string()),
    company: v.optional(v.string()),
    teamSize: v.optional(v.string()),
    message: v.optional(v.string()),
    createdAt: v.number()
  })
    .index('by_email', ['email']),

  /* ================================================================== *
   * Multi-Tenant Organisations & RBAC Memberships
   * ================================================================== */
  organizations: defineTable({
    orgId: v.string(),
    ownerUserId: v.string(),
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
  })
    .index('by_org_id', ['orgId'])
    .index('by_owner', ['ownerUserId'])
    .index('by_slug', ['slug']),

  orgMemberships: defineTable({
    membershipId: v.string(),
    orgId: v.string(),
    userId: v.string(),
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
    joinedAt: v.number(),
    updatedAt: v.optional(v.number())
  })
    .index('by_org', ['orgId'])
    .index('by_user', ['userId'])
    .index('by_org_user', ['orgId', 'userId']),

  orgDepartments: defineTable({
    deptId: v.string(),
    orgId: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    headUserId: v.optional(v.string()),
    goalsJson: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number()
  })
    .index('by_org', ['orgId'])
    .index('by_org_dept', ['orgId', 'deptId']),

  orgTeams: defineTable({
    teamId: v.string(),
    orgId: v.string(),
    departmentId: v.optional(v.string()),
    name: v.string(),
    description: v.optional(v.string()),
    leadUserId: v.optional(v.string()),
    needsJson: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number()
  })
    .index('by_org', ['orgId'])
    .index('by_org_team', ['orgId', 'teamId']),

  orgInvitations: defineTable({
    inviteId: v.string(),
    orgId: v.string(),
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
  })
    .index('by_org', ['orgId'])
    .index('by_org_invite', ['orgId', 'inviteId'])
    .index('by_token', ['token']),

  /* ================================================================== *
   * Immutable Activity / Audit Logs
   * ================================================================== */
  activityLogs: defineTable({
    logId: v.string(),
    userId: v.string(),
    orgId: v.optional(v.string()),
    actorName: v.string(),
    actorEmail: v.optional(v.string()),
    actorAvatar: v.optional(v.string()),
    actionType: v.string(),
    description: v.string(),
    targetName: v.optional(v.string()),
    targetLink: v.optional(v.string()),
    targetId: v.optional(v.string()),
    metadataJson: v.string(),
    createdAt: v.number()
  })
    .index('by_user', ['userId'])
    .index('by_created', ['createdAt'])
    .index('by_action', ['actionType']),

  /* ================================================================== *
   * Backup, Disaster Recovery & Restore Subsystem
   * ================================================================== */
  backupJobs: defineTable({
    jobId: v.string(),
    backupId: v.optional(v.string()),
    operationType: v.string(), // 'backup' | 'restore' | 'retention' | 'verify'
    backupType: v.string(), // 'full' | 'incremental' | 'pre_restore' | 'selective_restore' | 'full_restore' | 'test_restore'
    triggerType: v.string(), // 'automatic' | 'scheduled' | 'manual' | 'pre_restore'
    source: v.string(),
    destination: v.string(),
    status: v.string(), // 'queued' | 'running' | 'retrying' | 'completed' | 'partial' | 'failed' | 'interrupted'
    idempotencyKey: v.optional(v.string()),
    scopeJson: v.optional(v.string()),
    recordsProcessed: v.number(),
    filesProcessed: v.number(),
    sizeBytes: v.number(),
    checksum: v.optional(v.string()),
    verificationStatus: v.string(), // 'pending' | 'verified' | 'failed' | 'skipped'
    verificationJson: v.optional(v.string()),
    retryCount: v.number(),
    maxRetries: v.number(),
    nextRetryAt: v.optional(v.number()),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    durationMs: v.number(),
    errorDetails: v.optional(v.string()),
    actorId: v.string(),
    createdAt: v.number(),
    updatedAt: v.number()
  })
    .index('by_job_id', ['jobId'])
    .index('by_status', ['status'])
    .index('by_created', ['createdAt'])
    .index('by_idempotency', ['idempotencyKey']),

  backupSnapshots: defineTable({
    backupId: v.string(),
    jobId: v.string(),
    backupType: v.string(),
    triggerType: v.string(),
    source: v.string(),
    destination: v.string(),
    status: v.string(),
    schemaVersion: v.number(),
    storageProvider: v.string(),
    convexStorageId: v.optional(v.string()),
    localPath: v.optional(v.string()),
    s3Key: v.optional(v.string()),
    checksum: v.string(),
    sizeBytes: v.number(),
    recordsCount: v.number(),
    filesCount: v.number(),
    tablesJson: v.string(),
    mediaManifestJson: v.string(),
    verificationStatus: v.string(),
    verifiedAt: v.optional(v.number()),
    expiresAt: v.optional(v.number()),
    pinned: v.boolean(),
    actorId: v.string(),
    createdAt: v.number()
  })
    .index('by_backup_id', ['backupId'])
    .index('by_created', ['createdAt'])
    .index('by_status', ['status']),

  backupConfig: defineTable({
    key: v.string(),
    autoProtectEnabled: v.boolean(),
    frequency: v.string(), // 'hourly' | '6h' | 'daily' | 'weekly'
    retentionDays: v.number(),
    maxSnapshots: v.number(),
    keepLatestFull: v.number(),
    debounceMs: v.number(),
    cloudinaryVerifyEnabled: v.boolean(),
    lastScheduledAt: v.optional(v.number()),
    nextScheduledAt: v.optional(v.number()),
    updatedBy: v.string(),
    updatedAt: v.number()
  })
    .index('by_key', ['key']),

  /* Append-only immutable backup & restore audit trail (never updated or deleted) */
  backupAuditLogs: defineTable({
    logId: v.string(),
    jobId: v.optional(v.string()),
    backupId: v.optional(v.string()),
    actorId: v.string(),
    actorName: v.string(),
    operationType: v.string(),
    triggerType: v.string(),
    source: v.string(),
    destination: v.string(),
    status: v.string(),
    durationMs: v.number(),
    recordsProcessed: v.number(),
    filesProcessed: v.number(),
    verificationStatus: v.string(),
    retryCount: v.number(),
    restoreScope: v.optional(v.string()),
    confirmationEvent: v.optional(v.string()),
    errorDetails: v.optional(v.string()),
    metadataJson: v.string(),
    createdAt: v.number()
  })
    .index('by_log_id', ['logId'])
    .index('by_created', ['createdAt'])
    .index('by_operation', ['operationType']),

  /* ------------------------------------------------------------------ *
   * To-do List & Pomodoro Workspace (per-user isolated tasks & settings)
   * ------------------------------------------------------------------ */
  todos: defineTable({
    userId: v.string(),
    todoId: v.string(),
    title: v.string(),
    notes: v.string(),
    due: v.string(),
    time: v.string(),
    prio: v.string(), // 'high' | 'med' | 'low'
    list: v.string(),
    repeat: v.string(), // '' | 'daily' | 'weekdays' | 'weekly' | 'monthly'
    remind: v.array(v.number()),
    custom: v.string(),
    alert: v.string(), // 'ring' | 'quiet' | 'app'
    sound: v.string(),
    done: v.boolean(),
    doneAt: v.number(),
    doneCount: v.optional(v.number()),
    snooze: v.number(),
    firedJson: v.string(),
    est: v.optional(v.number()),
    pomos: v.optional(v.number()),
    position: v.number(),
    createdAt: v.number(),
    updatedAt: v.number()
  })
    .index('by_userId', ['userId'])
    .index('by_user_todo', ['userId', 'todoId'])
    .index('by_user_done', ['userId', 'done']),

  userTodoSettings: defineTable({
    userId: v.string(),
    lists: v.array(v.string()),
    sound: v.boolean(),
    pomoJson: v.string(),
    updatedAt: v.number()
  })
    .index('by_userId', ['userId']),

  /* ------------------------------------------------------------------ *
   * Organisational Memory Engine (per-org validated knowledge records)
   * ------------------------------------------------------------------ */
  orgMemoryRecords: defineTable({
    recordId: v.string(),
    orgId: v.string(),
    userId: v.string(),
    type: v.union(
      v.literal('decision'),
      v.literal('lesson'),
      v.literal('pattern'),
      v.literal('risk'),
      v.literal('playbook'),
      v.literal('milestone'),
      v.literal('fact'),
      v.literal('process'),
      v.literal('context')
    ),
    status: v.union(
      v.literal('draft'),
      v.literal('candidate'),
      v.literal('validated'),
      v.literal('archived')
    ),
    title: v.string(),
    summary: v.string(),
    evidenceJson: v.string(),
    tags: v.array(v.string()),
    confidence: v.number(),
    source: v.string(),
    createdAt: v.number(),
    updatedAt: v.number()
  })
    .index('by_org', ['orgId'])
    .index('by_org_record', ['orgId', 'recordId'])
    .index('by_org_status', ['orgId', 'status']),

  orgMemorySettings: defineTable({
    orgId: v.string(),
    evidenceThreshold: v.number(),
    autoSynthesize: v.boolean(),
    updatedBy: v.string(),
    updatedAt: v.number()
  })
    .index('by_org', ['orgId']),

  /* ------------------------------------------------------------------ *
   * Board Collaboration & Access Control
   * ------------------------------------------------------------------ */
  boardMembers: defineTable({
    boardId: v.string(),
    userId: v.string(),
    email: v.string(),
    role: v.union(
      v.literal('owner'),
      v.literal('editor'),
      v.literal('commenter'),
      v.literal('viewer')
    ),
    invitedBy: v.string(),
    createdAt: v.number(),
    updatedAt: v.number()
  })
    .index('by_board', ['boardId'])
    .index('by_user', ['userId'])
    .index('by_board_user', ['boardId', 'userId'])
});
