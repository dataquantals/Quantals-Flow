import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..', '..');

function loadBrowserTemplateStack() {
  const sandbox = { window: {}, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const rel of [
    'assets/js/mindmap-templates-catalog.js',
    'assets/js/template-blueprints.js',
    'assets/js/workspace-frameworks.js'
  ]) {
    const code = fs.readFileSync(path.join(root, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  }
  return sandbox.window;
}

test('single source of truth: every framework & Edraw template preview and badge matches exact hydrated canonical graph', () => {
  const win = loadBrowserTemplateStack();
  assert.ok(Array.isArray(win.WorkspaceFrameworks), 'WorkspaceFrameworks should be loaded');
  assert.ok(win.QFTemplateBlueprints, 'QFTemplateBlueprints should be loaded');

  let checked = 0;
  for (const fw of win.WorkspaceFrameworks) {
    assert.ok(Array.isArray(fw.templates), `framework ${fw.id} should have templates`);
    for (const tpl of fw.templates) {
      const canonical = win.WorkspaceFrameworks.getCanonicalTemplate(fw.id, tpl.id);
      assert.ok(canonical, `canonical template missing for ${fw.id}/${tpl.id}`);

      const preview = win.WorkspaceFrameworks.renderTemplatePreview(fw.id, tpl, { width: 200, height: 74 });
      assert.ok(preview.startsWith('<svg '), `preview for ${fw.id}/${tpl.id} must be dynamic SVG, not static img`);
      assert.ok(preview.includes('width="100%"') && preview.includes('height="100%"'), `preview for ${fw.id}/${tpl.id} must include explicit 100% width/height`);
      assert.ok(!preview.includes('<img '), `preview for ${fw.id}/${tpl.id} must not use static PNG img`);
      assert.ok(tpl.previewSvg && tpl.previewSvg.includes('<svg'), `tpl.previewSvg must be populated for ${fw.id}/${tpl.id}`);

      const badge = win.WorkspaceFrameworks.getTemplateBadge(fw.id, tpl);
      assert.equal(badge, canonical.stats.badge, `badge mismatch for ${fw.id}/${tpl.id}`);

      // Verify Edraw mind maps preserve exact node & connector counts 1:1
      if (Array.isArray(tpl.nodes) && tpl.nodes.length > 0) {
        assert.equal(canonical.nodes.length, tpl.nodes.length, `node count mismatch for ${tpl.id}`);
        assert.equal(canonical.edges.length, (tpl.connectors || []).length, `edge count mismatch for ${tpl.id}`);
        assert.equal(
          badge,
          `${tpl.nodes.length} Nodes \u2022 ${(tpl.connectors || []).length} Connections`,
          `Edraw badge must match exact nodes/connectors for ${tpl.id}`
        );
      }
      checked += 1;
    }
  }

  // Verify gallery templates not in WorkspaceFrameworks are NOT silently replaced by fw.templates[0]
  const lean = win.WorkspaceFrameworks.getCanonicalTemplate('whiteboard', 'lean-canvas');
  assert.equal(lean.id, 'lean-canvas', 'gallery template ID must be preserved, never overwritten by wb-strategy-hub');
  assert.equal(lean.nodes.length, 9, 'lean-canvas must preserve all 9 blocks');

  assert.ok(checked >= 20, `expected to verify at least 20 templates, verified ${checked}`);
});

test('lazy-loaded mindmap-templates-catalog syncs cleanly into WorkspaceFrameworks after initial boot', () => {
  const sandbox = { window: {}, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const rel of ['assets/js/template-blueprints.js', 'assets/js/workspace-frameworks.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, rel), 'utf8'), sandbox, { filename: rel });
  }
  const mmBefore = sandbox.window.WorkspaceFrameworks.byId('mindmap').templates.length;
  vm.runInContext(fs.readFileSync(path.join(root, 'assets/js/mindmap-templates-catalog.js'), 'utf8'), sandbox, { filename: 'assets/js/mindmap-templates-catalog.js' });
  sandbox.window.WorkspaceFrameworks.syncEdrawTemplates();
  const mmAfter = sandbox.window.WorkspaceFrameworks.byId('mindmap').templates.length;
  assert.ok(mmAfter > mmBefore, 'Edraw templates should merge dynamically after lazy load');
});
