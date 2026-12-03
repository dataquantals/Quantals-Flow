import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('lazy-loading: heavy libraries and feature CSS are split off initial page HTML', () => {
  const docPages = [
    'invoice/index.html',
    'quotation/index.html',
    'receipt/index.html',
    'documents/index.html'
  ];
  for (const rel of docPages) {
    const html = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.ok(!html.includes('html2pdf.bundle.min.js'), `${rel} must not synchronously load html2pdf`);
    assert.ok(html.includes('/assets/js/lazy-loader.js'), `${rel} must include lazy-loader.js`);
  }

  const dashHtml = fs.readFileSync(path.join(root, 'dashboard/index.html'), 'utf8');
  assert.ok(!dashHtml.includes('mindmap-templates-catalog.js'), 'dashboard must lazy-load mindmap-templates-catalog.js');
  assert.ok(!dashHtml.includes('template-blueprints.js'), 'dashboard must lazy-load template-blueprints.js');
  assert.ok(!dashHtml.includes('workspace-frameworks.js'), 'dashboard must lazy-load workspace-frameworks.js');

  const appHtml = fs.readFileSync(path.join(root, 'app/index.html'), 'utf8');
  assert.ok(!appHtml.includes('mindmap-templates-catalog.js'), 'app must lazy-load mindmap-templates-catalog.js');
  assert.ok(appHtml.includes('project-planning.css'), 'app must still include project-planning.css');

  const loginHtml = fs.readFileSync(path.join(root, 'login/index.html'), 'utf8');
  assert.ok(!loginHtml.includes('project-planning.css'), 'login must not load project-planning.css');
  assert.ok(!loginHtml.includes('whiteboard-suite.css'), 'login must not load whiteboard-suite.css');
  assert.ok(!loginHtml.includes('folder.css'), 'login must not load folder.css');

  const homeHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(homeHtml.includes('preload="none"'), 'home hero video must use preload="none"');
  assert.ok(homeHtml.includes('data-lazy-src="/assets/video/hero-bg.mp4'), 'home hero video must lazy-load source');
});

test('http compression, immutable fingerprinted caching, and 304 ETag revalidation work', async () => {
  const { sendFile } = await import('../http.js');
  const targetFile = path.join(root, 'assets', 'js', 'lazy-loader.js');

  const srv = http.createServer((req, res) => sendFile(res, targetFile, req));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();

  try {
    // 1. Fingerprinted asset + brotli compression
    const brRes = await new Promise((resolve, reject) => {
      http.get(
        {
          hostname: '127.0.0.1',
          port,
          path: '/assets/js/lazy-loader.js?v=abcdef12',
          headers: { 'Accept-Encoding': 'br, gzip' }
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        }
      ).on('error', reject);
    });

    assert.equal(brRes.status, 200);
    assert.equal(brRes.headers['content-encoding'], 'br');
    assert.match(brRes.headers['cache-control'], /immutable/);
    assert.ok(brRes.headers['etag']);
    const decompressed = zlib.brotliDecompressSync(brRes.body).toString('utf8');
    assert.ok(decompressed.includes('window.QFLazy'));
    assert.ok(brRes.body.length < Buffer.byteLength(decompressed), 'brotli payload must be smaller than raw JS');

    // 2. ETag 304 Not Modified
    const res304 = await new Promise((resolve, reject) => {
      http.get(
        {
          hostname: '127.0.0.1',
          port,
          path: '/assets/js/lazy-loader.js',
          headers: { 'If-None-Match': brRes.headers['etag'] }
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
        }
      ).on('error', reject);
    });
    assert.equal(res304.status, 304);
    assert.equal(res304.headers['cache-control'], 'no-cache');
  } finally {
    await new Promise((r) => srv.close(r));
  }
});
