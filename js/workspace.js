/* Home conversion workspace: drop files, pick a destination, convert in place.
   It runs the same tool engines as the full tool pages (tool.run with the tool's
   default settings), so results are identical. Anything that needs page selection,
   passwords or other input is handed to the full tool page instead. */
(function (S) {
  'use strict';
  const { $, $$, esc, icon } = S;

  const norm = e => ({ jpeg: 'jpg', heif: 'heic', htm: 'html', tsv: 'csv', text: 'txt', log: 'txt', md: 'txt' }[e] || e);
  const FORMATS = ['JPG', 'PNG', 'WEBP', 'PDF', 'DOCX', 'TXT'];
  const DEMO = [['HEIC', 'JPG'], ['PDF', 'DOCX'], ['PNG', 'WEBP'], ['DOCX', 'PDF'], ['JPG', 'PDF'], ['PDF', 'PNG']];
  const GENERIC = ['image-converter', 'images-to-pdf', 'image-compressor', 'resize-image', 'rotate-image'];
  const DESC = {
    'pdf-to-jpg': 'One image per page', 'pdf-to-png': 'One image per page', 'pdf-to-webp': 'One image per page',
    'pdf-to-docx': 'Editable Word file', 'docx-to-pdf': 'Exact print layout', 'txt-to-pdf': 'Typeset document',
    'rtf-to-pdf': 'Formatted document', 'html-to-pdf': 'Rendered page', 'csv-to-pdf': 'Table document',
    'jpg-to-pdf': 'A4 document', 'png-to-pdf': 'A4 document', 'webp-to-pdf': 'A4 document', 'images-to-pdf': 'One document'
  };
  const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="square"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const ARROW = '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 24h34M30 13l11 11-11 11"/></svg>';

  /* Destinations the workspace can produce directly for this set of files. */
  function destinations(files) {
    const exts = files.map(f => S.ext(f.name));
    const n = files.length;
    const fits = t => !t.accept.includes('*') && exts.every(e => t.accept.includes(e)) && (t.multiple || n === 1);
    const direct = S.tools.filter(t => fits(t) && !t.pages && (t.min || 1) <= n)
      .sort((a, b) => GENERIC.includes(a.id) - GENERIC.includes(b.id));
    const src = new Set(exts.map(e => norm(e).toUpperCase()));
    const out = [], seen = new Set();
    const add = (key, desc, tool, opts) => { if (seen.has(key)) return; seen.add(key); out.push({ key, desc, tool, opts: opts || {} }); };
    for (const t of direct) {
      if (t.id === 'image-converter') { ['JPG', 'PNG', 'WEBP'].forEach(k => { if (!(src.size === 1 && src.has(k))) add(k, 'Image', t, { format: k.toLowerCase() }); }); continue; }
      if (t.cat === 'compress') { add('Compress', 'Smaller ' + [...src].join('/'), t); continue; }
      if (t.id === 'merge-pdf') { add('Merge', 'Into one PDF', t); continue; }
      if (t.id === 'extract-zip') { add('Unzip', 'Extract files', t); continue; }
      if (t.id === 'image-to-text') { add('TXT', 'Read text (OCR)', t); continue; }
      if (t.id === 'docx-to-text') { add('TXT', 'Plain text', t); continue; }
      const to = String(t.to).toUpperCase();
      if (FORMATS.includes(to) && !(src.size === 1 && src.has(to))) add(to, DESC[t.id] || (to === 'PDF' ? 'Document' : 'Image'), t);
    }
    const zip = S.toolById('create-zip'); if (!out.length && !zip.off) add('ZIP', 'Bundle into archive', zip);
    const used = new Set(out.map(d => d.tool.id));
    const more = S.tools.filter(t => fits(t) && !used.has(t.id) && !GENERIC.includes(t.id)).slice(0, 8);
    return { list: out, more };
  }

  S.workspace = function (host) {
    host.innerHTML =
      '<div class="ws-bar"><span class="dot"></span><span>MFV / Converter</span><span class="r"><span>Local engine · files stay in this tab</span></span></div>' +
      '<div class="ws-grid">' +
      '<div class="ws-col ws-src"><p class="ws-label"><span><b>01</b> Source</span><span class="ws-count"></span></p>' +
      '<div class="dropzone hero-dz" tabindex="0" role="button" aria-label="Choose files to convert, or drop them here"><div class="dz-inner">' +
      '<div class="ws-demo" aria-hidden="true"><span class="plate"><small>IN</small><span data-from>HEIC</span></span><span class="mid"></span><span class="plate out"><small>OUT</small><span data-to>JPG</span></span></div>' +
      '<p class="dz-title">Drop files to convert</p><p class="dz-sub">or <u data-browse>browse your device</u>. Pasting works too.</p></div></div>' +
      '<ul class="ws-files" hidden></ul><div class="row-gap ws-file-actions" hidden><button class="ws-add" data-add>+ Add files</button><button class="ws-add" data-clear>Clear</button></div></div>' +
      '<div class="ws-arrow" aria-hidden="true">' + ARROW + '</div>' +
      '<div class="ws-col ws-dst"><p class="ws-label"><span><b>02</b> Convert to</span><span class="ws-pick"></span></p>' +
      '<div class="ws-targets" role="group" aria-label="Output format"></div><div class="ws-more"></div></div>' +
      '</div>' +
      '<div class="ws-foot"><p class="ws-status" role="status" aria-live="polite">Waiting for a file. Drop, browse or paste.</p>' +
      '<button class="btn btn-primary btn-lg" data-convert disabled>Convert<span class="arr">' + icon('arrow') + '</span></button><div class="ws-prog"><span></span></div></div>' +
      '<div class="ws-result" hidden></div>';
    host.dataset.state = 'idle';

    const st = { files: [], dest: null, sel: null, results: [], busy: false };
    const dzEl = $('.hero-dz', host), listEl = $('.ws-files', host), targetsEl = $('.ws-targets', host), moreEl = $('.ws-more', host);
    const statusEl = $('.ws-status', host), convertBtn = $('[data-convert]', host), resultEl = $('.ws-result', host);
    const dz = S.dropzone(dzEl, { multiple: true, onFiles: add });

    /* ---- idle demo: cycles example conversions until a file arrives ---- */
    let demoI = 0, demoTimer = null;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    function idleKeys() {
      targetsEl.innerHTML = FORMATS.map(k => '<button class="tkey" disabled data-k="' + k + '"><span class="k">' + k + '</span><span class="d">' + (k === 'DOCX' ? 'Word' : k === 'TXT' ? 'Text' : k === 'PDF' ? 'Document' : 'Image') + '</span></button>').join('');
      moreEl.innerHTML = '<span>Also compress, merge, split, protect: <a href="#/tools">all ' + S.tools.length + ' tools</a></span>';
    }
    function demoStep() {
      const [a, b] = DEMO[demoI++ % DEMO.length];
      const f = $('[data-from]', host), t = $('[data-to]', host);
      if (!f) return;
      f.outerHTML = '<span data-from>' + a + '</span>'; t.outerHTML = '<span data-to>' + b + '</span>';
      $$('.tkey', targetsEl).forEach(k => k.classList.toggle('hint', k.dataset.k === b));
    }
    function startDemo() { stopDemo(); demoStep(); if (!reduce) demoTimer = setInterval(demoStep, 2200); }
    function stopDemo() { clearInterval(demoTimer); demoTimer = null; }
    S.onLeave(stopDemo);

    /* ---- files ---- */
    function add(list) {
      if (st.busy) return;
      const skipped = list.filter(f => !f.size);
      const ok = list.filter(f => f.size && !st.files.some(x => x.name === f.name && x.size === f.size && x.lastModified === f.lastModified));
      if (st.results.length) clearResults();
      st.files = st.files.concat(ok);
      if (!st.files.length) { setStatus(skipped.length ? '“' + skipped[0].name + '” is empty (0 bytes), so there is nothing to convert.' : 'Waiting for a file.', !!skipped.length); return; }
      stopDemo();
      refresh();
      if (skipped.length) setStatus(skipped.length + ' empty file(s) skipped.', true);
    }
    function refresh() {
      const n = st.files.length;
      host.dataset.state = n ? 'ready' : 'idle';
      dzEl.hidden = !!n; listEl.hidden = !n; $('.ws-file-actions', host).hidden = !n;
      $('.ws-count', host).textContent = n ? n + (n === 1 ? ' file · ' : ' files · ') + S.bytes(st.files.reduce((a, f) => a + f.size, 0)) : '';
      if (!n) { idleKeys(); startDemo(); st.dest = null; st.sel = null; convertBtn.disabled = true; $('.ws-pick', host).textContent = ''; setStatus('Waiting for a file. Drop, browse or paste.'); return; }
      listEl.innerHTML = st.files.map((f, i) => '<li class="ws-file"><span class="x">' + esc((norm(S.ext(f.name)) || 'file').toUpperCase().slice(0, 4)) + '</span>' +
        '<div><p class="n" title="' + esc(f.name) + '">' + esc(f.name) + '</p><p class="m">' + S.bytes(f.size) + (f.type ? ' · ' + esc(f.type) : '') + '</p></div>' +
        '<button class="icon-btn sm" data-rm="' + i + '" aria-label="Remove ' + esc(f.name) + '">' + icon('x') + '</button></li>').join('');
      st.dest = destinations(st.files);
      const prev = st.sel && st.dest.list.find(d => d.key === st.sel.key);
      st.sel = prev || st.dest.list[0];
      targetsEl.innerHTML = st.dest.list.map((d, i) => '<button class="tkey" data-i="' + i + '" aria-pressed="' + (d === st.sel) + '"><span class="k">' + esc(d.key) + '</span><span class="d">' + esc(d.desc) + '</span></button>').join('');
      moreEl.innerHTML = st.dest.more.length ? '<span>Also:</span>' + st.dest.more.map(t => '<a href="#/tool/' + t.id + '" data-tool="' + t.id + '">' + esc(t.name) + '</a>').join('') : '';
      if (!st.sel) { $('.ws-pick', host).textContent = ''; convertBtn.disabled = true; setStatus('No tool is available for this file at the moment.', true); return; }
      convertBtn.disabled = false;
      describe();
    }
    function describe() {
      const d = st.sel; if (!d) return;
      const n = st.files.length;
      $('.ws-pick', host).textContent = d.key;
      setStatus('Ready: ' + n + (n === 1 ? ' file' : ' files') + ' → ' + d.key + ' with ' + d.tool.name + '’s recommended settings.');
      convertBtn.innerHTML = (d.tool.cat === 'compress' ? 'Compress' : d.key === 'Merge' ? 'Merge' : d.key === 'Unzip' ? 'Extract' : d.key === 'ZIP' ? 'Create ZIP' : 'Convert to ' + d.key) + '<span class="arr">' + icon('arrow') + '</span>';
    }
    function setStatus(text, isErr) { statusEl.textContent = text; statusEl.classList.toggle('err', !!isErr); }

    /* ---- convert ---- */
    async function convert() {
      const d = st.sel; if (!d || st.busy || !st.files.length) return;
      const maxMB = S.config.maxFileMB[d.tool.kind] || S.config.maxFileMB.any;
      const big = st.files.find(f => f.size > maxMB * 1048576);
      if (big) { setStatus('“' + big.name + '” is ' + S.bytes(big.size) + '. ' + d.tool.name + ' accepts up to ' + maxMB + ' MB per file.', true); return; }
      st.busy = true; host.dataset.state = 'working';
      $$('button', host).forEach(b => { if (!b.closest('.ws-result')) b.disabled = true; });
      const bar = $('.ws-prog span', host); bar.style.width = '0%';
      const fails = [];
      const ctx = {
        progress: (f, label) => { const p = Math.round(Math.max(0, Math.min(1, f || 0)) * 100); bar.style.width = p + '%'; setStatus((label || 'Working') + ' · ' + p + '%'); },
        fail: (file, e) => fails.push(S.friendlyError(e, file))
      };
      setStatus('Loading the ' + d.tool.name + ' engine…');
      const t0 = performance.now();
      let results = [], fatal = null;
      try { results = (await d.tool.run(st.files.slice(), Object.assign(S.toolDefaults(d.tool), d.opts), ctx)) || []; }
      catch (e) { console.error(e); fatal = S.friendlyError(e, st.files.length === 1 ? st.files[0] : null); }
      bar.style.width = '100%';
      await S.sleep(200);
      st.busy = false;
      if (!document.body.contains(host)) return;
      S.track(fatal || !results.length ? { type: 'convert-failed' } : { type: 'convert', tool: d.tool.id, files: st.files.length });
      if (fatal || !results.length) {
        S.record(d.tool.id, st.files, []);
        $$('button', host).forEach(b => { b.disabled = false; });
        refresh();
        setStatus((fatal || fails[0] || 'Nothing was produced.') + ' Try the full tool for more options.', true);
        moreEl.insertAdjacentHTML('afterbegin', '<a href="#/tool/' + d.tool.id + '" data-tool="' + d.tool.id + '">Open ' + esc(d.tool.name) + '</a>');
        return;
      }
      S.record(d.tool.id, st.files, results);
      st.results = results;
      showResults(d, (performance.now() - t0) / 1000, fails);
    }

    function showResults(d, secs, fails) {
      host.dataset.state = 'done';
      $$('button', host).forEach(b => { b.disabled = false; });
      convertBtn.disabled = true;
      const R = st.results;
      const inB = st.files.reduce((a, f) => a + f.size, 0), outB = R.reduce((a, r) => a + r.blob.size, 0);
      const delta = Math.round((1 - outB / inB) * 100);
      const kept = R.every(r => r.kept);
      setStatus('Done in ' + (secs < 1 ? 'under a second' : secs.toFixed(1) + ' s') + '. Nothing was uploaded.');
      resultEl.hidden = false;
      resultEl.innerHTML =
        '<div class="wr-head"><span class="okm">' + CHECK + '</span><div><p class="wr-title">' + (kept ? 'Already as small as it gets' : R.length === 1 ? 'Your file is ready' : R.length + ' files are ready') + '</p>' +
        '<p class="wr-sub">' + S.bytes(inB) + ' → ' + S.bytes(outB) + (d.tool.cat === 'compress' && !kept && delta > 0 ? ' · <b>−' + delta + '%</b>' : '') + ' · ' + esc(d.tool.name) + (fails.length ? ' · ' + fails.length + ' failed' : '') + '</p></div></div>' +
        '<ul class="wr-list">' + R.map((r, i) => {
          const isImg = /^image\/(png|jpe?g|webp|gif|svg)/.test(r.blob.type);
          return '<li class="wr-item"><span class="wr-th">' + (isImg ? '<img alt="" src="' + S.url(r.blob) + '">' : icon(S.fileIconFor(S.ext(r.name)))) + '</span>' +
            '<div><p class="n" title="' + esc(r.name) + '">' + esc(r.name) + '</p><p class="m">' + S.bytes(r.blob.size) + (r.width ? ' · ' + r.width + '×' + r.height : '') + (r.note ? ' · <span class="warn">' + esc(r.note) + '</span>' : '') + '</p></div>' +
            '<div class="wr-btns"><button class="btn btn-primary btn-sm" data-dl="' + i + '">' + icon('download') + 'Download</button><button class="btn btn-ghost btn-sm" data-pv="' + i + '">' + icon('eye') + 'Preview</button></div></li>';
        }).join('') + '</ul>' +
        (fails.length ? '<p class="wr-sub" style="color:#ff8a73">' + fails.map(esc).join('<br>') + '</p>' : '') +
        '<div class="wr-actions">' + (R.length > 1 ? '<button class="btn btn-primary" data-zip>' + icon('download') + 'Download all (ZIP)</button>' : '') +
        '<button class="btn btn-ghost" data-send>' + icon('transfer') + 'Send to another device</button>' +
        '<button class="btn btn-ghost" data-tune>' + icon('tool') + 'Fine-tune settings</button>' +
        '<button class="btn btn-ghost" data-other>Choose another format</button>' +
        '<button class="btn btn-ghost" data-reset>' + icon('refresh') + 'New conversion</button></div>';
      resultEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    function clearResults() { st.results = []; resultEl.hidden = true; resultEl.innerHTML = ''; S.releaseUrls(); }

    /* ---- events ---- */
    host.addEventListener('click', async e => {
      const t = e.target.closest('button,a'); if (!t || !host.contains(t)) return;
      if (t.matches('.tkey[data-i]')) { st.sel = st.dest.list[+t.dataset.i]; $$('.tkey', targetsEl).forEach(k => k.setAttribute('aria-pressed', String(k === t))); if (st.results.length) { clearResults(); host.dataset.state = 'ready'; convertBtn.disabled = false; } describe(); }
      else if (t.dataset.rm != null) { st.files.splice(+t.dataset.rm, 1); clearResults(); refresh(); }
      else if (t.hasAttribute('data-add')) dz.pick();
      else if (t.hasAttribute('data-clear') || t.hasAttribute('data-reset')) { st.files = []; clearResults(); refresh(); }
      else if (t.hasAttribute('data-convert')) convert();
      else if (t.dataset.tool) { e.preventDefault(); S.handoff.files = st.files.slice(); location.hash = '#/tool/' + t.dataset.tool; }
      else if (t.dataset.dl != null) { const r = st.results[+t.dataset.dl]; S.download(r.blob, r.name); }
      else if (t.dataset.pv != null) S.preview(st.results[+t.dataset.pv]);
      else if (t.hasAttribute('data-zip')) {
        t.disabled = true; const old = t.innerHTML; t.innerHTML = '<span class="spinner sm"></span>Zipping…';
        try {
          const JSZip = await S.lib('jszip'); const zip = new JSZip(); const used = {};
          st.results.forEach(r => { let n = r.name, k = 1; while (used[n]) n = S.base(r.name) + ' (' + (k++) + ').' + S.ext(r.name); used[n] = 1; zip.file(n, r.blob); });
          S.download(await zip.generateAsync({ type: 'blob', compression: 'STORE' }), S.base(st.files[0].name) + '-' + st.sel.key.toLowerCase() + '.zip');
        } catch (err) { S.toast(S.friendlyError(err), 'err'); }
        t.disabled = false; t.innerHTML = old;
      }
      else if (t.hasAttribute('data-send')) { S.handoff.transfer = st.results.map(r => r.blob instanceof File && r.blob.name === r.name ? r.blob : new File([r.blob], r.name, { type: r.blob.type })); location.hash = '#/transfer'; }
      else if (t.hasAttribute('data-tune')) { S.handoff.files = st.files.slice(); location.hash = '#/tool/' + st.sel.tool.id; }
      else if (t.hasAttribute('data-other')) { clearResults(); refresh(); targetsEl.querySelector('[aria-pressed="true"]')?.focus(); }
    });
    // Drop anywhere on the workspace once files are loaded.
    host.addEventListener('dragover', e => { if (st.files.length) { e.preventDefault(); host.classList.add('over'); } });
    host.addEventListener('dragleave', e => { if (!host.contains(e.relatedTarget)) host.classList.remove('over'); });
    host.addEventListener('drop', e => { host.classList.remove('over'); if (!st.files.length || e.target.closest('.dropzone')) return; e.preventDefault(); e.stopPropagation(); add(Array.from(e.dataTransfer.files)); });
    const onPaste = e => { if (e.target.closest && e.target.closest('input,textarea')) return; const fs = Array.from((e.clipboardData && e.clipboardData.files) || []); if (fs.length) { e.preventDefault(); add(fs); } };
    document.addEventListener('paste', onPaste); S.onLeave(() => document.removeEventListener('paste', onPaste));

    idleKeys(); startDemo();
    return { add };
  };
})(window.MFV);
