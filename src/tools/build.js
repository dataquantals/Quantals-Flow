#!/usr/bin/env node
/**
 * Static site builder.
 *
 * Assembles src/pages/*.html into the route tree at the repository root using
 * src/templates/base.html, src/partials/header.html and src/partials/footer.html.
 *
 * Each page declares its own metadata in a small front-matter block:
 *
 *   ---
 *   title: Pricing
 *   description: ...
 *   route: /pricing/
 *   nav: pricing
 *   ---
 *
 * Run with: npm run build
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcDir = path.join(root, 'src');
const pagesDir = path.join(srcDir, 'pages');

const read = (p) => fs.readFileSync(p, 'utf8');

const templates = {
  base: read(path.join(srcDir, 'templates', 'base.html')),
  standalone: read(path.join(srcDir, 'templates', 'standalone.html'))
};
const header = read(path.join(srcDir, 'partials', 'header.html'));
const footer = read(path.join(srcDir, 'partials', 'footer.html'));

const SITE = 'https://quantalflow.com';

/**
 * Asset URLs get a content hash so a changed file is always re-fetched,
 * even if a browser or proxy cached the previous copy.
 */
const ASSETS = [
  '/assets/css/styles.css',
  '/assets/css/home.css',
  '/assets/css/pages.css',
  '/assets/css/folder.css',
  '/assets/css/notepad.css',
  '/assets/css/todo.css',
  '/assets/css/project-planning.css',
  '/assets/css/project-os.css',
  '/assets/css/whiteboard-suite.css',
  '/assets/css/quotation.css',
  '/assets/css/leaf.css',
  '/assets/css/crm.css',
  '/assets/css/activity.css',
  '/assets/css/onboarding.css',
  '/assets/css/org-switcher.css',
  '/assets/css/people.css',
  '/assets/css/memory.css',
  '/assets/css/templates.css',
  '/assets/css/mobile-ux.css',
  '/assets/js/save-state.js',
  '/assets/js/optimistic-ui.js',
  '/assets/js/lazy-loader.js',
  '/assets/js/qf-dialog.js',
  '/assets/js/mobile-ux.js',
  '/assets/js/main.js',
  '/assets/js/tool-pages.js',
  '/assets/js/login.js',
  '/assets/js/dashboard.js',
  '/assets/js/dashboard-files.js',
  '/assets/js/folder.js',
  '/assets/js/new-folder.js',
  '/assets/js/workspace-nav.js',
  '/assets/js/workspace-router.js',
  '/assets/js/mindmap-templates-catalog.js',
  '/assets/js/template-blueprints.js',
  '/assets/js/workspace-frameworks.js',
  '/assets/js/canvas-icons.js',
  '/assets/js/canvas-clipart.js',
  '/assets/js/whiteboard-suite.js',
  '/assets/js/app.js',
  '/assets/js/wbs-tree-diagram.js',
  '/assets/js/project-os-views.js',
  '/assets/js/project-planning.js',
  '/assets/js/profile.js',
  '/assets/js/files.js',
  '/assets/js/html2pdf.bundle.min.js',
  '/assets/js/quotation.js',
  '/assets/js/invoice.js',
  '/assets/js/receipt.js',
  '/assets/js/notepad.js',
  '/assets/js/notepad-page.js',
  '/assets/js/todo.js',
  '/assets/js/leaf.js',
  '/assets/js/crm.js',
  '/assets/js/activity.js',
  '/assets/js/world-geo-data.js',
  '/assets/js/onboarding.js',
  '/assets/js/org-switcher.js',
  '/assets/js/people.js',
  '/assets/js/memory.js',
  '/assets/js/templates.js',
  '/assets/js/clerk-auth-bridge.js',
  '/assets/js/dash-shell.js',
  '/assets/img/logo.png',
  '/assets/img/hero-header.jpg',
  '/assets/img/hero-board.gif',
  '/assets/img/mcp-demo.gif',
  '/assets/img/workflow-step-1.gif',
  '/assets/img/workflow-step-2.gif',
  '/assets/img/workflow-step-3.gif',
  '/assets/img/workflow-step-4.gif',
  '/assets/img/workflow-step-5.gif',
  '/assets/video/hero-bg.mp4',
  '/assets/img/quotation-logo.jpg',
  '/assets/img/paid-stamp.png',
  '/assets/img/favicon.ico',
  '/assets/img/favicon.png',
  '/assets/img/favicon-192.png',
  '/assets/img/apple-touch-icon.png'
];

const assetVersions = {};
for (const asset of ASSETS) {
  const file = path.join(root, asset);
  if (!fs.existsSync(file)) continue;
  const hash = crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 8);
  assetVersions[asset] = hash;
}

function versionAssets(html) {
  let out = html;
  for (const [asset, hash] of Object.entries(assetVersions)) {
    out = out.split(asset).join(`${asset}?v=${hash}`);
  }
  return out;
}

function parseFrontMatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) throw new Error('Missing front matter');

  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    meta[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }

  return { meta, body: raw.slice(match[0].length) };
}

/** Mark the current section in the header so it can be styled as active. */
function applyActiveNav(html, nav) {
  if (!nav) return html;
  return html.replace(
    new RegExp(`(<[a-z]+[^>]*data-nav="${nav}"[^>]*)>`),
    '$1 aria-current="page">'
  );
}

/**
 * Resolve `<!-- MEDIA_SLOT src="/assets/img/..." alt="..." label="[REPLACE: ...]" -->`
 * markers at build time. When the real file exists on disk, emit a real <img> (or
 * muted looping <video> for .mp4). When missing, emit a neutral gray placeholder
 * with zero 404 console errors.
 */
