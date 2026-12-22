/* MFV Quick Transfer engine: peer-to-peer file transfer over WebRTC data channels.
   Signalling: a PeerJS server only introduces the two browsers (exchanges connection offers).
   File bytes travel directly between devices, encrypted by WebRTC (DTLS). If a TURN relay is
   configured and needed, the encrypted stream passes through it; the relay cannot read it. */
(function (S) {
  'use strict';
  const T = S.transfer = {};
  const C = () => S.config.transfer;

  /* ---------- Codes and links ---------- */
  // Crockford base32: no I, L, O, U, so codes are easy to read aloud and type.
  const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  T.newCode = function () {
    const bytes = crypto.getRandomValues(new Uint8Array(10));
    let s = '';
    for (let i = 0; i < 10; i++) s += ALPHA[bytes[i] & 31]; // 10 chars = 50 bits of randomness
    return s;
  };
  T.formatCode = c => c ? c.slice(0, 5) + '-' + c.slice(5) : '';
  T.normalizeCode = function (raw) {
    let s = String(raw || '').trim();
    const m = /#\/receive\/([A-Za-z0-9-]+)/.exec(s) || /[?&#]code=([A-Za-z0-9-]+)/.exec(s);
    if (m) s = m[1];
    s = s.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
    return /^[0-9A-HJKMNP-TV-Z]{10}$/.test(s) ? s : null;
  };
  T.link = code => location.origin + location.pathname.replace(/index\.html$/, '') + '#/receive/' + code;

  T.supported = () => typeof RTCPeerConnection !== 'undefined' && !!window.crypto && !!crypto.getRandomValues;

  /* ---------- Error text ---------- */
  T.explain = function (e) {
    const type = (e && (e.type || e.code)) || '';
    const map = {
      'peer-unavailable': 'No active transfer was found for this code. Check the code, and make sure the sending device still has its transfer screen open. Codes expire after ' + C().sessionMinutes + ' minutes.',
      'network': 'Could not reach the connection service. Check your internet connection and try again.',
      'server-error': 'The connection service is not responding right now. Please try again in a moment.',
      'socket-error': 'The connection service is not responding right now. Please try again in a moment.',
      'socket-closed': 'The connection to the service was closed. Please try again.',
      'browser-incompatible': 'This browser does not support direct device-to-device transfers. Try the latest Chrome, Edge, Firefox or Safari.',
      'unavailable-id': 'Could not create a transfer code. Please try again.',
      'connect-timeout': 'The devices could not connect directly. This usually happens when one device is on a strict network (some mobile data, office or school Wi-Fi). Try putting both devices on the same Wi-Fi network and try again.',
      'webrtc': 'The direct connection failed. Try again, ideally with both devices on the same Wi-Fi network.',
      'negotiation-failed': 'The direct connection failed. Try again, ideally with both devices on the same Wi-Fi network.',
      'busy': 'This transfer is already being received on another device. Each code can be used by one device at a time.',
      'size-mismatch': 'A file arrived incomplete. Please try the transfer again.',
      'expired': 'This transfer session has expired.'
    };
    return map[type] || (e && e.message) || 'Something went wrong with the transfer.';
  };
  const err = (type, message) => Object.assign(new Error(message || type), { type });

  /* ---------- Signalling ---------- */
  async function openPeer(id) {
    const Peer = await S.lib('peerjs');
    const cfg = C();
    const opts = Object.assign({}, cfg.peerServer, { debug: 0, config: { iceServers: cfg.iceServers.concat(cfg.turnServers || []) } });
    return new Promise((resolve, reject) => {
      const peer = id ? new Peer(id, opts) : new Peer(opts);
      const timer = setTimeout(() => { peer.destroy(); reject(err('network')); }, 15000);
      peer.once('open', () => { clearTimeout(timer); resolve(peer); });
      peer.once('error', e => { clearTimeout(timer); peer.destroy(); reject(e); });
    });
  }

  /* Wait until the data channel has room, so large files don't flood memory. */
  function drain(conn) {
    const dc = conn.dataChannel;
    if (!dc || dc.bufferedAmount < 1024 * 1024) return Promise.resolve();
    return new Promise((resolve, reject) => {
      dc.bufferedAmountLowThreshold = 256 * 1024;
      const done = () => { clearInterval(poll); dc.removeEventListener('bufferedamountlow', done); resolve(); };
      const poll = setInterval(() => {
        if (dc.readyState !== 'open') { clearInterval(poll); dc.removeEventListener('bufferedamountlow', done); reject(err('webrtc', 'Connection closed')); }
        else if (dc.bufferedAmount < 256 * 1024) done();
      }, 100);
      dc.addEventListener('bufferedamountlow', done);
    });
  }

  /* ================= SENDER ================= */
  /* files: File/Blob[] (with name). h: { state(name, data), progress(info), sent(info) } */
  T.createSender = function (files, h) {
    const cfg = C();
    const list = files.map((f, i) => ({ id: 'f' + i, name: f.name || 'file-' + (i + 1), size: f.size, type: f.type || 'application/octet-stream', file: f }));
    const total = list.reduce((n, f) => n + f.size, 0);
    const s = { code: null, peer: null, conn: null, expiresAt: 0, timer: null, status: 'starting', sending: false, ended: false, delivered: new Set() };

    s.start = async function () {
      if (!T.supported()) throw err('browser-incompatible');
      if (total > cfg.maxTotalMB * 1048576) throw new Error('These files total ' + S.bytes(total) + '. Direct transfers support up to ' + cfg.maxTotalMB / 1024 + ' GB at a time, because files are held in the receiving browser’s memory.');
      let lastErr;
      for (let attempt = 0; attempt < 3; attempt++) {
        const code = T.newCode();
        try { s.peer = await openPeer(cfg.idPrefix + code); s.code = code; break; }
        catch (e) { lastErr = e; if (e.type !== 'unavailable-id') throw e; }
      }
      if (!s.peer) throw lastErr || err('unavailable-id');
      s.expiresAt = Date.now() + cfg.sessionMinutes * 60000;
      s.peer.on('connection', onConnection);
      s.peer.on('disconnected', () => { if (!s.ended) { try { s.peer.reconnect(); } catch (e) { /* ignore */ } } });
      s.peer.on('error', e => { if (!s.ended && e.type !== 'peer-unavailable' && !s.conn) h.state('error', T.explain(e)); });
      s.timer = setInterval(() => {
        if (s.ended) return;
        const left = s.expiresAt - Date.now();
        if (!s.sending && left <= 0) { s.end(); h.state('expired'); }
        else h.tick && h.tick(Math.max(0, left));
      }, 1000);
      setStatus('waiting', { code: s.code, link: T.link(s.code) });
      return s;
    };
    function setStatus(st, data) { s.status = st; h.state(st, data); }

    function onConnection(conn) {
      if (s.ended) { conn.close(); return; }
      if (s.conn && s.conn.open) { // one receiver at a time
        conn.on('open', () => { try { conn.send(JSON.stringify({ t: 'busy' })); } catch (e) { /* ignore */ } setTimeout(() => conn.close(), 400); });
        return;
      }
      s.conn = conn;
      conn.on('open', () => {
        if (conn !== s.conn) return;
        setStatus('connected');
        conn.send(JSON.stringify({ t: 'manifest', v: 1, total, files: list.map(({ id, name, size, type }) => ({ id, name, size, type })) }));
      });
      conn.on('data', data => {
        if (typeof data !== 'string') return;
        let m; try { m = JSON.parse(data); } catch (e) { return; }
        if (m.t === 'accept') { conn._accepted = true; sendAll(conn, new Set(m.have || [])); }
        else if (m.t === 'decline') { conn._declined = true; setStatus('declined'); }
        else if (m.t === 'received') { s.end(); setStatus('done', { count: list.length, total }); }
        else if (m.t === 'cancel') { s.sending = false; s.end(); setStatus('cancelled', { by: 'receiver' }); }
      });
      conn.on('close', () => {
        if (conn !== s.conn) return;
        s.conn = null; s.sending = false;
        if (s.ended || conn._declined) return;
        if (conn._accepted) { s.expiresAt = Math.max(s.expiresAt, Date.now() + 5 * 60000); setStatus('interrupted', { code: s.code, link: T.link(s.code) }); }
        else setStatus('rewaiting'); // receiver left before accepting: keep waiting
      });
      conn.on('error', () => { /* close handler reports */ });
    }

    async function sendAll(conn, have) {
      if (s.sending) return;
      s.sending = true;
      const todo = list.filter(f => !have.has(f.id));
      let base = list.filter(f => have.has(f.id)).reduce((n, f) => n + f.size, 0);
      const t0 = performance.now(); let sentNow = 0;
      setStatus('sending');
      try {
        for (const f of todo) {
          conn.send(JSON.stringify({ t: 'file', id: f.id }));
          let off = 0;
          while (off < f.size) {
            if (!s.sending || conn !== s.conn) return;
            const chunk = await f.file.slice(off, off + cfg.chunkSize).arrayBuffer();
            await drain(conn);
            conn.send(chunk);
            off += chunk.byteLength; sentNow += chunk.byteLength;
            const secs = (performance.now() - t0) / 1000;
            h.progress({ file: f, fileDone: off, done: base + off, total, rate: secs > 0.3 ? sentNow / secs : 0 });
          }
          await drain(conn);
          conn.send(JSON.stringify({ t: 'end', id: f.id }));
          base += f.size;
          s.delivered.add(f.id);
          h.sent && h.sent(f);
        }
        conn.send(JSON.stringify({ t: 'done' }));
        setStatus('finishing');
      } catch (e) {
        s.sending = false; // close handler shows "interrupted"
      }
    }

    s.cancel = function () {
      if (s.ended) return;
      try { if (s.conn && s.conn.open) s.conn.send(JSON.stringify({ t: 'cancel' })); } catch (e) { /* ignore */ }
      s.sending = false;
      setTimeout(() => s.end(), 150);
      s.ended = true;
    };
    s.end = function () {
      s.ended = true; s.sending = false;
      clearInterval(s.timer);
      const c = s.conn, p = s.peer;
      s.conn = null; s.peer = null;
      setTimeout(() => { try { c && c.close(); } catch (e) { /* ignore */ } try { p && p.destroy(); } catch (e) { /* ignore */ } }, 300);
    };
    s.files = list; s.total = total;
    return s;
  };

  /* ================= RECEIVER ================= */
  /* h: { state(name, data), progress(info), file(result) } */
  T.createReceiver = function (code, h) {
    const cfg = C();
    const r = { code, peer: null, conn: null, manifest: null, received: [], cur: null, ended: false, accepted: false };

    r.connect = async function () {
      if (!T.supported()) throw err('browser-incompatible');
      h.state('connecting');
      if (!r.peer || r.peer.destroyed) r.peer = await openPeer();
      return new Promise((resolve, reject) => {
        let settled = false;
        const fail = e => { if (settled) return; settled = true; clearTimeout(timer); reject(e); };
        const timer = setTimeout(() => fail(err('connect-timeout')), cfg.connectTimeoutMs);
        const onPeerErr = e => fail(e);
        r.peer.once('error', onPeerErr);
        const conn = r.peer.connect(cfg.idPrefix + code, { serialization: 'raw', reliable: true });
        r.conn = conn;
        conn.on('open', () => { settled = true; clearTimeout(timer); r.peer.off('error', onPeerErr); resolve(); });
        conn.on('data', onData);
        conn.on('close', () => {
          if (conn !== r.conn || r.ended) return;
          r.conn = null;
          if (r.accepted) { dropPartial(); h.state('interrupted', { got: r.received.length, of: r.manifest ? r.manifest.files.length : 0 }); }
          else if (settled) h.state('error', 'The sending device closed the transfer.');
        });
        conn.on('error', () => { /* close handler reports */ });
      });
    };

    let t0 = 0, gotNow = 0;
    function onData(data) {
      if (typeof data === 'string') {
        let m; try { m = JSON.parse(data); } catch (e) { return; }
        if (m.t === 'manifest') {
          r.manifest = m;
          if (r.accepted) r.accept(); // reconnecting: resume automatically
          else h.state('offer', m);
        } else if (m.t === 'file') {
          const meta = r.manifest.files.find(f => f.id === m.id);
          r.cur = { meta, parts: [], got: 0 };
        } else if (m.t === 'end') {
          const c = r.cur; r.cur = null;
          if (!c || c.got !== c.meta.size) { h.state('error', T.explain(err('size-mismatch'))); r.close(); return; }
          const blob = new Blob(c.parts, { type: c.meta.type || 'application/octet-stream' });
          c.parts = null;
          const res = { id: c.meta.id, name: c.meta.name, blob };
          r.received.push(res); h.file && h.file(res);
        } else if (m.t === 'done') {
          try { r.conn.send(JSON.stringify({ t: 'received' })); } catch (e) { /* ignore */ }
          r.ended = true;
          h.state('done', { files: r.received });
          setTimeout(() => r.shutdown(), 1200);
        } else if (m.t === 'cancel') {
          r.ended = true; dropPartial(); h.state('cancelled', { by: 'sender' }); r.shutdown();
        } else if (m.t === 'busy') {
          r.ended = true; h.state('error', T.explain(err('busy'))); r.shutdown();
        }
        return;
      }
      // binary chunk
      const c = r.cur; if (!c) return;
      const n = data.byteLength != null ? data.byteLength : data.size;
      c.parts.push(data); c.got += n; gotNow += n;
      const doneBefore = r.received.reduce((a, f) => a + f.blob.size, 0);
      const secs = (performance.now() - t0) / 1000;
      h.progress({ file: c.meta, fileDone: c.got, done: doneBefore + c.got, total: r.manifest.total, rate: secs > 0.3 ? gotNow / secs : 0 });
    }
    function dropPartial() { if (r.cur) { r.cur.parts = null; r.cur = null; } }

    r.accept = function () {
      r.accepted = true; t0 = performance.now(); gotNow = 0;
      h.state('receiving');
      r.conn.send(JSON.stringify({ t: 'accept', have: r.received.map(f => f.id) }));
    };
    r.decline = function () { try { r.conn.send(JSON.stringify({ t: 'decline' })); } catch (e) { /* ignore */ } r.ended = true; r.shutdown(); };
    r.cancel = function () {
      try { if (r.conn && r.conn.open) r.conn.send(JSON.stringify({ t: 'cancel' })); } catch (e) { /* ignore */ }
      r.ended = true; dropPartial(); setTimeout(() => r.shutdown(), 150);
    };
    r.shutdown = function () {
      const c = r.conn, p = r.peer; r.conn = null; r.peer = null;
      try { c && c.close(); } catch (e) { /* ignore */ }
      try { p && p.destroy(); } catch (e) { /* ignore */ }
    };
    r.close = function () { r.ended = true; dropPartial(); r.shutdown(); };
    /* Free received files from memory */
    r.release = function () { r.close(); r.received = []; };
    return r;
  };
})(window.MFV);
