/**
 * QuantalFlow Universal Route Matcher (`shared/route-matcher.js`)
 *
 * Zero-dependency static + dynamic `:param` matcher with safe URL normalization,
 * traversal rejection, parameter validation, and legacy alias resolution.
 */
import { PARAM_VALIDATORS, WORKSPACE_ROUTES, LEGACY_ALIASES, PROTECTED_ROUTES } from './routes.manifest.js';

export function normalizePathname(raw) {
  let p = String(raw || '/').split('?')[0].split('#')[0];
  try {
    p = decodeURIComponent(p);
  } catch {
    return null;
  }
  if (p.includes('..') || p.includes('\\') || p.includes('\0')) return null;
  if (!p.startsWith('/')) p = '/' + p;
  if (!p.endsWith('/')) p += '/';
  return p.replace(/\/{2,}/g, '/');
}

function compilePattern(pattern) {
  const keys = [];
  const escaped = pattern
    .replace(/[.+*?^${}()|[\]\\]/g, '\\$&')
    .replace(/:([a-zA-Z0-9_]+)/g, (_, key) => {
      keys.push(key);
      return '([^/]+)';
    });
  return { regex: new RegExp(`^${escaped}$`), keys };
}

const COMPILED_ROUTES = WORKSPACE_ROUTES.map((route) => ({
  ...route,
  ...compilePattern(route.pattern)
}));

/**
 * Returns true if the given pathname requires an authenticated session.
 */
export function isProtectedRoute(pathname) {
  const raw = String(pathname || '/').split('?')[0].split('#')[0];
  return PROTECTED_ROUTES.some((prefix) => raw === prefix || raw.startsWith(prefix + '/'));
}

/**
 * Match a pathname against the manifest (static, nested, and dynamic routes).
 *
 * Returns:
 *   - `{ matched: true, route, params, canonicalPath, wasAlias }` on match
 *   - `{ matched: false, invalidParam, value, route }` if pattern matched but param failed validation
 *   - `null` if no route matched (404)
 */
export function matchWorkspaceRoute(rawPathname, { resolveAliases = true } = {}) {
  const normalized = normalizePathname(rawPathname);
  if (!normalized) {
    return { matched: false, invalidParam: 'malformed_path', value: rawPathname, route: null };
  }

  const canonicalPath = resolveAliases ? (LEGACY_ALIASES[normalized] || normalized) : normalized;

  for (const entry of COMPILED_ROUTES) {
    const m = canonicalPath.match(entry.regex);
    if (!m) continue;

    const params = {};
    for (let i = 0; i < entry.keys.length; i += 1) {
      const key = entry.keys[i];
      const val = m[i + 1];
      const ruleName = entry.params && entry.params[key];
      const validator = ruleName ? PARAM_VALIDATORS[ruleName] : null;
      if (validator && !validator.test(val)) {
        return { matched: false, invalidParam: key, value: val, route: entry };
      }
      params[key] = val;
    }

    return {
      matched: true,
      route: entry,
      params,
      canonicalPath,
      wasAlias: canonicalPath !== normalized
    };
  }

  return null;
}