function resolveMediaSlots(html) {
  return html.replace(
    /<!--\s*MEDIA_SLOT\s+src="([^"]+)"\s+alt="([^"]*)"\s+label="([^"]*)"(?:\s+ratio="([^"]*)")?\s*-->/g,
    (_match, src, alt, label, ratio) => {
      const rel = src.replace(/^\//, '');
      const abs = path.join(root, rel);
      const ratioClass = ratio ? ` qf-shot--${ratio}` : '';
      if (fs.existsSync(abs)) {
        if (src.endsWith('.mp4')) {
          const webmSrc = src.replace(/\.mp4$/, '.webm');
          const hasWebm = fs.existsSync(path.join(root, webmSrc.replace(/^\//, '')));
          const poster = '/assets/img/hero-board.png';
          const posterAttr = fs.existsSync(path.join(root, poster.replace(/^\//, ''))) ? ` poster="${poster}"` : '';
          return (
            `<div class="qf-shot${ratioClass}">` +
              `<video class="qf-shot__media" muted loop playsinline controls preload="metadata"${posterAttr} aria-label="${alt}">` +
                (hasWebm ? `<source src="${webmSrc}" type="video/webm" />` : '') +
                `<source src="${src}" type="video/mp4" />` +
              `</video>` +
            `</div>`
          );
        }
        return (
          `<div class="qf-shot${ratioClass}">` +
            `<img class="qf-shot__media" src="${src}" alt="${alt}" loading="lazy" decoding="async" />` +
          `</div>`
        );
      }
      return (
        `<div class="qf-shot qf-shot--placeholder${ratioClass}" role="img" aria-label="${alt}" data-expected-src="${src}">` +
          `<span class="qf-shot__label">${label}</span>` +
          `<code class="qf-shot__path">${src}</code>` +
        `</div>`
      );
    }
  );
}

function render(page) {
  const { meta, body } = parseFrontMatter(read(path.join(pagesDir, page)));
  const route = meta.route || '/';
  const layout = meta.layout || 'base';

  if (layout === 'raw') {
    let rawHtml = body.trimStart();
    rawHtml = resolveMediaSlots(rawHtml);
    rawHtml = rawHtml
      .replace(/\{\{TITLE\}\}/g, meta.title || 'QuantalFlow')
      .replace(/\{\{DESCRIPTION\}\}/g, meta.description || '')
      .replace(/\{\{CANONICAL\}\}/g, SITE + route);
    rawHtml = versionAssets(rawHtml);
    return { route, html: rawHtml, meta };
  }

  const template = templates[layout];
  if (!template) throw new Error(`Unknown layout "${layout}" in ${page}`);

  let html = template;

  if (layout === 'base') {
    html = html
      .replace('{{HEADER}}', applyActiveNav(header, meta.nav))
      .replace('{{CONTENT}}', body.trimEnd())
      .replace('{{FOOTER}}', footer);
  } else {
    html = html
      .replace('{{STYLES}}', (meta.styles || '').split(',').filter(Boolean)
        .map((s) => `<link rel="stylesheet" href="${s.trim()}" />`)
        .join('\n  '))
      .replace('{{CONTENT}}', body.trimEnd())
      .replace('{{SCRIPTS}}', (meta.scripts || '').split(',').filter(Boolean)
        .map((s) => `<script src="${s.trim()}" defer></script>`)
        .join('\n  '));
  }

  html = html
    .replace(/\{\{TITLE\}\}/g, meta.title || 'QuantalFlow')
    .replace(/\{\{DESCRIPTION\}\}/g, meta.description || '')
    .replace(/\{\{CANONICAL\}\}/g, SITE + route)
    .replace(/\{\{BODY_CLASS\}\}/g, meta.body_class || '')
    .replace(/\{\{VIEWPORT\}\}/g, meta.viewport || 'width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content');

    html = versionAssets(html);

    if (/\{\{[A-Z_]+\}\}/.test(html)) {
      const leftover = html.match(/\{\{[A-Z_]+\}\}/g).join(', ');
      throw new Error(`Unreplaced placeholder(s) in ${page}: ${leftover}`);
    }

  return { route, html, meta };
}

/** /pricing/ -> pricing/index.html ; / -> index.html */
function outputPath(route) {
  const clean = route.replace(/^\/+|\/+$/g, '');
  return clean ? path.join(root, clean, 'index.html') : path.join(root, 'index.html');
}

function getPageFiles(dir, base = dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...getPageFiles(full, base));
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      files.push(path.relative(base, full).replace(/\\/g, '/'));
    }
  }
  return files;
}

const pages = getPageFiles(pagesDir).sort();
const written = [];

for (const page of pages) {
  const { route, html, meta } = render(page);
  const out = outputPath(route);

  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html, 'utf8');
  written.push({ route, out: path.relative(root, out), bytes: Buffer.byteLength(html) });
}

// sitemap.xml â€” the 404 route is served on demand, so it stays out of the index.
const urls = written
  .filter((w) => w.route !== '/404/')
  .map((w) => `  <url><loc>${SITE}${w.route}</loc><changefreq>weekly</changefreq></url>`)
  .join('\n');
fs.writeFileSync(
  path.join(root, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
  'utf8'
);

// robots.txt
fs.writeFileSync(
  path.join(root, 'robots.txt'),
  `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${SITE}/sitemap.xml\n`,
  'utf8'
);

const pad = Math.max(...written.map((w) => w.out.length));
console.log(`Built ${written.length} pages:`);
for (const w of written) {
  console.log(`  ${w.out.padEnd(pad)}  ${String(w.bytes).padStart(7)} bytes  ${w.route}`);
}
