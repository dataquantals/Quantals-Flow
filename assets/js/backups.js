/* Admin Backup & Disaster Recovery Dashboard (`assets/js/backups.js`) */
(function () {
  'use strict';

  var state = {
    overview: null,
    history: [],
    snapshots: [],
    restores: [],
    logs: [],
    currentPlan: null
  };

  function $(id) { return document.getElementById(id); }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtDate(ms) {
    if (!ms) return '—';
    try { return new Date(Number(ms)).toLocaleString(); } catch { return '—'; }
  }

  function fmtBytes(bytes) {
    var b = Number(bytes) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    if (b < 1024 * 1024 * 1024) return (b / (1024 * 1024)).toFixed(2) + ' MB';
    return (b / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  }

  function statusBadge(status) {
    var s = String(status || 'unknown').toLowerCase();
    var cls = 'bkp-badge--neutral';
    if (s === 'completed' || s === 'verified' || s === 'healthy') cls = 'bkp-badge--ok';
    else if (s === 'partial' || s === 'retrying' || s === 'warning' || s === 'degraded' || s === 'pending') cls = 'bkp-badge--warn';
    else if (s === 'failed' || s === 'interrupted' || s === 'critical' || s === 'blocked') cls = 'bkp-badge--err';
    else if (s === 'running' || s === 'queued') cls = 'bkp-badge--info';
    return '<span class="bkp-badge ' + cls + '">' + esc(s.toUpperCase()) + '</span>';
  }

  function showAlert(msg, tone) {
    var el = $('bkp-alert');
    if (!el) return;
    el.hidden = false;
    el.className = 'bkp-alert' + (tone ? ' bkp-alert--' + tone : '');
    el.textContent = msg;
  }

  async function apiFetch(url, opts) {
    var res = await fetch(url, Object.assign({ credentials: 'same-origin' }, opts || {}));
    var data = await res.json().catch(function () { return {}; });
    if (res.status === 401) {
      window.location.href = '/login/?next=' + encodeURIComponent('/dashboard/backups/');
      throw new Error('Authentication required.');
    }
    if (res.status === 403) {
      showAlert('Forbidden: Administrator privileges are required to access Backup & Recovery.', 'error');
      throw new Error(data.error || 'Forbidden');
    }
    if (!res.ok) {
      throw new Error(data.error || ('Request failed (HTTP ' + res.status + ')'));
    }
    return data;
  }

  /* ---- Renderers ---- */

  function renderOverview(ov) {
    state.overview = ov;
    var badge = $('bkp-health-badge');
    if (badge) {
      var st = String(ov.healthStatus || 'warning');
      badge.className = 'bkp-badge ' + (st === 'healthy' ? 'bkp-badge--ok' : st === 'critical' ? 'bkp-badge--err' : 'bkp-badge--warn');
      badge.textContent = st.toUpperCase();
    }

    $('kpi-last-success').textContent = ov.lastSuccessfulBackup ? fmtDate(ov.lastSuccessfulBackup.createdAt) : 'None yet';
    $('kpi-last-id').textContent = ov.lastSuccessfulBackup ? ov.lastSuccessfulBackup.backupId : 'Run Backup Now to create first verified snapshot';
    $('kpi-next-scheduled').textContent = fmtDate(ov.nextScheduledBackup);
    $('kpi-schedule-freq').textContent = 'Frequency: ' + (ov.config ? ov.config.frequency : 'daily');
    $('kpi-total-backups').textContent = String(ov.totalBackups || 0);
    $('kpi-verified-backups').textContent = String(ov.verifiedBackups || 0) + ' verified';
    $('kpi-failure-count').textContent = String(ov.failureCount || 0);
    $('kpi-storage-usage').textContent = fmtBytes(ov.storageUsageBytes);

    var d = ov.destinations || {};
    var cards = [
      { name: 'Convex Cloud', info: d.convex },
      { name: 'Cloudinary Media', info: d.cloudinary },
      { name: 'Local Archive Vault', info: d.localVault },
      { name: 'Off-Platform S3 / R2', info: d.s3OffPlatform }
    ];
    $('bkp-dest-grid').innerHTML = cards.map(function (c) {
      var info = c.info || {};
      var label = info.healthy ? 'HEALTHY' : info.configured ? 'DEGRADED' : 'NOT CONFIGURED';
      var cls = info.healthy ? 'bkp-badge--ok' : info.configured ? 'bkp-badge--err' : 'bkp-badge--neutral';
      return (
        '<div class="bkp-dest-card">' +
          '<div class="bkp-dest-card__top">' +
            '<span class="bkp-dest-card__name">' + esc(c.name) + '</span>' +
            '<span class="bkp-badge ' + cls + '">' + label + '</span>' +
          '</div>' +
          '<span class="bkp-dest-card__msg">' + esc(info.message || '') + '</span>' +
        '</div>'
      );
    }).join('');

    if (ov.config) {
      $('cfg-frequency').value = ov.config.frequency || 'daily';
      $('cfg-retention-days').value = ov.config.retentionDays || 30;
      $('cfg-max-snapshots').value = ov.config.maxSnapshots || 50;
      $('cfg-keep-latest-full').value = ov.config.keepLatestFull || 3;
      $('cfg-debounce-ms').value = ov.config.debounceMs || 30000;
      $('cfg-auto-protect').checked = Boolean(ov.config.autoProtectEnabled);
      $('cfg-cloudinary-verify').checked = Boolean(ov.config.cloudinaryVerifyEnabled);
    }
  }

  function renderHistory(items) {
    state.history = items || [];
    var tbody = $('bkp-history-tbody');
    if (!state.history.length) {
      tbody.innerHTML = '<tr><td colspan="12" class="bkp-empty">No backups match the current filters.</td></tr>';
      return;
    }
    tbody.innerHTML = state.history.map(function (item) {
      var canRetry = item.status === 'failed' || item.status === 'partial' || item.status === 'interrupted' || item.status === 'retrying';
      var actions = [];
      if (item.hasDownloadableArchive && item.backupId) {
        actions.push('<a class="bkp-mini-btn" href="/api/admin/backups/' + encodeURIComponent(item.backupId) + '/download">Download</a>');
        actions.push('<button type="button" class="bkp-mini-btn" data-action="verify" data-id="' + esc(item.backupId) + '">Verify</button>');
        actions.push('<button type="button" class="bkp-mini-btn bkp-mini-btn--primary" data-action="restore" data-id="' + esc(item.backupId) + '">Restore</button>');
      }
      if (canRetry) {
        actions.push('<button type="button" class="bkp-mini-btn bkp-mini-btn--danger" data-action="retry" data-job="' + esc(item.jobId) + '">Retry</button>');
      }
      return (
        '<tr>' +
          '<td class="bkp-mono">' + esc(item.backupId || item.jobId) + '</td>' +
          '<td><strong>' + esc(item.backupType) + '</strong><br><span style="color:#64748b">' + esc(item.triggerType) + '</span></td>' +
          '<td>' + esc(fmtDate(item.createdAt)) + '</td>' +
          '<td class="bkp-mono">' + esc(item.source) + '<br>&rarr; ' + esc(item.destination) + '</td>' +
          '<td>' + statusBadge(item.status) + '</td>' +
          '<td>' + esc(item.recordsProcessed) + ' rec / ' + esc(item.filesProcessed) + ' files</td>' +
          '<td>' + esc(fmtBytes(item.sizeBytes)) + '</td>' +
          '<td>' + statusBadge(item.verificationStatus) + '</td>' +
          '<td>' + esc(item.retryCount) + '/' + esc(item.maxRetries) + '</td>' +
          '<td>' + esc(item.durationMs) + ' ms</td>' +
          '<td class="bkp-err-text">' + esc(item.errorDetails || '—') + '</td>' +
          '<td><div class="bkp-row-actions">' + actions.join('') + '</div></td>' +
        '</tr>'
      );
    }).join('');
  }

  function renderRestores(items) {
    state.restores = items || [];
    var tbody = $('bkp-restores-tbody');
    if (!state.restores.length) {
      tbody.innerHTML = '<tr><td colspan="9" class="bkp-empty">No restore operations recorded yet.</td></tr>';
      return;
    }
    tbody.innerHTML = state.restores.map(function (item) {
      return (
        '<tr>' +
          '<td class="bkp-mono">' + esc(item.jobId) + '</td>' +
          '<td><strong>' + esc(item.backupType) + '</strong></td>' +
          '<td class="bkp-mono">' + esc(item.backupId || '—') + '</td>' +
          '<td>' + esc(fmtDate(item.createdAt)) + '</td>' +
          '<td>' + statusBadge(item.status) + '</td>' +
          '<td>' + esc(item.recordsProcessed) + ' rec / ' + esc(item.filesProcessed) + ' files</td>' +
          '<td>' + statusBadge(item.verificationStatus) + '</td>' +
          '<td>' + esc(item.durationMs) + ' ms</td>' +
          '<td class="bkp-err-text">' + esc(item.errorDetails || 'OK') + '</td>' +
        '</tr>'
      );
    }).join('');
  }

  function renderLogs(items) {
    state.logs = items || [];
    var tbody = $('bkp-logs-tbody');
    if (!state.logs.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="bkp-empty">No audit log entries recorded yet.</td></tr>';
      return;
    }
    tbody.innerHTML = state.logs.map(function (log) {
      return (
        '<tr>' +
          '<td>' + esc(fmtDate(log.createdAt)) + '</td>' +
          '<td><strong>' + esc(log.operationType) + '</strong> (' + esc(log.triggerType) + ')</td>' +
          '<td>' + esc(log.actorName) + ' <span class="bkp-mono">(' + esc(log.actorId) + ')</span></td>' +
          '<td class="bkp-mono">' + esc(log.backupId || log.jobId || '—') + '</td>' +
          '<td>' + statusBadge(log.status) + '</td>' +
          '<td>' + statusBadge(log.verificationStatus) + '</td>' +
          '<td class="bkp-mono">' + esc(log.confirmationEvent || log.restoreScope || '—') + '</td>' +
          '<td class="bkp-err-text">' + esc(log.errorDetails || '—') + '</td>' +
        '</tr>'
      );
    }).join('');
  }

  /* ---- Data Loaders ---- */

  async function loadOverview() {
    var data = await apiFetch('/api/admin/backups/overview');
    renderOverview(data);
  }

  async function loadHistory() {
    var params = new URLSearchParams();
    params.set('status', $('filter-status').value);
    params.set('type', $('filter-type').value);
    params.set('destination', $('filter-dest').value);
    if ($('filter-date-from').value) params.set('dateFrom', $('filter-date-from').value);
    if ($('filter-date-to').value) params.set('dateTo', $('filter-date-to').value);
    var data = await apiFetch('/api/admin/backups/history?' + params.toString());
    renderHistory(data.items);
  }

  async function loadRestores() {
    var data = await apiFetch('/api/admin/backups/restores');
    renderRestores(data.items);
  }

  async function loadLogs() {
    var op = $('filter-log-op').value || 'all';
    var data = await apiFetch('/api/admin/backups/logs?operationType=' + encodeURIComponent(op));
    renderLogs(data.items);
  }

  async function loadSnapshots() {
    var data = await apiFetch('/api/admin/backups/snapshots?verifiedOnly=1');
    state.snapshots = data.items || [];
    var sel = $('rst-backup-select');
    if (!state.snapshots.length) {
      sel.innerHTML = '<option value="">No verified backups available</option>';
    } else {
      sel.innerHTML = state.snapshots.map(function (s) {
        return '<option value="' + esc(s.backupId) + '">' + esc(s.backupId) + ' — ' + esc(s.backupType) + ' (' + esc(fmtDate(s.createdAt)) + ', ' + esc(s.recordsCount) + ' rec)</option>';
      }).join('');
    }
  }

  async function refreshAll() {
    try {
      await Promise.all([loadOverview(), loadHistory(), loadRestores(), loadLogs(), loadSnapshots()]);
    } catch (err) {
      showAlert(err.message, 'error');
    }
  }

  /* ---- Restore Wizard ---- */

  function openRestoreModal(preselectBackupId) {
    state.currentPlan = null;
    $('rst-preview-box').hidden = true;
    $('rst-result-box').hidden = true;
    $('rst-confirm-check').checked = false;
    $('rst-second-confirm').value = '';
    $('btn-execute-restore').disabled = true;
    loadSnapshots().then(function () {
      if (preselectBackupId) $('rst-backup-select').value = preselectBackupId;
      $('bkp-restore-modal').hidden = false;
    });
  }

  function closeRestoreModal() {
    $('bkp-restore-modal').hidden = true;
  }

  function getSelectedScope() {
    if ($('rst-mode-select').value !== 'selective_restore') return null;
    var checks = $('rst-domains').querySelectorAll('input[type="checkbox"]:checked');
    var domains = Array.prototype.map.call(checks, function (c) { return c.value; });
    var uid = ($('rst-user-id').value || '').trim();
    var oid = ($('rst-org-id') ? $('rst-org-id').value : '').trim();
    return { domains: domains, userId: uid || null, orgId: oid || null };
  }

  function updateExecuteButtonState() {
    var btn = $('btn-execute-restore');
    if (!state.currentPlan) { btn.disabled = true; return; }
    if (state.currentPlan.mode === 'test_restore') { btn.disabled = false; return; }
    var checked = $('rst-confirm-check').checked;
    if (state.currentPlan.mode === 'full_restore') {
      var phraseOk = $('rst-second-confirm').value.trim() === state.currentPlan.requiredPhrase;
      btn.disabled = !(checked && phraseOk);
    } else {
      btn.disabled = !checked;
    }
  }

  /* ---- Event Bindings ---- */

  function bindEvents() {
    // Tabs
    document.querySelectorAll('.bkp-tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        var target = tab.getAttribute('data-tab');
        document.querySelectorAll('.bkp-tab').forEach(function (t) {
          var active = t === tab;
          t.classList.toggle('is-active', active);
          t.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        ['history', 'restores', 'logs', 'settings'].forEach(function (name) {
          var panel = $('panel-' + name);
          if (panel) panel.hidden = name !== target;
        });
      });
    });

    $('btn-backup-now').addEventListener('click', async function () {
      var btn = $('btn-backup-now');
      btn.disabled = true;
      btn.textContent = 'Running Backup…';
      try {
        var res = await apiFetch('/api/admin/backups/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ backupType: 'full' })
        });
        showAlert('Verified full backup created: ' + (res.snapshot ? res.snapshot.backupId : res.job.jobId), 'success');
      } catch (err) {
        showAlert('Backup failed: ' + err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Backup Now';
        await refreshAll().catch(function () {});
      }
    });

    $('btn-run-retention').addEventListener('click', async function () {
      try {
        var res = await apiFetch('/api/admin/backups/retention', { method: 'POST' });
        showAlert('Retention cleanup complete: removed ' + res.deletedCount + ' expired snapshot(s), freed ' + fmtBytes(res.freedBytes) + '.', 'success');
        await refreshAll();
      } catch (err) {
        showAlert('Retention cleanup failed: ' + err.message, 'error');
      }
    });

    $('btn-refresh-all').addEventListener('click', refreshAll);
    $('btn-apply-filters').addEventListener('click', loadHistory);
    $('filter-log-op').addEventListener('change', loadLogs);

    $('bkp-config-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await apiFetch('/api/admin/backups/config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            frequency: $('cfg-frequency').value,
            retentionDays: Number($('cfg-retention-days').value),
            maxSnapshots: Number($('cfg-max-snapshots').value),
            keepLatestFull: Number($('cfg-keep-latest-full').value),
            debounceMs: Number($('cfg-debounce-ms').value),
            autoProtectEnabled: $('cfg-auto-protect').checked,
            cloudinaryVerifyEnabled: $('cfg-cloudinary-verify').checked
          })
        });
        showAlert('Backup schedule and retention configuration saved.', 'success');
        await refreshAll();
      } catch (err) {
        showAlert('Failed to save configuration: ' + err.message, 'error');
      }
    });

    // Row actions (Verify / Retry / Restore)
    $('bkp-history-tbody').addEventListener('click', async function (e) {
      var btn = e.target.closest('button[data-action]');
      if (!btn) return;
      var action = btn.getAttribute('data-action');
      if (action === 'restore') {
        openRestoreModal(btn.getAttribute('data-id'));
      } else if (action === 'verify') {
        var id = btn.getAttribute('data-id');
        btn.disabled = true;
        try {
          var res = await apiFetch('/api/admin/backups/' + encodeURIComponent(id) + '/verify', { method: 'POST' });
          showAlert('Snapshot ' + id + ' verified (' + res.totalRecords + ' records, checksum OK).', 'success');
          await refreshAll();
        } catch (err) {
          showAlert('Verification failed: ' + err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      } else if (action === 'retry') {
        var jobId = btn.getAttribute('data-job');
        btn.disabled = true;
        try {
          await apiFetch('/api/admin/backups/jobs/' + encodeURIComponent(jobId) + '/retry', { method: 'POST' });
          showAlert('Backup job ' + jobId + ' retried and verified.', 'success');
          await refreshAll();
        } catch (err) {
          showAlert('Retry failed: ' + err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      }
    });

    // Restore modal bindings
    $('btn-open-restore').addEventListener('click', function () { openRestoreModal(''); });
    $('btn-close-restore').addEventListener('click', closeRestoreModal);
    $('btn-cancel-restore').addEventListener('click', closeRestoreModal);

    $('rst-mode-select').addEventListener('change', function () {
      $('rst-selective-box').hidden = $('rst-mode-select').value !== 'selective_restore';
      state.currentPlan = null;
      $('rst-preview-box').hidden = true;
      updateExecuteButtonState();
    });

    $('btn-preview-restore').addEventListener('click', async function () {
      var backupId = $('rst-backup-select').value;
      if (!backupId) return showAlert('Select a verified backup first.', 'warn');
      try {
        var data = await apiFetch('/api/admin/backups/restore/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            backupId: backupId,
            mode: $('rst-mode-select').value,
            scope: getSelectedScope()
          })
        });
        var plan = data.plan;
        state.currentPlan = plan;
        $('rst-preview-box').hidden = false;
        $('rst-result-box').hidden = true;

        var banner = $('rst-impact-banner');
        banner.className = 'bkp-impact-banner' + (plan.mode === 'full_restore' ? ' bkp-impact-banner--danger' : '');
        banner.textContent = plan.impact;

        $('rst-preview-meta').innerHTML =
          '<span><strong>Date:</strong> ' + esc(fmtDate(plan.snapshot.createdAt)) + '</span>' +
          '<span><strong>Source:</strong> ' + esc(plan.loadedFrom) + '</span>' +
          '<span><strong>Destination:</strong> ' + esc(plan.snapshot.destination) + '</span>' +
          '<span><strong>Files:</strong> ' + esc(plan.snapshot.filesCount) + '</span>';

        $('rst-coverage-tbody').innerHTML = (plan.coverage || []).map(function (c) {
          return '<tr><td class="bkp-mono">' + esc(c.table) + '</td><td>' + esc(c.backupRows) + '</td><td>' + esc(c.currentRows) + '</td><td>' + (c.delta >= 0 ? '+' : '') + esc(c.delta) + '</td></tr>';
        }).join('');

        $('rst-confirm-box').hidden = !plan.requiresConfirmation;
        $('rst-second-confirm-wrap').hidden = !plan.requiresSecondConfirmation;
        $('rst-required-phrase').textContent = plan.requiredPhrase || '';
        $('rst-confirm-check').checked = false;
        $('rst-second-confirm').value = '';
        updateExecuteButtonState();
      } catch (err) {
        showAlert('Restore preview failed: ' + err.message, 'error');
      }
    });

    $('rst-confirm-check').addEventListener('change', updateExecuteButtonState);
    $('rst-second-confirm').addEventListener('input', updateExecuteButtonState);

    $('btn-execute-restore').addEventListener('click', async function () {
      if (!state.currentPlan) return;
      var btn = $('btn-execute-restore');
      btn.disabled = true;
      btn.textContent = 'Restoring…';
      try {
        var res = await apiFetch('/api/admin/backups/restore/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            backupId: state.currentPlan.backupId,
            mode: state.currentPlan.mode,
            scope: getSelectedScope(),
            challengeToken: state.currentPlan.challengeToken,
            confirmed: $('rst-confirm-check').checked,
            secondConfirmation: $('rst-second-confirm').value.trim()
          })
        });
        var box = $('rst-result-box');
        box.hidden = false;
        box.className = 'bkp-result-box' + (res.ok ? '' : ' bkp-result-box--error');
        var hs = res.healthSummary || {};
        box.innerHTML =
          '<strong>Post-Restore Health Summary (' + esc(res.status.toUpperCase()) + ')</strong><br>' +
          'Records restored: ' + esc(res.recordsProcessed) + ' | Files verified: ' + esc(hs.media ? hs.media.verified + '/' + hs.media.total : res.filesProcessed) +
          (res.preRestoreBackupId ? '<br>Pre-restore safety backup: <span class="bkp-mono">' + esc(res.preRestoreBackupId) + '</span>' : '') +
          (hs.relationshipIssues && hs.relationshipIssues.length ? '<br>Issues: ' + esc(hs.relationshipIssues.join('; ')) : '<br>Integrity &amp; relationship checks passed.');
        state.currentPlan = null;
        await refreshAll();
      } catch (err) {
        var errBox = $('rst-result-box');
        errBox.hidden = false;
        errBox.className = 'bkp-result-box bkp-result-box--error';
        errBox.textContent = 'Restore failed: ' + err.message;
      } finally {
        btn.textContent = 'Execute Restore';
        updateExecuteButtonState();
      }
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    bindEvents();
    refreshAll();
  });
})();
