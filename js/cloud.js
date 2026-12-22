/* MFV Transfer cloud engine: temporary cloud links.
   The server only signs short-lived URLs; the browser uploads to and downloads from storage directly.
   If the server has no storage configured, config().cloud is false and the UI says so. */
(function (S) {
  'use strict';
  const C = S.cloud = {};
  const API = '/api/transfers', KEY = 'mfv.shares';
  const OFF = { cloud: false, stats: false, limits: { maxTransferBytes: 104857600, maxFiles: 20, expiryHours: [1, 24], maxDownloads: 50 } };

  let cfg = null;
  C.config = () => cfg || (cfg = fetch('/api/config').then(r => r.ok ? r.json() : OFF).then(c => c && c.limits ? c : OFF).catch(() => { cfg = null; return OFF; }));

  async function api(method, query, body, token) {
    let r;
    try {
      r = await fetch(API + '?' + new URLSearchParams(query), { method, headers: Object.assign({}, body ? { 'content-type': 'application/json' } : {}, token ? { 'x-mfv-token': token } : {}), body: body ? JSON.stringify(body) : undefined });
    } catch (e) { throw Object.assign(new Error('Could not reach MFV. Check your internet connection and try again.'), { status: 0 }); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'The server returned an error (' + r.status + ').'), { status: r.status });
    return j;
  }
  C.find = code => api('GET', { code });
  C.get = id => api('GET', { id });
  C.urls = (id, fid) => api('GET', { id, dl: fid || 'all' });
  C.status = s => api('GET', { id: s.id }, null, s.token);
  C.revoke = async (s, reason) => { await api('DELETE', reason ? { id: s.id, reason } : { id: s.id }, null, s.token); C.forget(s.id); };
  C.link = id => location.origin + location.pathname.replace(/index\.html$/, '') + '#/get/' + id;
  C.parseLink = s => { const m = /#\/get\/([A-Za-z0-9_-]{22})(?![A-Za-z0-9_-])/.exec(String(s || '')); return m ? m[1] : null; };

  /* Links created in this browser. The owner token stays here, so only this browser can remove them. */
  C.shares = function () {
    let l = []; try { l = JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { /* storage blocked */ }
    return Array.isArray(l) ? l.filter(s => s && s.expires > Date.now()) : [];
  };
  const store = l => { try { localStorage.setItem(KEY, JSON.stringify(l.slice(0, 50))); } catch (e) { /* storage blocked */ } };
  C.remember = s => store([s].concat(C.shares().filter(x => x.id !== s.id)));
  C.forget = id => store(C.shares().filter(x => x.id !== id));

  function put(url, file, onProgress, holder) {
    return new Promise((resolve, reject) => {
      const x = holder.xhr = new XMLHttpRequest();
      let last = Date.now();
      const stall = setInterval(() => { if (Date.now() - last > 45000) x.abort(); }, 5000);
      const end = fn => v => { clearInterval(stall); holder.xhr = null; fn(v); };
      const ok = end(resolve), no = end(reject);
      x.open('PUT', url);
      x.upload.onprogress = e => { last = Date.now(); onProgress(e.loaded); };
      x.onload = () => x.status >= 200 && x.status < 300 ? ok() : no(new Error('Storage refused “' + file.name + '” (error ' + x.status + ').'));
      x.onerror = () => no(new Error('The connection dropped while uploading “' + file.name + '”.'));
      x.onabort = () => no(new Error('The upload of “' + file.name + '” stopped responding.'));
      x.send(file);
    });
  }

  /* h: { progress({i, fileDone, done, total, rate, eta}), sent(i) } */
  C.createUpload = function (files, hours, h) {
    const total = files.reduce((n, f) => n + f.size, 0);
    const u = { share: null, cancelled: false, running: false, xhr: null, done: new Set() };
    let made = null;
    u.run = async function () { // call again after a failure to continue with the files that are left
      u.running = true;
      try {
        if (!made) made = await api('POST', { action: 'create' }, { expiryHours: hours, files: files.map(f => ({ name: f.name, size: f.size, type: f.type })) });
        if (u.cancelled) throw new Error('cancelled');
        const t0 = performance.now(), start = files.reduce((n, f, i) => n + (u.done.has(i) ? f.size : 0), 0);
        let base = start;
        for (let i = 0; i < files.length; i++) {
          if (u.done.has(i)) continue;
          await put(made.uploads[i].url, files[i], n => {
            const secs = (performance.now() - t0) / 1000, done = base + Math.min(n, files[i].size), rate = secs > .5 ? (done - start) / secs : 0;
            h.progress({ i, fileDone: Math.min(n, files[i].size), done, total, rate, eta: secs > 2 && rate ? (total - done) / rate : 0 });
          }, u);
          if (u.cancelled) throw new Error('cancelled');
          base += files[i].size; u.done.add(i); h.sent(i);
        }
        await api('POST', { action: 'complete' }, { id: made.id, token: made.token });
        u.share = { id: made.id, token: made.token, code: made.code, expires: made.expires, total, names: files.map(f => f.name), created: Date.now() };
        C.remember(u.share);
        return u.share;
      } finally { u.running = false; }
    };
    u.cancel = function () {
      if (u.share || u.cancelled) return;
      u.cancelled = true;
      if (u.xhr) u.xhr.abort();
      if (made) api('DELETE', { id: made.id, reason: 'cancel' }, null, made.token).catch(() => { /* the server removes unfinished uploads after an hour */ });
    };
    return u;
  };

  /* Download a file from storage with progress (used for "Download all"). */
  C.fetchBlob = async function (url, onChunk, signal) {
    const r = await fetch(url, { signal });
    if (!r.ok) throw new Error('Storage returned an error (' + r.status + ').');
    if (!r.body) { const b = await r.blob(); onChunk(b.size); return b; }
    const rd = r.body.getReader(), parts = [];
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); onChunk(value.length); }
    return new Blob(parts);
  };

  /* Anonymous counters for the owner's dashboard: totals and tool id only. */
  S.track = function (data) {
    C.config().then(c => { if (c.stats) fetch('/api/stats', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data), keepalive: true }).catch(() => {}); });
  };
})(window.MFV);
