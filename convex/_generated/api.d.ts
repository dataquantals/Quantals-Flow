/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as activity from "../activity.js";
import type * as auth from "../auth.js";
import type * as authHelpers from "../authHelpers.js";
import type * as backups from "../backups.js";
import type * as boardVersions from "../boardVersions.js";
import type * as boards from "../boards.js";
import type * as crm from "../crm.js";
import type * as crons from "../crons.js";
import type * as files from "../files.js";
import type * as health from "../health.js";
import type * as http from "../http.js";
import type * as invoices from "../invoices.js";
import type * as knowledge from "../knowledge.js";
import type * as leads from "../leads.js";
import type * as leaf from "../leaf.js";
import type * as memory from "../memory.js";
import type * as migrations from "../migrations.js";
import type * as notepad from "../notepad.js";
import type * as orgs from "../orgs.js";
import type * as osWorkspace from "../osWorkspace.js";
import type * as projectPlanning from "../projectPlanning.js";
import type * as quotations from "../quotations.js";
import type * as receipts from "../receipts.js";
import type * as sessions from "../sessions.js";
import type * as todos from "../todos.js";
import type * as userFiles from "../userFiles.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  activity: typeof activity;
  auth: typeof auth;
  authHelpers: typeof authHelpers;
  backups: typeof backups;
  boardVersions: typeof boardVersions;
  boards: typeof boards;
  crm: typeof crm;
  crons: typeof crons;
  files: typeof files;
  health: typeof health;
  http: typeof http;
  invoices: typeof invoices;
  knowledge: typeof knowledge;
  leads: typeof leads;
  leaf: typeof leaf;
  memory: typeof memory;
  migrations: typeof migrations;
  notepad: typeof notepad;
  orgs: typeof orgs;
  osWorkspace: typeof osWorkspace;
  projectPlanning: typeof projectPlanning;
  quotations: typeof quotations;
  receipts: typeof receipts;
  sessions: typeof sessions;
  todos: typeof todos;
  userFiles: typeof userFiles;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authPasskey: import("@convex-dev/auth/components/passkey/_generated/component.js").ComponentApi<"authPasskey">;
  authUsername: import("@convex-dev/auth/components/username/_generated/component.js").ComponentApi<"authUsername">;
};
