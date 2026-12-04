/* Receipt page.
   The document lives on the server (GET/PUT /api/receipt), not in the
   browser, so it follows the signed-in user across devices. The shell around
   it (profile avatar, log out) behaves like the dashboard's. */
(function () {
  'use strict';

  var CUR = 'ZMK ';
  var VALID_DAYS = 0;
  var DOC_PREFIX = 'RCP';
  var SAVE_DELAY_MS = 700;
  var RETRY_DELAY_MS = 4000;
  var DEFAULT_LOGO_SRC = '/assets/img/quotation-logo.jpg';
  var ALLOWED_LOGO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml'];
  var MAX_LOGO_BYTES = 5 * 1024 * 1024;

  function pad2(n) { return String(n).padStart(2, '0'); }
  function todayIso() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function addDaysIso(iso, days) {
    var base = /^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) ? String(iso) : todayIso();
    var parts = base.split('-');
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (isNaN(d.getTime())) d = new Date();
    d.setDate(d.getDate() + (Number(days) || 0));
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function generateDocNumber(current) {
    var stamp = todayIso().replace(/-/g, '');
    var raw = String(current || '').trim();
    if (!raw) return DOC_PREFIX + '-' + stamp + '-001';
    var dated = raw.match(/^([A-Za-z]+)-(\d{8})-(\d+)$/);
    if (dated) {
      if (dated[2] === stamp) {
        return dated[1] + '-' + stamp + '-' + String(parseInt(dated[3], 10) + 1).padStart(dated[3].length, '0');
      }
      return dated[1] + '-' + stamp + '-001';
    }
    var trailing = raw.match(/^(.*?)(\d+)$/);
    if (trailing) {
      return trailing[1] + String((parseInt(trailing[2], 10) || 0) + 1).padStart(trailing[2].length, '0');
    }
    return DOC_PREFIX + '-' + stamp + '-001';
  }

  function blankItem() { return { q: '', d: '', p: '', t: '' }; }
  function blankItems(n) { return Array.from({ length: n }, blankItem); }

  function sample() {
    var today = todayIso();
    return {
      coName: 'Data Quantals Solutions', tagline: 'Delivering the Best',
      coAddr1: 'PHI off Great East Road', coAddr2: 'Lusaka Zambia', coPhone: 'Phone +260977445615',
      date: today, qno: generateDocNumber(''), cid: '', valid: addDaysIso(today, VALID_DAYS), prep: 'Richard Mumba',
      toName: 'Purchasing Officer', toOrg: 'ZESCO', toAddr1: 'Great East Road', toAddr2: 'Lusaka Zambia', toPhone: '',
      comments: 'None', sales: 'Richard Mumba', po: 'Non', shipDate: 'N/A', shipVia: 'N/A', fob: '', terms: 'Paid in full',
      notes: 'Thank you for your business!', rate: 8.6, other: 0,
      footer: 'If you have any questions concerning this receipt contact Richard Mumba at 0977445615 or Email: dataquantals@gmail.com',
      items: [{ q: 13, d: 'Empty Carton Boxes', p: 150, t: '' }].concat(blankItems(8))
    };
  }

  var $ = function (id) { return document.getElementById(id); };
  var rowsEl = $('rows');
  var statusEl = $('status');
  var sheet = $('sheet');
  var logoImgEl = $('quoteLogoImg');
  var logoUploadBtn = $('logoUploadBtn');
  var logoFileInput = $('logoFileInput');
  var S = null;

  /* ---------------------------------------------------------------- status */
  function setStatus(state, text) {
    statusEl.dataset.state = state;
    statusEl.textContent = text;
  }

  /* --------------------------------------------------------------- numbers */
  function num(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
  function money(n) {
    return CUR + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function isBlank(it) {
    return !it || ((it.q === '' || it.q == null) && (it.d === '' || it.d == null) && (it.p === '' || it.p == null));
  }
  function isValidReceipt(q) {
    return Boolean(
      q &&
      typeof q === 'object' &&
      typeof q.coName === 'string' &&
      q.coName.trim().length > 0 &&
      typeof q.qno === 'string' &&
      Array.isArray(q.items) &&
      q.items.length > 0 &&
      q.items[0] &&
      ('q' in q.items[0] || 'd' in q.items[0] || 'p' in q.items[0])
    );
  }

  /* ---------------------------------------------------------------- render */
  function buildRows() {
    rowsEl.innerHTML = '';
    S.items.forEach(function (it, i) {
      var tr = document.createElement('tr');
      tr.dataset.i = i;
      tr.innerHTML =
        '<td><input type="number" min="0" step="any" inputmode="decimal" data-f="q" aria-label="Quantity, line ' + (i + 1) + '"></td>' +
        '<td><input data-f="d" aria-label="Description, line ' + (i + 1) + '"></td>' +
        '<td class="n"><input type="number" min="0" step="any" inputmode="decimal" data-f="p" aria-label="Unit price, line ' + (i + 1) + '"></td>' +
        '<td class="c"><select data-f="t" aria-label="Taxable, line ' + (i + 1) + '"><option value="">No</option><option value="T">Yes</option></select></td>' +
        '<td class="amt" data-a></td>' +
        '<td class="x"><button class="quote-rm" type="button" data-rm aria-label="Remove line ' + (i + 1) + '">&times;</button></td>';
      tr.querySelectorAll('[data-f]').forEach(function (el) {
        var v = it[el.dataset.f];
        el.value = v == null ? '' : v;
      });
      rowsEl.appendChild(tr);
    });
    calc();
  }

  function calc() {
    var sub = 0, taxable = 0;
    S.items.forEach(function (it, i) {
      var a = num(it.q) * num(it.p);               // amount = quantity x unit price
      sub += a;
      if (it.t === 'T') taxable += a;
      var tr = rowsEl.children[i];
      if (!tr) return;
      tr.classList.toggle('is-blank', isBlank(it));
      tr.querySelector('[data-a]').textContent = (it.q === '' && it.p === '') ? '' : money(a);
    });
    var tax = num(S.rate) / 100 * taxable;         // sales tax = rate x taxable lines
    var total = sub + tax + num(S.other);          // total = subtotal + tax + other
    $('sub').textContent = money(sub);
    $('tax').textContent = money(tax);
    $('total').textContent = money(total);
    return { sub: sub, tax: tax, total: total };
  }

  function renderLogo() {
    if (!logoImgEl) return;
    var nextSrc = (S && typeof S.logoUrl === 'string' && S.logoUrl.trim()) ? S.logoUrl.trim() : DEFAULT_LOGO_SRC;
    if (logoImgEl.getAttribute('src') !== nextSrc) {
      logoImgEl.src = nextSrc;
    }
  }

  function fillFields() {
    document.querySelectorAll('[data-k]').forEach(function (el) {
      var v = S[el.dataset.k];
      el.value = v == null ? '' : v;
    });
    $('rate').value = S.rate == null ? '' : S.rate;
    $('other').value = S.other == null ? '' : S.other;
    renderLogo();
    renderStamp();
  }

  /* ------------------------------------------------------------------ save */
  var saveTimer = null;
  var inFlight = false;
  var dirty = false;

  function scheduleSave() {
    if (!S) return;
    dirty = true;
    setStatus('saving', 'Saving\u2026');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, SAVE_DELAY_MS);
  }

  function save() {
    clearTimeout(saveTimer);
    if (!dirty) return Promise.resolve();
    if (inFlight) { saveTimer = setTimeout(save, SAVE_DELAY_MS); return Promise.resolve(); }
    inFlight = true;
    dirty = false;
    return fetch('/api/receipt', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ receipt: S })
    }).then(function (res) {
      if (res.status === 401) { goToLogin(); return; }
      if (!res.ok) {
        return res.json().catch(function () { return {}; }).then(function (d) {
          throw new Error(d.error || ('HTTP ' + res.status));
        });
      }
      return res.json().catch(function () { return {}; }).then(function (d) {
        if (!dirty) {
          setStatus('saved', 'All changes saved');
        }
      });
    }).catch(function (err) {
      console.error('[' + 'receipt.js' + '] Convex sync error:', err);
      dirty = true;
      setStatus('error', 'Could not save (' + err.message + '). Retrying\u2026');
      saveTimer = setTimeout(save, RETRY_DELAY_MS);
    }).then(function () { inFlight = false; });
  }

  // Last chance to hand unsent edits to the server when the tab closes.
  function flushOnLeave() {
    if (!dirty || !S) return;
    try {
      fetch('/api/receipt', {
        method: 'PUT',
        credentials: 'same-origin',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receipt: S })
      });
    } catch (e) { /* nothing more to do */ }
  }
  window.addEventListener('pagehide', flushOnLeave);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flushOnLeave();
  });

  /* ------------------------------------------------------------- navigation */
  function goToLogin() {
    window.location.replace('/login/?next=' + encodeURIComponent(window.location.pathname || '/dashboard/receipt/'));
  }

  /* ---------------------------------------------------------------- events */
  function handleFieldChange(e) {
    if (!S) return;
    var el = e.target;
    if (el.dataset.k) {
      S[el.dataset.k] = el.value;
      if (el.dataset.k === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(el.value)) {
        S.valid = addDaysIso(el.value, VALID_DAYS);
        var validEl = $('valid');
        if (validEl) validEl.value = S.valid;
      }
    }
    else if (el.id === 'rate') S.rate = el.value;
    else if (el.id === 'other') S.other = el.value;
    else if (el.dataset.f) S.items[el.closest('tr').dataset.i][el.dataset.f] = el.value;
    else return;
    calc();
    scheduleSave();
  }
  (sheet || document).addEventListener('input', handleFieldChange);
  (sheet || document).addEventListener('change', handleFieldChange);

  rowsEl.addEventListener('click', function (e) {
    var b = e.target.closest('[data-rm]');
    if (!b || !S) return;
    var i = +b.closest('tr').dataset.i;
    S.items.splice(i, 1);
    if (!S.items.length) S.items.push(blankItem());
    buildRows();
    scheduleSave();
    var next = rowsEl.children[Math.min(i, rowsEl.children.length - 1)];
    if (next) next.querySelector('input').focus();
  });

  $('addRow').addEventListener('click', function () {
    if (!S) return;
    S.items.push(blankItem());
    buildRows();
    scheduleSave();
    var r = rowsEl.lastElementChild;
    if (r) r.querySelector('input').focus();
  });

  $('newQ').addEventListener('click', async function () {
    if (!S) return;
    var confirmed = await window.QFDialog.confirm({
      title: 'Start a new receipt?',
      message: 'The current line items will be cleared and the receipt number will increment by one.',
      confirmLabel: 'Start New',
      cancelLabel: 'Cancel',
      tone: 'danger'
    });
    if (!confirmed) return;
    S.qno = generateDocNumber(S.qno);
    S.date = todayIso();
    S.valid = addDaysIso(S.date, VALID_DAYS);
    S.items = blankItems(9);
    S.other = 0;
    fillFields();
    buildRows();
    scheduleSave();
  });

  $('reset').addEventListener('click', async function () {
    if (!S) return;
    var confirmed = await window.QFDialog.confirm({
      title: 'Replace receipt with sample?',
      message: 'Everything on this receipt will be replaced with the sample. This cannot be undone.',
      confirmLabel: 'Replace',
      cancelLabel: 'Cancel',
      tone: 'danger'
    });
    if (!confirmed) return;
    S = sample();
    fillFields();
    buildRows();
    scheduleSave();
  });

  /* ------------------------------------------------------------ Logo Upload */
  if (logoImgEl) {
    logoImgEl.addEventListener('error', function () {
      if (logoImgEl.getAttribute('src') !== DEFAULT_LOGO_SRC) {
        logoImgEl.src = DEFAULT_LOGO_SRC;
      }
    });
  }

  if (logoUploadBtn && logoFileInput) {
    logoUploadBtn.addEventListener('click', function () {
      if (!S) return;
      logoFileInput.click();
    });

    logoFileInput.addEventListener('change', function () {
      var file = logoFileInput.files && logoFileInput.files[0];
      logoFileInput.value = '';
      if (!file || !S) return;

      if (ALLOWED_LOGO_TYPES.indexOf(file.type) === -1) {
        setStatus('error', 'Invalid file format. Please choose a PNG, JPG, WebP, GIF, or SVG image.');
        return;
      }
      if (file.size > MAX_LOGO_BYTES) {
        setStatus('error', 'Logo exceeds the 5MB limit. Please choose a smaller image.');
        return;
      }

      var prevSrc = (S && S.logoUrl) ? S.logoUrl : DEFAULT_LOGO_SRC;
      var previewUrl = URL.createObjectURL(file);
      if (logoImgEl) logoImgEl.src = previewUrl;
      logoUploadBtn.classList.add('is-uploading');
      logoUploadBtn.disabled = true;
      setStatus('saving', 'Uploading logo\u2026');

      fetch('/api/receipt/logo', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': file.type },
        body: file
      }).then(function (res) {
        if (res.status === 401) { goToLogin(); return null; }
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
          return data;
        });
      }).then(function (data) {
        if (!data) return;
        if (!data.logoUrl) throw new Error('The upload service did not return a logo URL.');
        S.logoUrl = data.logoUrl;
        S.logoStorageId = data.storageId || '';
        if (logoImgEl) logoImgEl.src = data.logoUrl;
        dirty = true;
        return save();
      }).catch(function (err) {
        if (logoImgEl) logoImgEl.src = prevSrc;
        setStatus('error', 'Logo upload failed (' + err.message + ').');
      }).then(function () {
        URL.revokeObjectURL(previewUrl);
        logoUploadBtn.classList.remove('is-uploading');
        logoUploadBtn.disabled = false;
      });
    });
  }

  /* ------------------------------------------------------------ PDF Download & Prompt */
  function getDefaultFilename() {
    var qno = (S && S.qno ? String(S.qno).trim() : '000001');
    var org = (S && S.toOrg ? String(S.toOrg).trim() : '');
    var safeOrg = org.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
    return safeOrg ? 'Receipt-' + qno + '-' + safeOrg + '.pdf' : 'Receipt-' + qno + '.pdf';
  }

  var dialogEl = $('downloadDialog');
  var formEl = $('downloadForm');
  var filenameInput = $('pdfFilename');
  var cancelBtn = $('cancelDownload');
  var downloadBtn = $('downloadPdf') || $('print');

  function openDownloadDialog() {
    if (!dialogEl || !filenameInput) {
      window.QFDialog.prompt({
        title: 'Download PDF',
        message: 'Enter the name for the PDF file to be downloaded:',
        defaultValue: getDefaultFilename(),
        confirmLabel: 'Download',
        cancelLabel: 'Cancel'
      }).then(function (name) {
        if (name) generateAndDownloadPdf(name);
      });
      return;
    }
    var defName = getDefaultFilename();
    filenameInput.value = defName;
    dialogEl.hidden = false;

    setTimeout(function () {
      filenameInput.focus();
      var dotIndex = defName.lastIndexOf('.');
      if (dotIndex > 0) {
        filenameInput.setSelectionRange(0, dotIndex);
      } else {
        filenameInput.select();
      }
    }, 50);
  }

  function closeDownloadDialog() {
    if (dialogEl) dialogEl.hidden = true;
  }

  if (downloadBtn) {
    downloadBtn.addEventListener('click', openDownloadDialog);
  }
  if (cancelBtn) {
    cancelBtn.addEventListener('click', closeDownloadDialog);
  }
  if (dialogEl) {
    dialogEl.addEventListener('click', function (e) {
      if (e.target === dialogEl) closeDownloadDialog();
    });
    window.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && dialogEl && !dialogEl.hidden) {
        closeDownloadDialog();
      }
    });
  }

  if (formEl) {
    formEl.addEventListener('submit', function (e) {
      e.preventDefault();
      var rawName = filenameInput ? filenameInput.value : '';
      closeDownloadDialog();
      generateAndDownloadPdf(rawName);
    });
  }

  function formatDateDisplay(val) {
    if (!val || typeof val !== 'string') return val || '';
    var m = val.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return m[3] + '/' + m[2] + '/' + m[1];
    return val;
  }

  function getLogoDataUrl() {
    var img = logoImgEl || document.querySelector('.quote-brand img');
    if (!img || !img.complete || !img.naturalWidth) return null;
    try {
      var c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0);
      return {
        dataUrl: c.toDataURL('image/jpeg', 0.95),
        width: img.naturalWidth,
        height: img.naturalHeight
      };
    } catch (e) {
      return null;
    }
  }

  function buildVectorReceiptPdf(pdf, filename) {
    var data = S || sample();
    var totals = calc();

    // Palette matching quotation.css (.invoice-body)
    var NAVY = [42, 65, 182];       // #2a41b6
    var GREEN = [13, 122, 85];      // rgba(13, 122, 85, 0.6) — invoice bars (60% opacity)
    var BAR_INK = [6, 36, 23];      // #062417 — 6.55:1 contrast on 60% emerald bar
    var BAR_OPACITY = 0.6;
    var ORANGE = [217, 72, 15];     // #d9480f
    var INK = [22, 27, 38];         // #161b26
    var MUTED = [91, 102, 130];     // #5b6682
    var LINE = [213, 217, 226];     // #d5d9e2
    var LINE_SOFT = [238, 240, 244];// #eef0f4
    var WHITE = [255, 255, 255];

    var pageW = pdf.internal.pageSize.getWidth();   // 210 mm
    var pageH = pdf.internal.pageSize.getHeight();  // 297 mm
    var cardX = 12;
    var cardY = 12;
    var cardW = pageW - 24;                         // 186 mm
    var L = 20;                                     // inner left
    var R = pageW - 20;                             // inner right (190 mm)
    var W = R - L;                                  // 170 mm

    // Clean white page background
    pdf.setFillColor(WHITE[0], WHITE[1], WHITE[2]);
    pdf.rect(0, 0, pageW, pageH, 'F');

    function hLine(x1, x2, yPos, color, width) {
      pdf.setDrawColor(color[0], color[1], color[2]);
      pdf.setLineWidth(width || 0.25);
      pdf.line(x1, yPos, x2, yPos);
    }

    // Green document bars are drawn at 60% opacity. Graphics state is scoped to
    // the fill only, so labels/borders drawn afterwards stay fully opaque.
    function fillBar(x, yPos, width, height) {
      var opaque = false;
      try {
        if (pdf.setGState && pdf.GState) {
          pdf.setGState(new pdf.GState({ opacity: BAR_OPACITY }));
          opaque = true;
        }
      } catch (e) { /* older jsPDF: fall back to solid fill */ }
      pdf.setFillColor(GREEN[0], GREEN[1], GREEN[2]);
      pdf.rect(x, yPos, width, height, 'F');
      if (opaque) {
        try { pdf.setGState(new pdf.GState({ opacity: 1 })); } catch (e) {}
      }
    }

    // ---- 1. Header Block (Logo + Company Info | QUOTATION + Date/Q#/CID) ----
    var y = 21;
    var logoData = getLogoDataUrl();
    if (logoData && logoData.dataUrl) {
      var maxW = 20;
      var maxH = 14;
      var ratio = (logoData.width && logoData.height) ? (logoData.width / logoData.height) : (20 / 12.6);
      var drawW = maxW;
      var drawH = drawW / ratio;
      if (drawH > maxH) {
        drawH = maxH;
        drawW = drawH * ratio;
      }
      pdf.addImage(logoData.dataUrl, 'JPEG', L, y - 2, drawW, drawH);
    }

    var coX = L + 24;
    var coR = 114;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(15);
    pdf.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
    pdf.text(String(data.coName || 'Data Quantals Solutions'), coX, y + 3);
    hLine(coX, coR, y + 5, LINE);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(ORANGE[0], ORANGE[1], ORANGE[2]);
    pdf.text(String(data.tagline || ''), coX, y + 9.5);
    hLine(coX, coR, y + 11.5, LINE);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
    pdf.text(String(data.coAddr1 || ''), coX, y + 16);
    hLine(coX, coR, y + 18, LINE);
    pdf.text(String(data.coAddr2 || ''), coX, y + 22);
    hLine(coX, coR, y + 24, LINE);
    pdf.text(String(data.coPhone || ''), coX, y + 28);
    hLine(coX, coR, y + 30, LINE);

    // Right header: QUOTATION + Metadata
    pdf.setFont('helvetica', 'bolditalic');
    pdf.setFontSize(18);
    pdf.setTextColor(0, 0, 0);
    pdf.text('RECEIPT', R, y + 3, { align: 'right' });

    var kvLblX = 148;
    var kvValX = 151;
    var kvY = y + 11.5;

    function drawKV(label, value, yPos) {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7);
      pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
      pdf.text(label, kvLblX, yPos, { align: 'right' });

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9.5);
      pdf.setTextColor(INK[0], INK[1], INK[2]);
      pdf.text(String(value || ''), kvValX, yPos);
      hLine(kvValX - 1, R, yPos + 2, LINE);
    }

    drawKV('DATE', formatDateDisplay(data.date), kvY);
    drawKV('RECEIPT #', data.qno, kvY + 7.5);
    drawKV('TPIN/ID', data.cid, kvY + 15);

    // ---- 2. Quotation For & Valid Until / Prepared By ----
    y = 58;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7);
    pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
    pdf.text('RECEIVED FROM', L, y);

    var forLines = [
      data.toName || '',
      data.toOrg || '',
      data.toAddr1 || '',
      data.toAddr2 || '',
      data.toPhone || ''
    ];
    var fy = y + 6;
    forLines.forEach(function (lineText) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9.5);
      pdf.setTextColor(INK[0], INK[1], INK[2]);
      if (lineText) {
        pdf.text(String(lineText), L + 1, fy);
      }
      hLine(L, coR, fy + 2, LINE);
      fy += 7;
    });

    drawKV('PAYMENT DATE', formatDateDisplay(data.valid), y + 6);
    drawKV('PREPARED BY', data.prep, y + 13.5);

    // ---- 3. Comments or Special Instructions ----
    y = fy + 5;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7);
    pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
    pdf.text('COMMENTS OR PAYMENT DETAILS', L, y);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9.5);
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    var commentLines = pdf.splitTextToSize(String(data.comments || ''), W - 2);
    if (commentLines.length) {
      pdf.text(commentLines, L + 1, y + 5.5);
    }
    var commentH = Math.max(1, commentLines.length) * 4.5;
    hLine(L, R, y + 5.5 + commentH, LINE);

    // ---- 4. Order Details Strip ----
    y = y + 11 + commentH;
    var stripCols = [
      { label: 'SALESPERSON', val: data.sales || '', w: 30 },
      { label: 'P.O. NUMBER', val: data.po || '', w: 26 },
      { label: 'SHIP DATE', val: data.shipDate || '', w: 26 },
      { label: 'SHIP VIA', val: data.shipVia || '', w: 26 },
      { label: 'F.O.B. POINT', val: data.fob || '', w: 28 },
      { label: 'PAYMENT METHOD', val: data.terms || '', w: 34 }
    ];
    var stripHdrH = 6.5;
    var stripValH = 8;

    fillBar(L, y, W, stripHdrH);

    pdf.setDrawColor(LINE[0], LINE[1], LINE[2]);
    pdf.setLineWidth(0.25);
    pdf.rect(L, y, W, stripHdrH + stripValH, 'S');

    var sx = L;
    stripCols.forEach(function (col, idx) {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(6.5);
      pdf.setTextColor(BAR_INK[0], BAR_INK[1], BAR_INK[2]);
      pdf.text(col.label, sx + 2, y + 4.4);

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.5);
      pdf.setTextColor(INK[0], INK[1], INK[2]);
      var cellLines = pdf.splitTextToSize(String(col.val), col.w - 4);
      if (cellLines.length) {
        pdf.text(cellLines[0], sx + 2, y + stripHdrH + 5.2);
      }
      if (idx > 0) {
        pdf.setDrawColor(LINE[0], LINE[1], LINE[2]);
        pdf.line(sx, y + stripHdrH, sx, y + stripHdrH + stripValH);
      }
      sx += col.w;
    });

    // ---- 5. Line Items Table ----
    y += stripHdrH + stripValH + 6;
    var tblCols = [
      { label: 'QUANTITY', w: 22, align: 'left' },
      { label: 'DESCRIPTION', w: 78, align: 'left' },
      { label: 'UNIT PRICE', w: 24, align: 'right' },
      { label: 'TAXABLE', w: 18, align: 'center' },
      { label: 'AMOUNT', w: 28, align: 'right' }
    ];
    var tblHdrH = 7;

    function drawTableHeader(yPos) {
      fillBar(L, yPos, W, tblHdrH);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7);
      pdf.setTextColor(BAR_INK[0], BAR_INK[1], BAR_INK[2]);
      var tx = L;
      tblCols.forEach(function (c) {
        var textX = c.align === 'right' ? tx + c.w - 2 : (c.align === 'center' ? tx + c.w / 2 : tx + 2);
        pdf.text(c.label, textX, yPos + 4.8, { align: c.align });
        tx += c.w;
      });
    }

    drawTableHeader(y);
    y += tblHdrH;

    var activeItems = (data.items || []).filter(function (it) { return !isBlank(it); });
    if (!activeItems.length) activeItems = [blankItem()];

    activeItems.forEach(function (it) {
      var descLines = pdf.splitTextToSize(String(it.d || ''), 74);
      var rowH = Math.max(7.5, descLines.length * 4.5 + 3);

      // Page break if needed before drawing row
      if (y + rowH > pageH - 28) {
        pdf.setDrawColor(LINE[0], LINE[1], LINE[2]);
        pdf.setLineWidth(0.3);
        pdf.roundedRect(cardX, cardY, cardW, Math.min(y + 4 - cardY, pageH - 24), 3.5, 3.5, 'S');
        pdf.addPage();
        pdf.setFillColor(WHITE[0], WHITE[1], WHITE[2]);
        pdf.rect(0, 0, pageW, pageH, 'F');
        y = 20;
        drawTableHeader(y);
        y += tblHdrH;
      }

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9.5);
      pdf.setTextColor(INK[0], INK[1], INK[2]);

      var rowY = y + 5;
      var qStr = it.q === '' || it.q == null ? '' : String(it.q);
      var pStr = it.p === '' || it.p == null ? '' : String(it.p);
      var tStr = it.t === 'T' ? 'Yes' : 'No';
      var aStr = (it.q === '' && it.p === '') ? '' : money(num(it.q) * num(it.p));

      pdf.text(qStr, L + 2, rowY);
      if (descLines.length) pdf.text(descLines, L + 24, rowY);
      pdf.text(pStr, L + 22 + 78 + 24 - 2, rowY, { align: 'right' });
      pdf.text(tStr, L + 22 + 78 + 24 + 9, rowY, { align: 'center' });
      pdf.text(aStr, R - 2, rowY, { align: 'right' });

      hLine(L, R, y + rowH, LINE_SOFT, 0.25);
      y += rowH;
    });

    // ---- 6. Notes & Totals ----
    if (y + 58 > pageH - 20) {
      pdf.setDrawColor(LINE[0], LINE[1], LINE[2]);
      pdf.setLineWidth(0.3);
      pdf.roundedRect(cardX, cardY, cardW, y + 4 - cardY, 3.5, 3.5, 'S');
      pdf.addPage();
      pdf.setFillColor(WHITE[0], WHITE[1], WHITE[2]);
      pdf.rect(0, 0, pageW, pageH, 'F');
      y = 22;
    } else {
      y += 7;
    }

    var notesTop = y;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7);
    pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
    pdf.text('NOTES', L, notesTop);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9.5);
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    var noteLines = pdf.splitTextToSize(String(data.notes || ''), 94);
    if (noteLines.length) {
      pdf.text(noteLines, L + 1, notesTop + 5.5);
    }
    var notesEndY = notesTop + 14 + Math.max(0, noteLines.length - 1) * 4.5;
    hLine(L, coR, notesEndY, LINE);

    var totLblX = 154;
    var totValX = R;
    var ty = notesTop + 1;

    function drawTotRow(label, val, underlineVal) {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7);
      pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
      pdf.text(label, totLblX, ty, { align: 'right' });

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9.5);
      pdf.setTextColor(INK[0], INK[1], INK[2]);
      pdf.text(String(val), totValX, ty, { align: 'right' });

      if (underlineVal) {
        hLine(158, R, ty + 2, LINE);
      }
      ty += 7.5;
    }

    drawTotRow('SUBTOTAL', money(totals.sub), false);
    drawTotRow('TAX RATE (%)', data.rate == null ? '0' : String(data.rate), true);
    drawTotRow('SALES TAX', money(totals.tax), false);
    drawTotRow('OTHER', data.other == null ? '0' : String(data.other), true);

    // Blue accent divider above Total
    hLine(132, totLblX, ty - 3, NAVY, 0.55);
    hLine(158, R, ty - 3, NAVY, 0.55);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(12.5);
    pdf.setTextColor(INK[0], INK[1], INK[2]);
    pdf.text('Total Paid', totLblX, ty + 2.5, { align: 'right' });

    pdf.setTextColor(ORANGE[0], ORANGE[1], ORANGE[2]);
    pdf.text(money(totals.total), totValX, ty + 2.5, { align: 'right' });

    // ---- 7. Footer ----
    y = Math.max(notesEndY, ty + 6) + 8;
    hLine(L, R, y, LINE);
    y += 6;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
    var footLines = pdf.splitTextToSize(String(data.footer || ''), W);
    if (footLines.length) {
      pdf.text(footLines, pageW / 2, y, { align: 'center' });
    }
    var contentBottom = y + Math.max(1, footLines.length) * 4 + 4;

    // Outer card rounded border
    var cardH = Math.max(contentBottom - cardY, 120);
    var drawnCardH = Math.min(cardH, pageH - 24);
    pdf.setDrawColor(LINE[0], LINE[1], LINE[2]);
    pdf.setLineWidth(0.3);
    pdf.roundedRect(cardX, cardY, cardW, drawnCardH, 3.5, 3.5, 'S');

    // Optional PAID stamp overlay (transparent background)
    if (S && S.stamp && S.stamp.visible) {
      var stampData = getTransparentStampDataUrl();
      if (stampData && stampData.dataUrl) {
        var stW = Math.max(18, Math.min(cardW * 0.92, (Number(S.stamp.wPct || 38) / 100) * cardW));
        var stRatio = (stampData.width && stampData.height) ? (stampData.width / stampData.height) : 1.5;
        var stH = stW / stRatio;
        var stX = cardX + (Number(S.stamp.xPct || 48) / 100) * cardW;
        var stY = cardY + (Number(S.stamp.yPct || 24) / 100) * drawnCardH;
        stX = Math.max(cardX, Math.min(cardX + cardW - stW, stX));
        stY = Math.max(cardY, Math.min(cardY + drawnCardH - stH, stY));
        pdf.addImage(stampData.dataUrl, 'PNG', stX, stY, stW, stH);
      }
    }

    pdf.save(filename);
  }

  async function generateAndDownloadPdf(rawFilename) {
    var filename = (rawFilename || '').trim() || getDefaultFilename();
    if (!/\.pdf$/i.test(filename)) filename += '.pdf';

    setStatus('saving', 'Loading PDF exporter\u2026');
    if (typeof html2pdf === 'undefined' && window.QFLazy) {
      try {
        await window.QFLazy.ensureHtml2Pdf();
      } catch (e) {
        setStatus('error', 'Could not load PDF exporter. Using print dialog.');
      }
    }
    setStatus('saving', 'Preparing ' + filename + '\u2026');

    if (typeof html2pdf !== 'undefined') {
      try {
        var tinyCanvas = document.createElement('canvas');
        tinyCanvas.width = 1;
        tinyCanvas.height = 1;
        var worker = html2pdf().set({
          margin: [0, 0, 0, 0],
          filename: filename,
          jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
        });
        worker.prop.canvas = tinyCanvas;
        worker
          .setPageSize()
          .toPdf()
          .then(function () {
            var pdf = this && this.prop && this.prop.pdf;
            if (!pdf) throw new Error('jsPDF instance unavailable');
            buildVectorReceiptPdf(pdf, filename);
          })
          .then(function () {
            setStatus('saved', 'Downloaded ' + filename);
            setTimeout(function () {
              setStatus('saved', 'All changes saved');
            }, 3000);
          })
          .catch(function (err) {
            console.error('Vector PDF generation error:', err);
            fallbackPrintDownload(filename);
          });
      } catch (err) {
        console.error('Vector PDF init error:', err);
        fallbackPrintDownload(filename);
      }
    } else {
      fallbackPrintDownload(filename);
    }
  }

  function fallbackPrintDownload(filename) {
    var prevTitle = document.title;
    document.title = filename.replace(/\.pdf$/i, '');
    window.print();
    setTimeout(function () { document.title = prevTitle; }, 2000);
    setStatus('saved', 'Downloaded ' + filename);
  }

  /* ---------------------------------------------- Draggable & Resizable Stamp */
  var stampEl = $('receiptStamp');
  var stampImgEl = $('receiptStampImg');
  var addStampBtn = $('addStamp');
  var removeStampBtn = $('removeStamp');
  var DEFAULT_STAMP = { visible: true, xPct: 48, yPct: 24, wPct: 38 };

  function clamp(val, min, max) { return Math.max(min, Math.min(max, val)); }

  function getTransparentStampDataUrl() {
    if (!stampImgEl || !stampImgEl.complete || !stampImgEl.naturalWidth) return null;
    try {
      var w = stampImgEl.naturalWidth;
      var h = stampImgEl.naturalHeight;
      var c = document.createElement('canvas');
      c.width = w; c.height = h;
      var ctx = c.getContext('2d');
      ctx.drawImage(stampImgEl, 0, 0, w, h);
      var imgData = ctx.getImageData(0, 0, w, h);
      var d = imgData.data;
      for (var i = 0; i < d.length; i += 4) {
        if (d[i] > 235 && d[i + 1] > 235 && d[i + 2] > 235) d[i + 3] = 0;
      }
      ctx.putImageData(imgData, 0, 0);
      return { dataUrl: c.toDataURL('image/png'), width: w, height: h };
    } catch (e) { return null; }
  }

  function renderStamp() {
    if (!stampEl) return;
    var st = S && S.stamp;
    if (!st || !st.visible) {
      stampEl.hidden = true;
      stampEl.classList.remove('is-selected');
      return;
    }
    stampEl.hidden = false;
    stampEl.style.left = clamp(Number(st.xPct != null ? st.xPct : DEFAULT_STAMP.xPct), 0, 92) + '%';
    stampEl.style.top = clamp(Number(st.yPct != null ? st.yPct : DEFAULT_STAMP.yPct), 0, 92) + '%';
    stampEl.style.width = clamp(Number(st.wPct != null ? st.wPct : DEFAULT_STAMP.wPct), 10, 92) + '%';
  }

  function selectStamp(selected) {
    if (!stampEl) return;
    stampEl.classList.toggle('is-selected', Boolean(selected));
  }

  if (addStampBtn) {
    addStampBtn.addEventListener('click', function () {
      if (!S) return;
      if (!S.stamp || !S.stamp.visible) {
        S.stamp = { visible: true, xPct: DEFAULT_STAMP.xPct, yPct: DEFAULT_STAMP.yPct, wPct: DEFAULT_STAMP.wPct };
        renderStamp();
        scheduleSave();
      }
      selectStamp(true);
      if (stampEl) stampEl.focus();
      setStatus('saved', 'PAID stamp added \u2014 drag to move or drag corners to resize');
    });
  }

  if (removeStampBtn) {
    removeStampBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (!S) return;
      S.stamp = { visible: false, xPct: DEFAULT_STAMP.xPct, yPct: DEFAULT_STAMP.yPct, wPct: DEFAULT_STAMP.wPct };
      renderStamp();
      scheduleSave();
    });
  }

  document.addEventListener('pointerdown', function (e) {
    if (!stampEl || stampEl.hidden) return;
    if (!stampEl.contains(e.target) && (!addStampBtn || !addStampBtn.contains(e.target))) {
      selectStamp(false);
    }
  });

  if (stampEl && sheet) {
    var interaction = null;
    stampEl.addEventListener('pointerdown', function (e) {
      if (!S || !S.stamp || !S.stamp.visible) return;
      if (e.target.closest('#removeStamp')) return;
      e.preventDefault();
      selectStamp(true);
      var handle = e.target.closest('[data-resize]');
      var sheetRect = sheet.getBoundingClientRect();
      var stampRect = stampEl.getBoundingClientRect();
      var aspect = (stampImgEl && stampImgEl.naturalWidth && stampImgEl.naturalHeight)
        ? (stampImgEl.naturalWidth / stampImgEl.naturalHeight)
        : (stampRect.width / Math.max(1, stampRect.height));
      interaction = {
        mode: handle ? 'resize' : 'drag',
        corner: handle ? handle.dataset.resize : null,
        pointerId: e.pointerId,
        startX: e.clientX, startY: e.clientY,
        sheetW: Math.max(1, sheetRect.width), sheetH: Math.max(1, sheetRect.height),
        origLeft: stampRect.left - sheetRect.left, origTop: stampRect.top - sheetRect.top,
        origW: stampRect.width, origH: stampRect.height, aspect: aspect || 1.5
      };
      stampEl.classList.add('is-dragging');
      if (stampEl.setPointerCapture) { try { stampEl.setPointerCapture(e.pointerId); } catch (err) {} }
    });

    stampEl.addEventListener('pointermove', function (e) {
      if (!interaction || e.pointerId !== interaction.pointerId) return;
      var dx = e.clientX - interaction.startX;
      var dy = e.clientY - interaction.startY;
      var sW = interaction.sheetW, sH = interaction.sheetH;
      var nextLeft = interaction.origLeft, nextTop = interaction.origTop, nextW = interaction.origW;
      if (interaction.mode === 'drag') {
        nextLeft = clamp(interaction.origLeft + dx, 0, Math.max(0, sW - interaction.origW));
        nextTop = clamp(interaction.origTop + dy, 0, Math.max(0, sH - interaction.origH));
      } else {
        var minW = 80, maxW = sW * 0.92, c = interaction.corner;
        var deltaW = (c === 'ne' || c === 'se') ? dx : -dx;
        nextW = clamp(interaction.origW + deltaW, minW, maxW);
        var nextH = nextW / interaction.aspect;
        if (c === 'nw' || c === 'sw') nextLeft = interaction.origLeft + (interaction.origW - nextW);
        if (c === 'nw' || c === 'ne') nextTop = interaction.origTop + (interaction.origH - nextH);
        if (nextLeft < 0) { nextW = clamp(nextW + nextLeft, minW, maxW); nextLeft = 0; nextH = nextW / interaction.aspect; }
        if (nextLeft + nextW > sW) { nextW = clamp(sW - nextLeft, minW, maxW); nextH = nextW / interaction.aspect; }
        nextTop = clamp(nextTop, 0, Math.max(0, sH - nextH));
      }
      S.stamp.xPct = Math.round((nextLeft / sW) * 10000) / 100;
      S.stamp.yPct = Math.round((nextTop / sH) * 10000) / 100;
      S.stamp.wPct = Math.round((nextW / sW) * 10000) / 100;
      stampEl.style.left = S.stamp.xPct + '%';
      stampEl.style.top = S.stamp.yPct + '%';
      stampEl.style.width = S.stamp.wPct + '%';
    });

    function finishStampInteraction(e) {
      if (!interaction || (e && e.pointerId !== interaction.pointerId)) return;
      stampEl.classList.remove('is-dragging');
      if (stampEl.releasePointerCapture) { try { stampEl.releasePointerCapture(interaction.pointerId); } catch (err) {} }
      interaction = null;
      scheduleSave();
    }
    stampEl.addEventListener('pointerup', finishStampInteraction);
    stampEl.addEventListener('pointercancel', finishStampInteraction);

    stampEl.addEventListener('keydown', function (e) {
      if (!S || !S.stamp || !S.stamp.visible) return;
      var step = e.shiftKey ? 3 : 1;
      if (e.key === 'ArrowLeft') { e.preventDefault(); S.stamp.xPct = clamp(S.stamp.xPct - step, 0, 92); renderStamp(); scheduleSave(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); S.stamp.xPct = clamp(S.stamp.xPct + step, 0, 92); renderStamp(); scheduleSave(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); S.stamp.yPct = clamp(S.stamp.yPct - step, 0, 92); renderStamp(); scheduleSave(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); S.stamp.yPct = clamp(S.stamp.yPct + step, 0, 92); renderStamp(); scheduleSave(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); S.stamp.visible = false; renderStamp(); scheduleSave(); }
      else if (e.key === 'Escape') { selectStamp(false); stampEl.blur(); }
    });
  }

  /* ------------------------------------------------------------ header chrome */
  function wireChrome(user) {
    var name = (user.name && user.name.trim()) ? user.name.trim() : (user.email || '');
    var initialEl = $('dash-initial');
    if (initialEl) {
      var img = user.avatar_url || user.avatarUrl || user.imageUrl || user.avatar;
      if (img) {
        var el = document.createElement('img');
        el.src = img; el.alt = '';
        el.style.cssText = 'width:100%;height:100%;border-radius:50%;object-fit:cover;display:block;';
        initialEl.textContent = '';
        initialEl.appendChild(el);
      } else {
        initialEl.textContent = (name.charAt(0) || '?').toUpperCase();
      }
    }
    var profileNameEl = $('dash-profile-name') || document.querySelector('.dash-profile-btn span:last-child');
    if (profileNameEl && name) {
      profileNameEl.textContent = name;
    }
  }

  var logout = $('logout');
  if (logout) logout.addEventListener('click', function () {
    logout.disabled = true;
    logout.textContent = 'Logging out\u2026';
    var done = function () {
      try {
        Object.keys(localStorage).forEach(function (k) {
          if (k.indexOf('quantalflow_') === 0) localStorage.removeItem(k);
        });
        sessionStorage.clear();
      } catch (e) { /* storage may be blocked */ }
      goToLogin();
    };
    save().then(function () {
      return fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    }).then(done, done);
  });

  function createEmptyDoc() {
    var d = todayIso();
    return {
      coName: '', tagline: '', addr1: '', addr2: '', phone: '', logo: '',
      date: d, custId: '', qno: generateDocNumber(''), valid: addDaysIso(d, VALID_DAYS), prepBy: '',
      toName: '', toOrg: '', toAddr1: '', toAddr2: '', toPhone: '', comments: '',
      salesperson: '', po: '', shipDate: '', shipVia: '', fob: '', terms: '',
      notes: '', footer: '', taxRate: 0, other: 0, items: [{ q: 1, d: '', p: 0, t: false }]
    };
  }

  /* ------------------------------------------------------------------ boot */
  function boot() {
    if (sheet) sheet.setAttribute('aria-busy', 'true');
    setStatus('saving', 'Loading your receipt…');

    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then(function (res) {
        if (res.status === 401) { goToLogin(); return null; }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (!data || !data.user) return null;
        wireChrome(data.user);
        return fetch('/api/receipt', { credentials: 'same-origin', cache: 'no-store' });
      })
      .then(function (res) {
        if (!res) return null;
        if (res.status === 401) { goToLogin(); return null; }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (!data) return;
        if (dirty) return;
        var saved = data.receipt;
        var fresh = !isValidReceipt(saved);
        S = fresh ? createEmptyDoc() : saved;
        if (!S.date || !/^\d{4}-\d{2}-\d{2}$/.test(S.date)) S.date = todayIso();
        if (!S.valid || !/^\d{4}-\d{2}-\d{2}$/.test(S.valid)) S.valid = addDaysIso(S.date, VALID_DAYS);
        if (!S.qno || !String(S.qno).trim()) S.qno = generateDocNumber('');
        fillFields();
        buildRows();
        if (sheet) sheet.removeAttribute('aria-busy');
        setStatus('saved', fresh ? 'New blank receipt ready' : 'All changes saved');
      })
      .catch(function (err) {
        S = createEmptyDoc();
        fillFields();
        buildRows();
        if (sheet) sheet.removeAttribute('aria-busy');
        setStatus('error', 'We could not load your receipt (' + err.message + '). Refresh to try again.');
      });
  }

  boot();
})();
