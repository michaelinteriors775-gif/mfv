/* MFV core: namespace, library loader, helpers and icons.
   All processing runs in the browser. Libraries are only code: no file ever leaves the device. */
window.MFV = window.MFV || {};
(function (S) {
  'use strict';

  S.config = {
    appName: 'Miko File Converter',
    // Set this to a real address before going live. Leave empty to hide the email link.
    contactEmail: 'mfvfileconverter@gmail.com',
    maxFileMB: { image: 100, pdf: 300, doc: 60, any: 500 },
    /* Quick Transfer (WebRTC). Files go device-to-device; the signalling server only
       introduces the two devices and never sees file content. */
    transfer: {
      // Free public PeerJS server. To self-host, run PeerServer (github.com/peers/peerjs-server)
      // on Render/Fly.io/Railway and put its host here.
      peerServer: { host: '0.peerjs.com', port: 443, path: '/', secure: true, key: 'peerjs' },
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' }
      ],
      // Optional TURN relay for strict networks (e.g. some mobile carriers, corporate Wi-Fi):
      // { urls: 'turn:your-turn-host:3478', username: '...', credential: '...' }
      turnServers: [],
      sessionMinutes: 15,
      idPrefix: 'mfv-qt-',
      chunkSize: 64 * 1024,
      connectTimeoutMs: 30000,
      maxTotalMB: 2048
    }
  };

  /* ---------- Library loader (lazy, pinned versions; changing a version means updating its sri hash and the CSP in vercel.json) ---------- */
  const CDN = 'https://cdn.jsdelivr.net/npm/';
  const LIBS = {
    pdflib: { url: CDN + '@cantoo/pdf-lib@2.3.2/dist/pdf-lib.min.js', sri: 'efrYiIOZVx/z6FwzQ4YHz9HQQSNM6M8//Qt5tToZqfqqS0qazRX/CMz9IcN83p4y', global: 'PDFLib' },
    pdfjs: { url: CDN + 'pdfjs-dist@3.11.174/build/pdf.min.js', sri: '/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e', global: 'pdfjsLib',
      after: g => { g.GlobalWorkerOptions.workerSrc = CDN + 'pdfjs-dist@3.11.174/build/pdf.worker.min.js'; } },
    jszip: { url: CDN + 'jszip@3.10.1/dist/jszip.min.js', sri: '+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG', global: 'JSZip' },
    heic: { url: CDN + 'heic-to@1.6.7/dist/csp/heic-to.js', sri: 'DGA0VYTCHvs5S5J0YlnqNdEN9cADJ/BEO+Qf26TzGRbsZ/FrWWvEdDdAnLvySm2I', module: true },
    mammoth: { url: CDN + 'mammoth@1.8.0/mammoth.browser.min.js', sri: '/cXAMbzovUIKbBERjPmR3SnPTh8siWr5lsvFYj1Uq4XP0yaJUZJmsh0YXyGv5P0y', global: 'mammoth' },
    docxPreview: { url: CDN + 'docx-preview@0.3.3/dist/docx-preview.min.js', sri: 's/vTi3qXvt33gUqVDnRUSa35s/ktzUQGMKTIiGHXHx55PJ8MHQ3561te3qd7tT6P', global: 'docx', needs: ['jszip'] },
    html2canvas: { url: CDN + 'html2canvas@1.4.1/dist/html2canvas.min.js', sri: 'ZZ1pncU3bQe8y31yfZdMFdSpttDoPmOZg2wguVK9almUodir1PghgT0eY7Mrty8H', global: 'html2canvas' },
    pako: { url: CDN + 'pako@1.0.11/dist/pako.min.js', sri: '4NCF4sE5VX/W8Juvr+V9At6hCk146OuwgRSD6r857Tlar3RMK6IkyQ7W0xnNCZnG', global: 'pako' },
    upng: { url: CDN + 'upng-js@2.1.0/UPNG.js', sri: '5zRBkJ6IHy9ezWHX/cBuwC0SnrK23Cfx6G6kIjwR5no9khaSv2md2ZHMXphI3UCB', global: 'UPNG', needs: ['pako'] },
    tesseract: { url: CDN + 'tesseract.js@5.1.1/dist/tesseract.min.js', sri: 'GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F', global: 'Tesseract' },
    peerjs: { url: CDN + 'peerjs@1.5.4/dist/peerjs.min.js', sri: 'nlUQ8ZqCbvStErob+biJNzSgltf6urV3VGqhfIfzhmg9RXmpeRm76ELw0pYnKlTR', global: 'Peer' },
    supabase: { url: CDN + '@supabase/supabase-js@2.121.0/dist/umd/supabase.js', sri: '8iyj9fdzaHyaEbnrpV+/XO7DfQDpyCLUCXjvf8ZUSCdo2V6Tl2aFEkgp+PKsaN+p', global: 'supabase' },
    qrcode: { url: CDN + 'qrcode-generator@1.4.4/qrcode.js', sri: '8FWZA6BGMXhsfO+BLtrJK0We6gg5o1JyO8xQm6peWDEUs17ACA5ziE/NIAkl9z2k', global: 'qrcode' },
    jsqr: { url: CDN + 'jsqr@1.4.0/dist/jsQR.js', sri: 'b5Ya4Bq3qCyz39m2ISh+4DxjAIljdeFwK/BsXLuj9gugaNwAcj/ia15fxNZL9Nlx', global: 'jsQR' }
  };
  const loading = {};
  S.lib = function (name) {
    const def = LIBS[name];
    if (!def) return Promise.reject(new Error('Unknown library ' + name));
    if (loading[name]) return loading[name];
    loading[name] = (async () => {
      for (const dep of def.needs || []) await S.lib(dep);
      if (def.module || !window[def.global]) {
        await new Promise((resolve, reject) => {
          const s = document.createElement('script');
          if (def.module) s.type = 'module'; s.src = def.url; s.async = true; s.crossOrigin = 'anonymous'; s.integrity = 'sha384-' + def.sri; // refuse a file that is not exactly the one we tested
          s.onload = resolve;
          s.onerror = () => reject(new Error('Could not load a processing component. Check your internet connection and try again.'));
          document.head.appendChild(s);
        });
      }
      const g = def.module ? await import(def.url) : window[def.global]; // the import reuses the file checked above
      if (!g) throw new Error('A processing component failed to start.');
      if (def.after) def.after(g);
      return g;
    })();
    loading[name].catch(() => { delete loading[name]; });
    return loading[name];
  };

  /* ---------- Small helpers ---------- */
  S.$ = (sel, root) => (root || document).querySelector(sel);
  S.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  S.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  S.bytes = n => {
    if (!isFinite(n)) return '—';
    if (n < 1024) return n + ' B';
    const u = ['KB', 'MB', 'GB']; let i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
    return n.toFixed(n < 10 ? 2 : n < 100 ? 1 : 0) + ' ' + u[i];
  };
  S.ext = name => { const m = /\.([^.]+)$/.exec(name || ''); return m ? m[1].toLowerCase() : ''; };
  S.base = name => (name || 'file').replace(/\.[^.]+$/, '');
  S.sleep = ms => new Promise(r => setTimeout(r, ms));
  /* Yield to the browser so progress can repaint. Uses MessageChannel rather than
     requestAnimationFrame, which pauses in background tabs and would stall a conversion. */
  const chan = new MessageChannel(), waiting = [];
  chan.port1.onmessage = () => { const r = waiting.shift(); r && r(); };
  S.tick = () => new Promise(r => { waiting.push(r); chan.port2.postMessage(0); });
  S.uid = () => Math.random().toString(36).slice(2, 10);

  S.readBuffer = file => file.arrayBuffer ? file.arrayBuffer() : new Response(file).arrayBuffer();
  S.readText = file => file.text ? file.text() : new Response(file).text();

  S.download = function (blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  S.canvasToBlob = (canvas, type, quality) => new Promise((resolve, reject) => {
    canvas.toBlob(b => b ? resolve(b) : reject(new Error('Your browser could not encode this image format.')), type, quality);
  });

  S.supportsWebP = (() => {
    let v = null;
    return () => {
      if (v === null) { const c = document.createElement('canvas'); c.width = c.height = 1; v = c.toDataURL('image/webp').startsWith('data:image/webp'); }
      return v;
    };
  })();

  /* Parse "1-3, 5, 8-" into sorted unique zero-based indexes. Empty = all pages. */
  S.parsePages = function (text, total) {
    const t = String(text || '').trim().replace(/\s*[-–—]\s*/g, '-'); // "2 - 3" and "2–3" mean 2-3
    if (!t || /^all$/i.test(t)) return Array.from({ length: total }, (_, i) => i);
    const out = new Set();
    for (const part of t.split(/[,;\s]+/).filter(Boolean)) {
      const m = /^(\d*)\s*-\s*(\d*)$/.exec(part);
      let a, b;
      if (m) { a = m[1] ? +m[1] : 1; b = m[2] ? +m[2] : total; }
      else if (/^\d+$/.test(part)) { a = b = +part; }
      else throw new Error('“' + part + '” is not a valid page range. Use a format like 1-3, 5, 8.');
      if (a > b) [a, b] = [b, a];
      if (a < 1 || b > total) throw new Error('Page range ' + part + ' is outside this document (1–' + total + ').');
      for (let i = a; i <= b; i++) out.add(i - 1);
    }
    return Array.from(out).sort((x, y) => x - y);
  };
  /* Parse ranges keeping groups: "1-3, 4-6" -> [[0,1,2],[3,4,5]] */
  S.parseGroups = function (text, total) {
    return String(text || '').split(/[,;]+/).map(s => s.trim()).filter(Boolean).map(g => S.parsePages(g, total));
  };

  /* Friendly error text for failures thrown by the libraries */
  S.friendlyError = function (err, file) {
    const msg = (err && (err.message || String(err))) || 'Unknown error';
    const name = file ? '“' + file.name + '”' : 'This file';
    if (/password|encrypt/i.test(msg) && !/Either an owner/i.test(msg)) return name + ' is password-protected. Use the Unlock PDF tool first, or enter the correct password.';
    if (/Invalid PDF|No PDF header|Failed to parse|xref|Expected instance of PDFDict|trailer/i.test(msg)) return name + ' could not be read as a PDF. It may be damaged or not a real PDF file.';
    if (/decode|Source image|load image|EncodingError|could not be decoded/i.test(msg)) return name + ' could not be decoded. It may be damaged or in a variant your browser does not support.';
    if (/end of central directory|zip/i.test(msg)) return name + ' could not be opened. It may be damaged or not a valid file of this type.';
    if (/memory|allocation|Maximum call stack|too large/i.test(msg)) return name + ' is too large for your browser to process. Try a smaller file or a lower quality setting.';
    return msg;
  };

  /* ---------- Toasts ---------- */
  S.toast = function (text, kind) {
    let host = S.$('#toasts');
    if (!host) { host = document.createElement('div'); host.id = 'toasts'; host.setAttribute('aria-live', 'polite'); document.body.appendChild(host); }
    const t = document.createElement('div');
    t.className = 'toast ' + (kind || '');
    t.textContent = text;
    host.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, 3600);
  };

  /* ---------- Icons (stroke icons, 24px grid) ---------- */
  const P = {
    logo: '<path d="M6 3h8l4 4v6"/><path d="M14 3v4h4"/><path d="M6 3v18h6"/><path d="M15 17h6m-2.5-2.5L21 17l-2.5 2.5"/>',
    upload: '<path d="M12 16V4m0 0l-4.5 4.5M12 4l4.5 4.5"/><path d="M4 15v3a2 2 0 002 2h12a2 2 0 002-2v-3"/>',
    download: '<path d="M12 4v12m0 0l-4.5-4.5M12 16l4.5-4.5"/><path d="M4 15v3a2 2 0 002 2h12a2 2 0 002-2v-3"/>',
    file: '<path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z"/><path d="M14 3v5h5"/>',
    pdf: '<path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z"/><path d="M14 3v5h5"/><path d="M8.5 16.5v-4h1.2a1.2 1.2 0 010 2.4H8.5M12.5 16.5v-4h.8a2 2 0 010 4zM16.5 12.5h-1.5v4m0-2h1.2"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-9 9"/>',
    doc: '<path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6M9 9h2"/>',
    compress: '<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>',
    tool: '<path d="M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',
    merge: '<path d="M8 3v5a4 4 0 004 4h0a4 4 0 014 4v5M16 3v5a4 4 0 01-4 4"/><path d="M5 18l3 3 3-3"/>',
    split: '<path d="M12 3v6M12 9l-6 6v6M12 9l6 6v6"/><path d="M9 6l3-3 3 3"/>',
    rotate: '<path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 4v7h-7"/>',
    rotateL: '<path d="M4 11a8 8 0 112.3 5.7"/><path d="M4 4v7h7"/>',
    lock: '<rect x="4" y="10" width="16" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 018 0v3"/>',
    unlock: '<rect x="4" y="10" width="16" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 017.7-1.5"/>',
    hash: '<path d="M5 9h14M5 15h14M10 4L8 20M16 4l-2 16"/>',
    stamp: '<path d="M4 20h16M6 16h12v-3a2 2 0 00-2-2h-2.5l.5-4a2 2 0 10-4 0l.5 4H8a2 2 0 00-2 2z"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    extract: '<rect x="3" y="3" width="8" height="10" rx="1.5"/><rect x="13" y="11" width="8" height="10" rx="1.5"/><path d="M11 8h4a2 2 0 012 2v1"/>',
    reorder: '<path d="M8 4v16M8 4L5 7M8 4l3 3M16 20V4M16 20l-3-3M16 20l3-3"/>',
    text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
    table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16M15 4v16"/>',
    code: '<path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/>',
    scan: '<path d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2M7 12h10"/>',
    resize: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
    zip: '<path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z"/><path d="M14 3v5h5M10 5h1M10 8h1M10 11h1M10 14h1v3h-1z"/>',
    unzip: '<path d="M3 7l2-3h14l2 3M3 7v11a2 2 0 002 2h14a2 2 0 002-2V7M3 7h18"/><path d="M12 10v7m0 0l-3-3m3 3l3-3"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    arrow: '<path d="M5 12h14m-5-5l5 5-5 5"/>',
    back: '<path d="M19 12H5m5 5l-5-5 5-5"/>',
    up: '<path d="M12 19V5m-6 6l6-6 6 6"/>',
    down: '<path d="M12 5v14m6-6l-6 6-6-6"/>',
    grip: '<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M10.6 5.1A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4M6.5 6.6C3.6 8.5 2 12 2 12s3.6 7 10 7a10 10 0 0 0 5-1.3"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9L2.4 18a2 2 0 001.7 3h15.8a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    device: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    refresh: '<path d="M20 11a8 8 0 00-14.9-3M4 13a8 8 0 0014.9 3"/><path d="M4 4v4h4M20 20v-4h-4"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    gift: '<path d="M12 8v13M4 12h16v9H4zM3 8h18v4H3zM12 8c-1.5-3-5-4-5-1.5S10 8 12 8zm0 0c1.5-3 5-4 5-1.5S14 8 12 8z"/>',
    flip: '<path d="M12 3v18M8 7L3 17h5zM16 7l5 10h-5z"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    send: '<path d="M21 3L10 14"/><path d="M21 3l-7 18-4-7-7-4z"/>',
    receive: '<rect x="4" y="3" width="16" height="18" rx="2.5"/><path d="M12 7v7m0 0l-3-3m3 3l3-3M8 17h8"/>',
    transfer: '<rect x="2" y="5" width="9" height="13" rx="1.5"/><rect x="15" y="8" width="7" height="12" rx="1.5"/><path d="M11 9h3m0 0l-1.5-1.5M14 9l-1.5 1.5M15 15h-3m0 0l1.5-1.5M12 15l1.5 1.5"/>',
    qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 17h3v4h-3"/>',
    copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 00-2-2H5a2 2 0 00-2 2v9a2 2 0 002 2h3"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z"/><circle cx="12" cy="13" r="3.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'
  };
  S.icon = (name, cls) => '<svg class="ic ' + (cls || '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[name] || P.file) + '</svg>';

  /* Password boxes: an eye button that shows or hides what was typed. The value is never touched. */
  const pwFace = (b, shown) => { const t = (shown ? 'Hide ' : 'Show ') + b.dataset.pw; b.setAttribute('aria-label', t); b.title = t; b.innerHTML = S.icon(shown ? 'eyeOff' : 'eye'); };
  const pwSet = (b, shown) => {
    const i = b.parentNode.querySelector('input'); if ((i.type === 'text') === shown) return;
    const at = [i.selectionStart, i.selectionEnd]; i.type = shown ? 'text' : 'password'; pwFace(b, shown);
    if (document.activeElement === i) try { i.setSelectionRange(at[0], at[1]); } catch (e) { /* caret stays where the browser puts it */ }
  };
  S.pwBox = (input, label) => {
    const t = S.esc((label || 'password').replace(/\s*\(.*\)$/, '').toLowerCase());
    return '<div class="pw">' + input + '<button type="button" class="pw-toggle" data-pw="' + t + '" aria-label="Show ' + t + '" title="Show ' + t + '">' + S.icon('eye') + '</button></div>';
  };
  document.addEventListener('mousedown', e => { if (e.target.closest && e.target.closest('.pw-toggle')) e.preventDefault(); }); // keeps the cursor, and a phone's keyboard, in the box
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('.pw-toggle'); if (b) pwSet(b, b.parentNode.querySelector('input').type === 'password'); });
  // Hidden again when a form is sent, so the password isn't left on screen and browsers still offer to save it.
  document.addEventListener('submit', e => e.target.querySelectorAll('.pw-toggle').forEach(b => pwSet(b, false)), true);

  /* Cross-page hand-off of files picked on the homepage */
  S.handoff = { files: null };
})(window.MFV);
