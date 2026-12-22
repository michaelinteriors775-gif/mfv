/* MFV Transfer cloud engine: temporary cloud links.
   The server only signs short-lived URLs; the browser uploads to and downloads from storage directly.
   The server is Supabase (js/config.js). Without it, or without storage behind it, config().cloud is false and the UI says so. */
(function (S) {
  'use strict';
  const C = S.cloud = {};
  const KEY = 'mfv.shares';
  const OFF = { cloud: false, limits: { maxTransferBytes: 104857600, maxFiles: 20, expiryHours: [1, 24] } };
  const server = name => S.platform.supabaseUrl + '/functions/v1/' + name;

  let cfg = null;
  C.config = () => cfg || (cfg = !S.auth.on ? Promise.resolve(OFF) : fetch(server('transfers') + '?action=config', { headers: { apikey: S.platform.supabaseKey } })
    .then(r => { if (!r.ok) throw new Error('config ' + r.status); return r.json(); }).catch(() => { cfg = null; return OFF; })); // asks again next time

  /* as: 'user' sends the signed-in session, so the link belongs to the account. */
  async function api(method, query, body, token, as) {
    if (!S.auth.on) throw Object.assign(new Error('Cloud links are not available yet on this site.'), { status: 404 });
    let r;
    try {
      const jwt = as === 'user' ? await S.auth.token() : null;
      r = await fetch(server('transfers') + '?' + new URLSearchParams(query), { method, headers: Object.assign({ apikey: S.platform.supabaseKey }, body ? { 'content-type': 'application/json' } : {}, token ? { 'x-mfv-token': token } : {}, jwt ? { authorization: 'Bearer ' + jwt } : {}), body: body ? JSON.stringify(body) : undefined });
    } catch (e) { throw Object.assign(new Error('Could not reach MFV. Check your internet connection and try again.'), { status: 0 }); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'The server returned an error (' + r.status + ').'), { status: r.status });
    return j;
  }
  C.find = code => api('GET', { code });
  C.get = id => api('GET', { id });
  C.urls = (id, fid) => api('GET', { id, dl: fid || 'all' });
  C.status = s => api('GET', { id: s.id }, null, s.token);
  C.revoke = async s => { await api('DELETE', { id: s.id }, null, s.token, s.token ? '' : 'user'); C.forget(s.id); };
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
        if (!made) made = await api('POST', { action: 'create' }, { expiryHours: hours, files: files.map(f => ({ name: f.name, size: f.size, type: f.type })) }, null, 'user');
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
        if (u.cancelled) throw new Error('cancelled'); // cancelled while the last request was on its way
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

  /* Anonymous counters: totals and tool id only, without the session. */
  S.track = function (data) {
    if (S.auth.on) fetch(server('track'), { method: 'POST', headers: { 'content-type': 'application/json', apikey: S.platform.supabaseKey }, body: JSON.stringify(data), keepalive: true }).catch(() => {});
  };
})(window.MFV);
