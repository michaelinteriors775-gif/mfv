/* MFV Transfer pages: #/transfer (send), #/transfer/receive, #/transfer/links, #/receive/CODE (direct), #/get/ID (cloud) */
(function (S) {
  'use strict';
  const { $, $$, esc, icon } = S;
  const T = S.transfer;
  S.handoff.transfer = null;

  const fmtTime = ms => { const s = Math.ceil(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const UI = S.cloudUI;
  const rateEta = p => (p.rate > 0 ? ' · ' + S.bytes(p.rate) + '/s' : '') + (p.rate > 0 && p.done > p.total * .03 && p.done < p.total ? ' · ' + UI.eta((p.total - p.done) / p.rate) : '');
  const fileIc = n => { const e = S.ext(n); return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'heic', 'bmp'].includes(e) ? 'image' : e === 'pdf' ? 'pdf' : e === 'zip' ? 'zip' : 'doc'; };
  const fileRow = (f, extra) => '<li class="qt-file"><span class="tile-icon sm c-util">' + icon(fileIc(f.name)) + '</span><div class="qt-fi"><p class="qt-fn" title="' + esc(f.name) + '">' + esc(f.name) + '</p><p class="muted sm">' + S.bytes(f.size) + '</p></div>' + (extra || '') + '</li>';

  const copy = UI.copy;

  S.pages.transfer = function (root, mode, code) {
    const HEAD = {
      send: ['Send files.', 'From any device to any other. Pick files, show the code, done. No account, no app.'],
      receive: ['Receive files.', 'Scan the QR code, open the link or type the code from the sending device.'],
      links: ['My links.', 'Cloud links you created in this browser. Copy them again, or delete them before they expire.'],
      get: ['Files for you.', 'Someone shared these files with you through MFV Transfer.']
    }[mode];
    const tab = (href, id, ic, label) => '<a href="' + href + '" class="' + (mode === id ? 'on' : '') + '"' + (mode === id ? ' aria-current="page"' : '') + '>' + icon(ic) + label + '</a>';
    root.innerHTML =
      '<section class="page-head tx-head"><div class="wrap"><p class="tx-mark">' + icon('transfer') + 'MFV Transfer</p>' +
      '<h1>' + HEAD[0] + '</h1><p class="lead">' + HEAD[1] + '</p>' +
      '<nav class="qt-tabs" aria-label="MFV Transfer">' + tab('#/transfer', 'send', 'send', 'Send') + tab('#/transfer/receive', 'receive', 'receive', 'Receive') + tab('#/transfer/links', 'links', 'layers', 'My links') + '</nav>' +
      '</div></section>' +
      '<section class="wrap qt-body"><div class="qt-main"></div>' +
      '<aside class="qt-side card"><h2 class="h-sm">Two ways to send</h2>' +
      '<div class="tx-way">' + UI.badge('direct') + '<p>Files go straight between the two devices over an encrypted connection and are never stored. Both keep the page open. Codes last ' + S.config.transfer.sessionMinutes + ' minutes.</p></div>' +
      '<div class="tx-way">' + UI.badge('cloud') + '<p>Files are uploaded to temporary storage and deleted when the link expires. The other person can download later. Not end-to-end encrypted.</p></div>' +
      '<p class="muted sm">A connection service helps direct devices find each other. It never sees your files. <a href="#/privacy">Details</a></p></aside></section>';
    const main = $('.qt-main', root);
    if (mode === 'links') UI.links(main);
    else if (mode === 'get') UI.open(main, code);
    else if (mode === 'receive') receiveView(main, code);
    else sendView(main);
    // Fetch what the next step needs now, so the QR code and connection are instant later.
    if (mode === 'send') ['qrcode', 'peerjs'].forEach(l => S.lib(l).catch(() => { /* retried when needed */ }));
  };

  /* ================= SEND ================= */
  function sendView(main) {
    let files = S.handoff.transfer || [];
    const fromTool = !!S.handoff.transfer;
    S.handoff.transfer = null;
    let sess = null, began = false;
    let conf = null, method = T.supported() ? 'direct' : 'cloud', hours = 24, chose = false, picking = false, left = false;
    S.cloud.config().then(c => { conf = c; hours = c.limits.expiryHours[c.limits.expiryHours.length - 1]; if (picking && !left) pickStage(); return c.cloud ? S.dash.expiry() : null; })
      .then(h => { if (h && !chose && conf.limits.expiryHours.includes(h)) { hours = h; if (picking && !left && method === 'cloud') pickStage(); } });
    const sum = () => files.reduce((n, f) => n + f.size, 0);
    /* Why a cloud link can't be used for these files ('' = it can). */
    const cloudIssue = () => !conf ? 'Checking…' : !conf.cloud ? 'Not available yet on this site' : files.length > conf.limits.maxFiles ? 'Up to ' + conf.limits.maxFiles + ' files' : sum() > conf.limits.maxTransferBytes ? 'These files are over the ' + S.bytes(conf.limits.maxTransferBytes) + ' limit' : '';
    function toCloud() { picking = false; const fs = files.slice(); UI.send(main, fs, hours, back => { files = back; pickStage(); }); }
    const leave = () => { left = true; if (sess) { sess.cancel(); sess = null; } files = []; };
    S.onLeave(leave);
    const guard = e => { if (sess && ['connected', 'sending', 'finishing', 'interrupted'].includes(sess.status)) { e.preventDefault(); e.returnValue = ''; } };
    addEventListener('beforeunload', guard); S.onLeave(() => removeEventListener('beforeunload', guard));

    function methodPicker() {
      const no = cloudIssue(), direct = T.supported();
      if (no && method === 'cloud' && direct) method = 'direct';
      const opt = (id, title, text, off) => '<label class="tx-opt' + (off ? ' off' : '') + '"><input type="radio" name="tx-method" value="' + id + '"' + (method === id ? ' checked' : '') + (off ? ' disabled' : '') + '><span class="lv-dot"></span><b>' + title + '</b><span>' + text + '</span>' + (off ? '<em>' + esc(off) + '</em>' : '') + '</label>';
      return '<fieldset class="tx-method"><legend class="sr">How to send</legend>' +
        opt('direct', 'Direct to a device', 'Fastest and never stored. The other device must be online now. Up to ' + S.config.transfer.maxTotalMB / 1024 + ' GB.', direct ? '' : 'This browser can’t connect directly') +
        opt('cloud', 'Shareable link', 'Uploads to temporary storage, so they can download later. Up to ' + S.bytes((conf || { limits: { maxTransferBytes: 104857600 } }).limits.maxTransferBytes) + '.', no) + '</fieldset>' +
        (method === 'cloud' && !no ? '<div class="tx-exp"><span class="lbl">Delete after</span><div class="seg">' + conf.limits.expiryHours.map(h => '<label><input type="radio" name="tx-hours" value="' + h + '"' + (h === hours ? ' checked' : '') + '><span>' + (h === 1 ? '1 hour' : h % 24 === 0 && h > 24 ? h / 24 + ' days' : h + ' hours') + '</span></label>').join('') + '</div></div>' : '');
    }
    function pickStage() {
      picking = true;
      const total = sum();
      main.innerHTML =
        (fromTool && files.length ? '<div class="note qt-from">' + icon('check') + '<p>Your converted ' + (files.length === 1 ? 'file is' : 'files are') + ' ready to send.</p></div>' : '') +
        '<div class="dropzone qt-dz" tabindex="0" role="button" aria-label="Choose files to send"' + (files.length ? ' hidden' : '') + '><div class="dz-inner"><span class="dz-icon">' + icon('send') + '</span>' +
        '<p class="dz-title">Choose files to send</p><p class="dz-sub">or drop them here</p><span class="btn btn-primary" data-browse>' + icon('plus') + 'Browse files</span>' +
        '<p class="dz-types">Any file type · Multiple files allowed · Up to ' + S.config.transfer.maxTotalMB / 1024 + ' GB in total</p></div></div>' +
        '<div class="issues" aria-live="polite"></div>' +
        (files.length ? '<div class="card"><div class="card-head"><div><h2 class="h-sm">Files to send</h2><p class="muted sm">' + files.length + (files.length === 1 ? ' file' : ' files') + ' · ' + S.bytes(total) + '</p></div>' +
          '<div class="row-gap"><button class="btn btn-ghost btn-sm" data-add>' + icon('plus') + 'Add more</button><button class="btn btn-ghost btn-sm" data-clear>' + icon('trash') + 'Clear</button></div></div>' +
          '<ul class="qt-files">' + files.map((f, i) => fileRow(f, '<button class="icon-btn sm" data-rm="' + i + '" aria-label="Remove ' + esc(f.name) + '">' + icon('x') + '</button>')).join('') + '</ul>' +
          methodPicker() +
          '<div class="qt-foot"><button class="btn btn-primary btn-lg" data-create' + (method === 'cloud' && cloudIssue() ? ' disabled' : '') + '>' + (method === 'cloud' ? icon('upload') + 'Upload and create link' : icon('transfer') + 'Start transfer') + '</button></div></div>' : '');
      main.onchange = e => {
        if (e.target.name === 'tx-method') { method = e.target.value; pickStage(); const r = $('[name="tx-method"]:checked', main); if (r) r.focus({ preventScroll: true }); }
        else if (e.target.name === 'tx-hours') { hours = +e.target.value; chose = true; }
      };
      const dzEl = $('.qt-dz', main);
      S.dropzone(dzEl, { accept: ['*'], multiple: true, onFiles: fs => { files = files.concat(fs.filter(f => f.size > 0)); if (fs.some(f => !f.size)) S.toast('Empty files were skipped', 'err'); pickStage(); } });
      main.onclick = e => {
        const t = e.target.closest('[data-rm],[data-add],[data-clear],[data-create]'); if (!t) return;
        if (t.dataset.rm != null) { files.splice(+t.dataset.rm, 1); pickStage(); }
        else if (t.hasAttribute('data-add')) $('input[type=file]', dzEl).click();
        else if (t.hasAttribute('data-clear')) { files = []; pickStage(); }
        else if (t.hasAttribute('data-create')) { if (method === 'cloud') toCloud(); else start(t); }
      };
    }

    async function start(btn) {
      picking = false; began = false;
      btn.disabled = true; btn.innerHTML = '<span class="spinner sm"></span>Creating transfer…';
      const ui = {};
      sess = T.createSender(files, {
        state: (st, d) => onState(st, d),
        tick: left => { const el = $('[data-left]', main); if (el) el.textContent = fmtTime(left); },
        progress: p => progress(p),
        sent: f => { const li = $('[data-fid="' + f.id + '"]', main); if (li) li.classList.add('ok'); }
      });
      try { await sess.start(); }
      catch (e) { sess = null; pickStage(); showErr(T.explain(e)); }
      function onState(st, d) {
        if (st === 'sending' && !began) { began = true; S.track({ type: 'direct', event: 'started' }); }
        else if (st === 'done') { S.track({ type: 'direct', event: 'completed', files: d.count, bytes: d.total }); S.recordDirect(d.count, d.total); }
        else if (began && (st === 'error' || st === 'expired')) S.track({ type: 'direct', event: 'failed' });
        if (st === 'waiting') waitingStage(d);
        else if (st === 'connected') statusLine('Device connected. Waiting for the other device to accept…', true);
        else if (st === 'sending') sendingStage();
        else if (st === 'finishing') statusLine('All data sent. Waiting for the other device to confirm…', true);
        else if (st === 'interrupted') { statusLine('Connection lost. Open the link or enter the code again on the other device to resume. Files already received will not be sent again.', false, 'warn'); }
        else if (st === 'rewaiting') statusLine('The other device disconnected before accepting. Still waiting…', true);
        else if (st === 'declined') { statusLine('The other device declined the files. You can share the code again, or cancel.', false, 'warn'); }
        else if (st === 'done') doneStage(d);
        else if (st === 'expired') endStage('This transfer code has expired', 'Codes last ' + S.config.transfer.sessionMinutes + ' minutes. Create a new transfer to try again.');
        else if (st === 'cancelled') endStage('Transfer cancelled', d && d.by === 'receiver' ? 'The other device cancelled the transfer.' : 'The transfer was stopped.');
        else if (st === 'error') { endStage('Transfer stopped', d); }
      }
      void ui;
    }
    function showErr(msg) { const box = $('.issues', main); if (box) box.innerHTML = '<div class="issue">' + icon('alert') + '<div><p>' + esc(msg) + '</p></div></div>'; }

    async function waitingStage(d) {
      main.innerHTML =
        '<div class="card qt-share"><div class="qt-qr" aria-label="QR code for the transfer link"><div class="spinner"></div></div>' +
        '<div class="qt-share-info">' + UI.badge('direct') +
        '<h2 class="h-md">Open this on your other device</h2>' +
        '<p class="muted">Scan the QR code with the other device’s camera, open the link, or go to MFV Transfer → Receive and type the code. Keep this page open.</p>' +
        '<label class="lbl" for="qt-code">Transfer code</label><div class="qt-copyrow"><output id="qt-code" class="qt-code">' + T.formatCode(d.code) + '</output><button class="btn btn-ghost btn-sm" data-copy-code>' + icon('copy') + 'Copy code</button></div>' +
        '<label class="lbl" for="qt-link">Transfer link</label><div class="qt-copyrow"><input id="qt-link" class="input" readonly value="' + esc(d.link) + '"><button class="btn btn-ghost btn-sm" data-copy-link>' + icon('copy') + 'Copy link</button></div>' +
        '<p class="qt-status" role="status"><span class="spinner sm"></span><span class="qt-st-text">Waiting for the other device…</span></p>' +
        '<p class="muted sm">' + icon('clock') + ' Code expires in <b data-left>' + S.config.transfer.sessionMinutes + ':00</b>. Only share it with people you trust: anyone with the code can receive these files.</p>' +
        '</div></div>' + progressCard() + '<div class="qt-foot-row row-gap">' + (cloudIssue() ? '' : '<button class="btn btn-ghost" data-tocloud>' + icon('upload') + 'Won’t connect? Send as a link instead</button>') + '<button class="btn btn-ghost" data-cancel>' + icon('x') + 'Cancel transfer</button></div>';
      main.onclick = e => {
        if (e.target.closest('[data-copy-code]')) copy(T.formatCode(d.code), 'Transfer code');
        else if (e.target.closest('[data-copy-link]')) copy(d.link, 'Transfer link');
        else if (e.target.closest('[data-tocloud]')) { if (sess) sess.cancel(); sess = null; toCloud(); }
        else if (e.target.closest('[data-cancel]')) { const mid = sess && sess.status === 'sending'; if (sess) sess.cancel(); sess = null; endStage('Transfer cancelled', mid ? 'The transfer was stopped before it finished, and the code no longer works.' : 'The code no longer works. Your files were not sent.'); }
      };
      $('#qt-link', main).addEventListener('focus', e => e.target.select());
      UI.drawQR($('.qt-qr', main), d.link);
    }
    function progressCard() {
      return '<div class="card qt-prog" hidden><div class="prog-top"><span class="spinner lg"></span><div><p class="prog-label">Sending…</p><p class="muted sm qt-prog-sub"></p></div><span class="prog-pct">0%</span></div>' +
        '<div class="bar"><span></span></div><ul class="qt-files">' + (sess ? sess.files : []).map(f => fileRow(f, '<span class="qt-tick">' + icon('check') + '</span>').replace('<li class="qt-file"', '<li class="qt-file" data-fid="' + f.id + '"')).join('') + '</ul></div>';
    }
    function statusLine(text, busy, kind) {
      const p = $('.qt-status', main); if (!p) return;
      p.className = 'qt-status' + (kind ? ' ' + kind : '');
      p.innerHTML = (busy ? '<span class="spinner sm"></span>' : icon(kind === 'warn' ? 'alert' : 'info')) + '<span class="qt-st-text">' + esc(text) + '</span>';
    }
    function sendingStage() {
      statusLine('1 device connected. Sending files directly…', true);
      const alt = $('[data-tocloud]', main); if (alt) alt.hidden = true;
      const pc = $('.qt-prog', main); if (pc) { pc.hidden = false; pc.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    }
    function progress(p) {
      const pc = $('.qt-prog', main); if (!pc) return;
      const pct = p.total ? Math.floor(p.done / p.total * 100) : 100;
      $('.prog-label', pc).textContent = 'Sending ' + p.file.name;
      $('.qt-prog-sub', pc).textContent = S.bytes(p.done) + ' of ' + S.bytes(p.total) + rateEta(p);
      $('.prog-pct', pc).textContent = pct + '%';
      $('.bar span', pc).style.width = pct + '%';
    }
    function doneStage(d) {
      sess = null;
      main.innerHTML = '<div class="card done-card"><div class="done-head"><span class="done-ic">' + icon('check') + '</span><div><h2>Transfer completed</h2>' +
        '<p class="muted">' + d.count + (d.count === 1 ? ' file' : ' files') + ' (' + S.bytes(d.total) + ') received by the other device. The connection is closed and the code no longer works.</p></div></div>' +
        '<div class="done-actions"><button class="btn btn-primary" data-new>' + icon('send') + 'Send more files</button><a class="btn btn-ghost" href="#/tools">' + icon('grid') + 'Convert another file</a></div></div>';
      files = [];
      main.onclick = e => { if (e.target.closest('[data-new]')) pickStage(); };
    }
    function endStage(title, msg) {
      sess = null;
      main.innerHTML = '<div class="card done-card"><div class="done-head"><span class="done-ic warn">' + icon('info') + '</span><div><h2>' + esc(title) + '</h2><p class="muted">' + esc(msg || '') + '</p></div></div>' +
        '<div class="done-actions"><button class="btn btn-primary" data-retry>' + icon('refresh') + 'Start a new transfer</button></div></div>';
      main.onclick = e => { if (e.target.closest('[data-retry]')) pickStage(); };
    }
    pickStage();
  }

  /* ================= RECEIVE ================= */
  function receiveView(main, initial) {
    let rx = null, results = [], scanner = null, gone = false;
    const leave = () => { gone = true; stopScan(); if (rx) rx.release(); rx = null; results = []; };
    S.onLeave(leave);
    const guard = e => { if (rx && rx.accepted && !rx.ended) { e.preventDefault(); e.returnValue = ''; } };
    addEventListener('beforeunload', guard); S.onLeave(() => removeEventListener('beforeunload', guard));

    function enterStage(prefill, errMsg) {
      main.innerHTML =
        '<div class="card qt-recv"><h2 class="h-md">Receive files</h2><p class="muted">Enter the code shown on the sending device, or paste the transfer link.</p>' +
        '<form class="qt-form" novalidate><label class="lbl" for="qt-in">Transfer code or link</label>' +
        '<div class="qt-copyrow"><input id="qt-in" class="input qt-in" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="e.g. 7KQ2M-X9PTB" value="' + esc(prefill || '') + '">' +
        '<button class="btn btn-primary" type="submit">' + icon('receive') + 'Receive files</button></div></form>' +
        '<div class="issues" aria-live="polite">' + (errMsg ? '<div class="issue">' + icon('alert') + '<div><p>' + esc(errMsg) + '</p></div></div>' : '') + '</div>' +
        '<div class="qt-or"><span>or</span></div>' +
        '<button class="btn btn-ghost btn-block" data-scan>' + icon('camera') + 'Scan QR code</button>' +
        '<div class="qt-scan" hidden><video playsinline muted></video><span class="qt-scan-frame" aria-hidden="true"></span><p class="muted sm">Point your camera at the QR code on the sending device.</p><button class="btn btn-ghost btn-sm" data-stopscan>Stop camera</button></div>' +
        '<p class="muted sm qt-tip">' + icon('info') + ' Tip: on a phone, you can also scan the QR code with the normal camera app. It opens this page and connects automatically.</p></div>';
      $('.qt-form', main).addEventListener('submit', e => { e.preventDefault(); find($('#qt-in', main).value); });
      main.onclick = e => {
        if (e.target.closest('[data-scan]')) startScan();
        else if (e.target.closest('[data-stopscan]')) stopScan();
      };
    }

    /* A typed code can belong to a cloud link or to a direct transfer: check cloud links first. */
    async function find(raw) {
      const id = S.cloud.parseLink(raw);
      if (id) { stopScan(); location.hash = '#/get/' + id; return; }
      const code = T.normalizeCode(raw);
      if (!code || /#\/receive\//.test(raw)) { go(raw); return; }
      const b = $('.qt-form button', main); b.disabled = true; b.innerHTML = '<span class="spinner sm"></span>Looking…';
      const c = await S.cloud.config();
      if (c.cloud) {
        try { const m = await S.cloud.find(code); if (!gone) location.hash = '#/get/' + m.id; return; }
        catch (e) { if (gone) return; if ([400, 409, 410, 429].includes(e.status)) { enterStage(raw, e.message); return; } }
      }
      if (!gone) go(raw);
    }
    function go(raw) {
      if (!T.supported()) { enterStage(raw, T.explain({ type: 'browser-incompatible' })); return; }
      stopScan();
      const code = T.normalizeCode(raw);
      if (!code) { enterStage(raw, 'That doesn’t look like a transfer code. Codes have 10 letters and numbers, like 7KQ2M-X9PTB.'); return; }
      if (location.hash !== '#/receive/' + code) history.replaceState(null, '', '#/receive/' + code);
      connect(code);
    }

    async function connect(code) {
      main.innerHTML = '<div class="card qt-prog"><div class="prog-top"><span class="spinner lg"></span><div><p class="prog-label">Connecting to the sending device…</p><p class="muted sm">Code ' + esc(T.formatCode(code)) + '. This usually takes a few seconds.</p></div></div>' +
        '<div class="qt-foot-row"><button class="btn btn-ghost btn-sm" data-cancel>' + icon('x') + 'Cancel</button></div></div>';
      main.onclick = e => { if (e.target.closest('[data-cancel]')) { if (rx) rx.close(); rx = null; history.replaceState(null, '', '#/transfer/receive'); enterStage(T.formatCode(code)); } };
      if (!rx || rx.code !== code) { if (rx) rx.release(); results = []; rx = T.createReceiver(code, handlers()); }
      try { await rx.connect(); }
      catch (e) {
        if (!rx) return;
        rx.close();
        if (results.length) { endStage('Could not resume the transfer', T.explain(e) + ' Files that arrived completely are kept below.'); return; }
        rx = null; enterStage(T.formatCode(code), T.explain(e));
      }
    }

    function handlers() {
      return {
        state: (st, d) => {
          if (st === 'offer') offerStage(d);
          else if (st === 'receiving') receivingStage();
          else if (st === 'done') doneStage();
          else if (st === 'interrupted') interruptedStage(d);
          else if (st === 'cancelled') endStage('Transfer cancelled', 'The sending device cancelled the transfer.' + (results.length ? ' Files that arrived completely are kept below.' : ''));
          else if (st === 'error') endStage('Transfer stopped', d);
        },
        progress: p => {
          const pc = $('.qt-prog', main); if (!pc) return;
          const pct = p.total ? Math.floor(p.done / p.total * 100) : 100;
          $('.prog-label', pc).textContent = 'Receiving ' + p.file.name;
          $('.qt-prog-sub', pc).textContent = S.bytes(p.done) + ' of ' + S.bytes(p.total) + rateEta(p);
          $('.prog-pct', pc).textContent = pct + '%';
          $('.bar span', pc).style.width = pct + '%';
        },
        file: f => { results.push(f); const li = $('[data-fid="' + f.id + '"]', main); if (li) li.classList.add('ok'); }
      };
    }

    function offerStage(m) {
      main.innerHTML = '<div class="card"><div class="card-head"><div><h2 class="h-sm">Incoming files</h2><p class="muted sm">' + m.files.length + (m.files.length === 1 ? ' file' : ' files') + ' · ' + S.bytes(m.total) + '</p></div>' + UI.badge('direct') + '</div>' +
        '<ul class="qt-files">' + m.files.map(f => fileRow(f)).join('') + '</ul>' +
        '<div class="qt-foot"><p class="muted sm">Only accept files you are expecting.</p><div class="row-gap"><button class="btn btn-ghost" data-decline>Decline</button><button class="btn btn-primary btn-lg" data-accept>' + icon('download') + 'Accept and receive</button></div></div></div>';
      main.onclick = e => {
        if (e.target.closest('[data-accept]')) rx.accept();
        else if (e.target.closest('[data-decline]')) { rx.decline(); rx = null; history.replaceState(null, '', '#/transfer/receive'); enterStage('', null); S.toast('Transfer declined'); }
      };
    }
    function receivingStage() {
      const m = rx.manifest;
      main.innerHTML = '<div class="card qt-prog"><div class="prog-top"><span class="spinner lg"></span><div><p class="prog-label">Receiving…</p><p class="muted sm qt-prog-sub">Keep this page open.</p></div><span class="prog-pct">0%</span></div>' +
        '<div class="bar"><span></span></div><ul class="qt-files">' + m.files.map(f => fileRow(f, '<span class="qt-tick">' + icon('check') + '</span>').replace('<li class="qt-file"', '<li class="qt-file' + (results.some(r => r.id === f.id) ? ' ok' : '') + '" data-fid="' + f.id + '"')).join('') + '</ul>' +
        '<div class="qt-foot-row"><button class="btn btn-ghost" data-cancel>' + icon('x') + 'Cancel transfer</button></div></div>';
      main.onclick = e => { if (e.target.closest('[data-cancel]')) { rx.cancel(); endStage('Transfer cancelled', results.length ? 'Files that arrived completely are kept below.' : 'No files were received.'); } };
    }
    function interruptedStage(d) {
      main.innerHTML = '<div class="card done-card"><div class="done-head"><span class="done-ic warn">' + icon('alert') + '</span><div><h2>Connection lost</h2>' +
        '<p class="muted">' + d.got + ' of ' + d.of + ' files arrived before the connection dropped. Make sure the sending device still has its transfer page open, then resume. Files already received won’t be sent again.</p></div></div>' +
        '<div class="done-actions"><button class="btn btn-primary" data-resume>' + icon('refresh') + 'Resume transfer</button><button class="btn btn-ghost" data-stop>Stop</button></div></div>' + resultsHtml();
      main.onclick = e => {
        if (e.target.closest('[data-resume]')) connect(rx.code);
        else if (e.target.closest('[data-stop]')) { rx.close(); endStage('Transfer stopped', results.length ? 'Files that arrived completely are kept below.' : 'No files were received.'); }
        else resultClick(e);
      };
    }
    function doneStage() {
      const total = results.reduce((n, r) => n + r.blob.size, 0);
      main.innerHTML = '<div class="card done-card"><div class="done-head"><span class="done-ic">' + icon('check') + '</span><div><h2>Transfer completed</h2>' +
        '<p class="muted">' + results.length + (results.length === 1 ? ' file' : ' files') + ' · ' + S.bytes(total) + ' received. The connection is closed. Files stay in this tab only until you leave the page.</p></div></div>' +
        '<div class="done-actions">' + (results.length > 1 ? '<button class="btn btn-primary" data-zip>' + icon('download') + 'Download all (ZIP)</button>' : '<button class="btn btn-primary" data-dl="0">' + icon('download') + 'Download</button>') +
        '<button class="btn btn-ghost" data-clearmem>' + icon('trash') + 'Clear from this device</button></div></div>' + resultsHtml(true);
      main.onclick = resultClick;
      fillPreviews();
    }
    function endStage(title, msg) {
      main.innerHTML = '<div class="card done-card"><div class="done-head"><span class="done-ic warn">' + icon('info') + '</span><div><h2>' + esc(title) + '</h2><p class="muted">' + esc(msg || '') + '</p></div></div>' +
        '<div class="done-actions"><button class="btn btn-primary" data-again>' + icon('receive') + 'Receive other files</button></div></div>' + resultsHtml(true);
      main.onclick = e => { if (e.target.closest('[data-again]')) { if (rx) rx.release(); rx = null; results = []; history.replaceState(null, '', '#/transfer/receive'); enterStage(''); } else resultClick(e); };
      fillPreviews();
    }
    function resultsHtml(withPrev) {
      if (!results.length) return '';
      return '<div class="result-grid qt-results">' + results.map((r, i) => {
        const ext = S.ext(r.name);
        return '<article class="result"><div class="r-prev" data-prev="' + i + '">' + icon(fileIc(r.name)) + '</div><div class="r-body"><p class="r-name" title="' + esc(r.name) + '">' + esc(r.name) + '</p>' +
          '<p class="r-meta"><span class="ext-badge">' + esc((ext || 'file').toUpperCase()) + '</span>' + S.bytes(r.blob.size) + '</p>' +
          '<div class="r-actions"><button class="btn btn-primary btn-sm" data-dl="' + i + '">' + icon('download') + 'Download</button>' +
          (withPrev ? '<button class="btn btn-ghost btn-sm" data-pv="' + i + '">' + icon('eye') + 'Preview</button>' : '') + '</div></div></article>';
      }).join('') + '</div>';
    }
    function fillPreviews() {
      results.forEach((r, i) => {
        const el = $('[data-prev="' + i + '"]', main);
        if (el && (/^image\/(png|jpe?g|webp|gif|svg)/.test(r.blob.type) || /^(jpe?g|png|webp|gif)$/.test(S.ext(r.name)))) el.innerHTML = '<img alt="Preview of ' + esc(r.name) + '" src="' + S.url(r.blob) + '">';
      });
    }
    async function resultClick(e) {
      const t = e.target.closest('[data-dl],[data-pv],[data-zip],[data-clearmem]'); if (!t) return;
      if (t.dataset.dl != null) { const r = results[+t.dataset.dl]; S.download(r.blob, r.name); }
      else if (t.dataset.pv != null) S.preview(results[+t.dataset.pv]);
      else if (t.hasAttribute('data-zip')) {
        t.disabled = true; const old = t.innerHTML; t.innerHTML = '<span class="spinner sm"></span>Zipping…';
        try {
          const JSZip = await S.lib('jszip'); const zip = new JSZip(); const used = {};
          results.forEach(r => { let n = r.name, k = 1; while (used[n]) n = S.base(r.name) + ' (' + (k++) + ')' + (S.ext(r.name) ? '.' + S.ext(r.name) : ''); used[n] = 1; zip.file(n, r.blob); });
          S.download(await zip.generateAsync({ type: 'blob', compression: 'STORE' }), 'mfv-transfer.zip');
        } catch (err) { S.toast(S.friendlyError(err), 'err'); }
        t.disabled = false; t.innerHTML = old;
      } else if (t.hasAttribute('data-clearmem')) {
        if (rx) rx.release(); rx = null; results = []; S.releaseUrls();
        history.replaceState(null, '', '#/transfer/receive'); enterStage(''); S.toast('Received files cleared from this device', 'ok');
      }
    }

    /* ---- QR scanning ---- */
    async function startScan() {
      const box = $('.qt-scan', main); if (!box) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { S.toast('Camera is not available in this browser. Type the code instead.', 'err'); return; }
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); }
      catch (e) { S.toast(e.name === 'NotAllowedError' ? 'Camera permission was denied. Type the code instead.' : 'Could not start the camera. Type the code instead.', 'err'); return; }
      const video = $('video', box); video.srcObject = stream; box.hidden = false; $('[data-scan]', main).hidden = true;
      await video.play().catch(() => {});
      const detector = 'BarcodeDetector' in window ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;
      const jsQR = detector ? null : await S.lib('jsqr').catch(() => null);
      const c = document.createElement('canvas'); const g = c.getContext('2d', { willReadFrequently: true });
      scanner = { stream, timer: null };
      const loop = async () => {
        if (!scanner || !video.videoWidth) { if (scanner) scanner.timer = setTimeout(loop, 250); return; }
        let text = null;
        try {
          if (detector) { const r = await detector.detect(video); text = r[0] && r[0].rawValue; }
          else if (jsQR) {
            const w = Math.min(640, video.videoWidth), h = Math.round(w * video.videoHeight / video.videoWidth);
            c.width = w; c.height = h; g.drawImage(video, 0, 0, w, h);
            const r = jsQR(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' }); text = r && r.data;
          }
        } catch (e) { /* keep scanning */ }
        if (text && S.cloud.parseLink(text)) { find(text); return; }
        if (text && T.normalizeCode(text)) { go(text); return; }
        if (scanner) scanner.timer = setTimeout(loop, 250);
      };
      loop();
    }
    function stopScan() {
      if (!scanner) return;
      clearTimeout(scanner.timer); scanner.stream.getTracks().forEach(t => t.stop()); scanner = null;
      const box = $('.qt-scan', main); if (box) { box.hidden = true; const v = $('video', box); if (v) v.srcObject = null; }
      const b = $('[data-scan]', main); if (b) b.hidden = false;
    }

    if (initial && T.normalizeCode(initial)) go(initial); else enterStage(initial || '');
  }
})(window.MFV);
