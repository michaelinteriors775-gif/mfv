/* MFV Transfer cloud screens: upload, share, open a link (#/get/ID), my links (#/transfer/links). */
(function (S) {
  'use strict';
  const { $, $$, esc, icon } = S;
  const C = S.cloud, UI = S.cloudUI = {};
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');

  UI.left = function (t) {
    const s = Math.max(0, Math.round((t - Date.now()) / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
    return h ? h + ' h ' + m + ' min' : m ? m + ' min' : s + ' s';
  };
  UI.eta = s => !s || !isFinite(s) ? '' : s < 60 ? 'about ' + Math.max(1, Math.round(s)) + ' s left' : 'about ' + Math.round(s / 60) + ' min left';
  UI.badge = kind => kind === 'cloud'
    ? '<span class="mbadge cloud">' + icon('upload') + 'Temporary cloud storage</span>'
    : '<span class="mbadge">' + icon('transfer') + 'Direct · device to device</span>';
  UI.copy = async function (text, what) {
    try { await navigator.clipboard.writeText(text); S.toast(what + ' copied', 'ok'); }
    catch (e) { S.toast('Could not copy. Select it and copy it manually.', 'err'); }
  };
  UI.drawQR = async function (box, link, alt) {
    try {
      const qrcode = await S.lib('qrcode');
      const qr = qrcode(0, 'M'); qr.addData(link); qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true, alt: alt || 'QR code for the transfer link' });
    } catch (e) { box.innerHTML = '<p class="muted sm">QR code unavailable. Use the code or link instead.</p>'; }
  };
  const fmt = c => S.transfer.formatCode(c);
  const row = (f, i, extra) => '<li class="qt-file" data-i="' + i + '"><span class="tile-icon sm">' + icon(S.fileIconFor(S.ext(f.name))) + '</span><div class="qt-fi"><p class="qt-fn" title="' + esc(f.name) + '">' + esc(f.name) + '</p><p class="muted sm" data-sub>' + S.bytes(f.size) + '</p></div>' + (extra || '') + '</li>';
  const message = (title, text, actions, warn) => '<div class="card done-card"><div class="done-head"><span class="done-ic' + (warn === false ? '' : ' warn') + '">' + icon(warn === false ? 'check' : 'info') + '</span><div><h2>' + esc(title) + '</h2><p class="muted">' + esc(text) + '</p></div></div><div class="done-actions">' + actions + '</div></div>';

  /* ---------- upload ---------- */
  UI.send = function (main, files, hours, back) {
    const total = files.reduce((n, f) => n + f.size, 0);
    let gone = false;
    const up = C.createUpload(files, hours, {
      progress: p => {
        const pc = $('.qt-prog', main); if (!pc || gone) return;
        const pct = Math.floor(p.done / p.total * 100);
        $('.prog-label', pc).textContent = 'Uploading ' + files[p.i].name;
        $('.qt-prog-sub', pc).textContent = [S.bytes(p.done) + ' of ' + S.bytes(p.total), p.rate ? S.bytes(p.rate) + '/s' : '', UI.eta(p.eta)].filter(Boolean).join(' · ');
        $('.prog-pct', pc).textContent = pct + '%'; $('.bar span', pc).style.width = pct + '%';
        const sub = $('[data-i="' + p.i + '"] [data-sub]', pc);
        if (sub) sub.textContent = S.bytes(files[p.i].size) + ' · ' + Math.floor(p.fileDone / files[p.i].size * 100) + '%';
      },
      sent: i => { const li = $('[data-i="' + i + '"]', main); if (li) { li.classList.add('ok'); $('[data-sub]', li).textContent = S.bytes(files[i].size) + ' · uploaded'; } }
    });
    const guard = e => { if (up.running) { e.preventDefault(); e.returnValue = ''; } };
    addEventListener('beforeunload', guard);
    S.onLeave(() => { gone = true; removeEventListener('beforeunload', guard); up.cancel(); });

    function progressStage() {
      main.innerHTML = '<div class="card qt-prog">' + UI.badge('cloud') + '<div class="prog-top"><span class="spinner lg"></span><div><p class="prog-label">Preparing upload…</p><p class="muted sm qt-prog-sub">Keep this page open until the upload finishes.</p></div><span class="prog-pct">0%</span></div>' +
        '<div class="bar"><span></span></div><ul class="qt-files">' + files.map((f, i) => row(f, i, '<span class="qt-tick">' + icon('check') + '</span>').replace('class="qt-file"', 'class="qt-file' + (up.done.has(i) ? ' ok' : '') + '"')).join('') + '</ul>' +
        '<div class="qt-foot-row"><button class="btn btn-ghost" data-cancel>' + icon('x') + 'Cancel upload</button></div></div>';
      main.onclick = e => { if (e.target.closest('[data-cancel]')) stop(); };
    }
    function stop() {
      up.cancel();
      main.innerHTML = message('Upload cancelled', 'No link was created. Anything already uploaded is being deleted.', '<button class="btn btn-primary" data-back>Back to your files</button>');
      main.onclick = e => { if (e.target.closest('[data-back]')) back(files); };
    }
    async function run() {
      progressStage();
      try { const s = await up.run(); if (!gone) UI.share(main, s, true); }
      catch (e) {
        if (gone || up.cancelled) return;
        main.innerHTML = message('Upload interrupted', e.message + (up.done.size ? ' ' + plural(up.done.size, 'file') + ' of ' + files.length + ' already uploaded and won’t be sent again.' : ''),
          '<button class="btn btn-primary" data-retry>' + icon('refresh') + 'Try again</button><button class="btn btn-ghost" data-back>Back to your files</button>');
        main.onclick = ev => { if (ev.target.closest('[data-retry]')) run(); else if (ev.target.closest('[data-back]')) { up.cancel(); back(files); } };
      }
    }
    void total; run();
  };

  /* ---------- share screen ---------- */
  UI.share = function (main, s, fresh) {
    const link = C.link(s.id), text = 'Files for you on MFV Transfer: ' + link;
    main.innerHTML = '<div class="card qt-share"><div class="qt-qr" aria-label="QR code for the download link"><div class="spinner"></div></div>' +
      '<div class="qt-share-info">' + UI.badge('cloud') + '<h2 class="h-md">' + (fresh ? 'Your link is ready' : 'Share this link') + '</h2>' +
      '<p class="muted">' + plural(s.names.length, 'file') + ' · ' + S.bytes(s.total) + '. Scan the code, send the link, or type the code under Receive. You can close this page: the link keeps working.</p>' +
      '<label class="lbl" for="qt-code">Transfer code</label><div class="qt-copyrow"><output id="qt-code" class="qt-code">' + fmt(s.code) + '</output><button class="btn btn-ghost btn-sm" data-cc>' + icon('copy') + 'Copy code</button></div>' +
      '<label class="lbl" for="qt-link">Download link</label><div class="qt-copyrow"><input id="qt-link" class="input" readonly value="' + esc(link) + '"><button class="btn btn-primary btn-sm" data-cl>' + icon('copy') + 'Copy link</button></div>' +
      '<div class="row-gap qt-sharebtns">' + (navigator.share ? '<button class="btn btn-ghost btn-sm" data-share>' + icon('send') + 'Share…</button>' : '') +
      '<a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(text) + '">WhatsApp</a><a class="btn btn-ghost btn-sm" href="mailto:?subject=' + encodeURIComponent('Files for you') + '&body=' + encodeURIComponent(text) + '">' + icon('mail') + 'Email</a></div>' +
      '<p class="qt-status" role="status">' + icon('download') + '<span data-dls>Not downloaded yet</span></p>' +
      '<p class="muted sm">' + icon('clock') + ' Expires in <b data-exp>' + UI.left(s.expires) + '</b>, then the link stops working and the files are deleted. Anyone with the link or code can download until then.</p></div></div>' +
      '<div class="qt-foot-row row-gap"><button class="btn btn-ghost" data-revoke>' + icon('trash') + 'Delete files and link now</button><a class="btn btn-ghost" href="#/transfer/links">My links</a><button class="btn btn-ink" data-new>' + icon('send') + 'Send more files</button></div>';
    UI.drawQR($('.qt-qr', main), link);
    $('#qt-link', main).addEventListener('focus', e => e.target.select());
    const timer = setInterval(tick, 20000);
    S.onLeave(() => clearInterval(timer));
    async function tick() {
      const el = $('[data-dls]', main); if (!el) { clearInterval(timer); return; }
      if (s.expires <= Date.now()) { clearInterval(timer); ended('This link has expired', 'It no longer works, and the files are being deleted.'); return; }
      $('[data-exp]', main).textContent = UI.left(s.expires);
      if (document.hidden) return;
      try { const m = await C.status(s); const e2 = $('[data-dls]', main); if (e2) e2.textContent = m.downloads ? 'Downloaded ' + plural(m.downloads, 'time') : 'Not downloaded yet'; }
      catch (e) { if (e.status === 410) { clearInterval(timer); ended('This link is no longer active', 'It expired or was deleted.'); } }
    }
    function ended(t, d) { main.innerHTML = message(t, d, '<a class="btn btn-primary" href="#/transfer/links">My links</a>'); main.onclick = null; }
    if (!fresh) tick();
    main.onclick = async e => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.hasAttribute('data-cc')) UI.copy(fmt(s.code), 'Transfer code');
      else if (t.hasAttribute('data-cl')) UI.copy(link, 'Link');
      else if (t.hasAttribute('data-share')) navigator.share({ title: 'MFV Transfer', text: 'Files for you', url: link }).catch(() => { /* closed */ });
      else if (t.hasAttribute('data-new')) { if (location.hash === '#/transfer') dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = '#/transfer'; }
      else if (t.hasAttribute('data-revoke')) {
        t.disabled = true;
        try { await C.revoke(s); clearInterval(timer); ended('Files and link deleted', 'Nobody can open this link any more.'); }
        catch (err) { t.disabled = false; S.toast(err.message, 'err'); }
      }
    };
  };

  /* ---------- open a link ---------- */
  UI.open = async function (main, id) {
    let m, ctl = null, left = false;
    S.onLeave(() => { left = true; if (ctl) ctl.abort(); });
    main.innerHTML = '<div class="card qt-prog"><div class="prog-top"><span class="spinner lg"></span><div><p class="prog-label">Opening the link…</p></div></div></div>';
    try { if (!/^[A-Za-z0-9_-]{22}$/.test(id || '')) throw new Error('This link is incomplete. Ask the sender to copy it again.'); m = await C.get(id); }
    catch (e) {
      if (left) return;
      main.innerHTML = message(e.status === 410 ? 'This link has expired' : 'Could not open this link', e.message, (e.status === 410 ? '' : '<button class="btn btn-primary" data-retry>' + icon('refresh') + 'Try again</button>') + '<a class="btn btn-ghost" href="#/transfer/receive">Enter a code instead</a>');
      main.onclick = ev => { if (ev.target.closest('[data-retry]')) UI.open(main, id); };
      return;
    }
    if (left) return;
    const many = m.files.length > 1;
    main.innerHTML = '<div class="card"><div class="card-head"><div><h2 class="h-sm">' + plural(m.files.length, 'file') + ' · ' + S.bytes(m.total) + '</h2><p class="muted sm">Available for <b data-exp>' + UI.left(m.expires) + '</b></p></div>' + UI.badge('cloud') + '</div>' +
      '<ul class="qt-files">' + m.files.map((f, i) => row(f, i, '<button class="btn ' + (many ? 'btn-ghost' : 'btn-primary') + ' btn-sm" data-dl="' + f.fid + '">' + icon('download') + 'Download</button>')).join('') + '</ul>' +
      (many ? '<div class="qt-foot"><p class="muted sm">Only open files from people you trust.</p><button class="btn btn-primary btn-lg" data-all>' + icon('download') + 'Download all (ZIP)</button></div>' : '<div class="qt-foot"><p class="muted sm">Only open files from people you trust.</p></div>') + '</div>' +
      '<div class="card qt-prog" hidden><div class="prog-top"><span class="spinner lg"></span><div><p class="prog-label">Downloading…</p><p class="muted sm qt-prog-sub"></p></div><span class="prog-pct">0%</span></div><div class="bar"><span></span></div><div class="qt-foot-row"><button class="btn btn-ghost btn-sm" data-cancel>' + icon('x') + 'Cancel download</button></div></div><div class="issues" aria-live="polite"></div>';
    const showErr = msg => { $('.issues', main).innerHTML = msg ? '<div class="issue">' + icon('alert') + '<div><p>' + esc(msg) + '</p></div></div>' : ''; };
    const timer = setInterval(() => { const el = $('[data-exp]', main); if (el) el.textContent = m.expires > Date.now() ? UI.left(m.expires) : 'no longer available'; else clearInterval(timer); }, 15000);
    S.onLeave(() => clearInterval(timer));
    main.onclick = async e => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.hasAttribute('data-cancel')) { if (ctl) ctl.abort(); return; }
      showErr('');
      if (t.dataset.dl) {
        t.disabled = true;
        try { const r = await C.urls(id, t.dataset.dl); const a = document.createElement('a'); a.href = r.urls[0].url; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); S.toast('Download started', 'ok'); }
        catch (err) { showErr(err.message); }
        t.disabled = false;
      } else if (t.hasAttribute('data-all')) {
        const pc = $('.qt-prog', main); t.disabled = true; pc.hidden = false; ctl = new AbortController();
        try {
          const r = await C.urls(id); const JSZip = await S.lib('jszip'); const zip = new JSZip(), used = {};
          let done = 0; const t0 = performance.now();
          for (const f of r.urls) {
            $('.prog-label', pc).textContent = 'Downloading ' + f.name;
            const blob = await C.fetchBlob(f.url, n => {
              done += n; const secs = (performance.now() - t0) / 1000, rate = done / secs, pct = Math.min(100, Math.floor(done / m.total * 100));
              $('.prog-pct', pc).textContent = pct + '%'; $('.bar span', pc).style.width = pct + '%';
              $('.qt-prog-sub', pc).textContent = [S.bytes(done) + ' of ' + S.bytes(m.total), secs > .5 ? S.bytes(rate) + '/s' : '', secs > 2 ? UI.eta((m.total - done) / rate) : ''].filter(Boolean).join(' · ');
            }, ctl.signal);
            if (blob.size !== f.size) throw new Error('“' + f.name + '” arrived incomplete. Please try again.');
            let n = f.name, k = 1; const ext = S.ext(f.name); while (used[n]) n = S.base(f.name) + ' (' + (k++) + ')' + (ext ? '.' + ext : ''); used[n] = 1; zip.file(n, blob);
          }
          $('.prog-label', pc).textContent = 'Creating ZIP…';
          S.download(await zip.generateAsync({ type: 'blob', compression: 'STORE' }), 'mfv-transfer.zip');
          S.toast('Download complete', 'ok');
        } catch (err) { if (!left) { if (err.name === 'AbortError') S.toast('Download cancelled'); else showErr(err.message === 'Failed to fetch' ? 'The download was interrupted. Check your connection and try again, or download the files one by one.' : err.message); } }
        ctl = null; pc.hidden = true; t.disabled = false; $('.bar span', pc).style.width = '0';
      }
    };
  };

  /* ---------- my links ---------- */
  UI.links = async function (main) {
    const list = C.shares();
    const all = S.auth.user && !S.auth.needsCode ? '<p class="ac-main"><a class="link" href="#/account/transfers">See transfers from all your devices</a></p>' : '';
    if (!list.length) { main.innerHTML = '<div class="card qt-recv"><h2 class="h-md">No active links</h2><p class="muted">Cloud links you create in this browser appear here until they expire. You can copy them again or delete them early.</p>' + all + '<p><a class="btn btn-primary" href="#/transfer">' + icon('send') + 'Send files</a></p></div>'; return; }
    main.innerHTML = '<div class="card"><div class="card-head"><h2 class="h-sm">Active links</h2>' + UI.badge('cloud') + '</div><ul class="qt-links">' + list.map(s =>
      '<li data-id="' + s.id + '"><div class="ql-main"><p class="qt-fn">' + esc(s.names[0]) + (s.names.length > 1 ? ' + ' + (s.names.length - 1) + ' more' : '') + '</p><p class="muted sm">' + S.bytes(s.total) + ' · code ' + fmt(s.code) + ' · expires in ' + UI.left(s.expires) + ' · <span data-dls>checking…</span></p></div>' +
      '<div class="row-gap"><button class="btn btn-ghost btn-sm" data-cl>' + icon('copy') + 'Copy link</button><button class="btn btn-ghost btn-sm" data-qr>' + icon('qr') + 'Show QR</button><button class="btn btn-ghost btn-sm" data-rv>' + icon('trash') + 'Delete</button></div></li>').join('') + '</ul></div>' +
      '<p class="muted sm">This list is kept only in this browser.</p>' + all;
    main.onclick = async e => {
      const t = e.target.closest('button'), li = e.target.closest('[data-id]'); if (!t || !li) return;
      const s = list.find(x => x.id === li.dataset.id);
      if (t.hasAttribute('data-cl')) UI.copy(C.link(s.id), 'Link');
      else if (t.hasAttribute('data-qr')) UI.share(main, s, false);
      else if (t.hasAttribute('data-rv')) { t.disabled = true; try { await C.revoke(s); S.toast('Files and link deleted', 'ok'); UI.links(main); } catch (err) { t.disabled = false; S.toast(err.message, 'err'); } }
    };
    for (const s of list) {
      const el = $('[data-id="' + s.id + '"] [data-dls]', main); if (!el) return;
      try { const m = await C.status(s); el.textContent = m.downloads ? 'downloaded ' + plural(m.downloads, 'time') : 'not downloaded yet'; }
      catch (e) { el.textContent = e.status === 410 ? 'no longer active' : 'status unavailable'; if (e.status === 410) C.forget(s.id); }
    }
  };
})(window.MFV);
