/* Shared tool workspace: upload, file list, page editor, settings, progress, results and preview. */
(function (S) {
  'use strict';
  const { $, $$, esc, icon } = S;

  /* Object URLs created for the current view; released on navigation. */
  const urls = [];
  S.url = blob => { const u = URL.createObjectURL(blob); urls.push(u); return u; };
  S.releaseUrls = () => { while (urls.length) URL.revokeObjectURL(urls.pop()); };

  const extLabel = acc => acc.includes('*') ? 'Any file type' : Array.from(new Set(acc.map(a => a === 'jpeg' ? 'jpg' : a === 'heif' ? 'heic' : a === 'htm' ? 'html' : a)))
    .map(a => a.toUpperCase()).join(', ');
  S.extLabel = extLabel;
  const fileIconFor = ext => ext === 'pdf' ? 'pdf' : ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg', 'heic', 'heif'].includes(ext) ? 'image' :
    ext === 'zip' ? 'zip' : ['csv', 'tsv'].includes(ext) ? 'table' : ['html', 'htm'].includes(ext) ? 'code' : ['docx', 'rtf', 'txt', 'md'].includes(ext) ? 'doc' : 'file';
  S.fileIconFor = fileIconFor;

  /* ---------- Dropzone component ---------- */
  S.dropzone = function (el, o) {
    const input = document.createElement('input');
    input.type = 'file'; input.hidden = true; input.multiple = !!o.multiple;
    if (o.accept && !o.accept.includes('*')) input.accept = o.accept.map(a => '.' + a).join(',');
    el.appendChild(input);
    const pick = () => { input.value = ''; input.click(); };
    el.addEventListener('click', e => { if (e.target.closest('[data-browse]') || e.target === el || e.target.closest('.dz-inner')) pick(); });
    el.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); pick(); } });
    input.addEventListener('change', () => { if (input.files.length) o.onFiles(Array.from(input.files)); });
    let depth = 0;
    el.addEventListener('dragenter', e => { e.preventDefault(); depth++; el.classList.add('over'); });
    el.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    el.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; el.classList.remove('over'); } });
    el.addEventListener('drop', e => {
      e.preventDefault(); depth = 0; el.classList.remove('over');
      const files = Array.from(e.dataTransfer.files || []);
      if (files.length) o.onFiles(files);
    });
    return { pick };
  };

  /* ---------- Pointer-based sortable (mouse anywhere on item, touch on handle) ---------- */
  S.sortable = function (container, sel, onDone, opts) {
    opts = opts || {};
    container.addEventListener('pointerdown', e => {
      const item = e.target.closest(sel);
      if (!item || !container.contains(item) || e.button !== 0) return;
      const onHandle = !!e.target.closest('[data-handle]');
      if (!onHandle && (e.pointerType !== 'mouse' || e.target.closest('button,input,a,select,label'))) return;
      const sx = e.clientX, sy = e.clientY;
      let dragging = false, ghost = null, r0 = null;
      const move = ev => {
        if (!dragging) {
          if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
          dragging = true; r0 = item.getBoundingClientRect();
          ghost = item.cloneNode(true); ghost.classList.add('drag-ghost');
          Object.assign(ghost.style, { left: r0.left + 'px', top: r0.top + 'px', width: r0.width + 'px', height: r0.height + 'px' });
          document.body.appendChild(ghost); item.classList.add('drag-placeholder'); document.body.classList.add('dragging');
        }
        ev.preventDefault();
        ghost.style.transform = 'translate(' + (ev.clientX - sx) + 'px,' + (ev.clientY - sy) + 'px) rotate(1.5deg)';
        for (const x of container.querySelectorAll(sel)) {
          if (x === item) continue;
          const r = x.getBoundingClientRect();
          if (ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) {
            const after = opts.grid ? ev.clientX > r.left + r.width / 2 : ev.clientY > r.top + r.height / 2;
            if (after ? x.nextElementSibling !== item : x.previousElementSibling !== item) x[after ? 'after' : 'before'](item);
            break;
          }
        }
        const edge = 60; // autoscroll
        if (ev.clientY < edge) window.scrollBy(0, -12); else if (ev.clientY > innerHeight - edge) window.scrollBy(0, 12);
      };
      const end = () => {
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
        if (!dragging) return;
        ghost.remove(); item.classList.remove('drag-placeholder'); document.body.classList.remove('dragging');
        onDone(Array.from(container.querySelectorAll(sel)).map(x => x.dataset.key));
      };
      window.addEventListener('pointermove', move, { passive: false });
      window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
    });
  };

  /* ---------- Preview modal ---------- */
  S.preview = async function (res) {
    const type = res.blob.type || '';
    const ext = S.ext(res.name);
    const wrap = document.createElement('div');
    wrap.className = 'modal'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', 'Preview of ' + res.name);
    wrap.innerHTML = '<div class="modal-box"><div class="modal-head"><div class="mh-title"><strong>' + esc(res.name) + '</strong><span>' + S.bytes(res.blob.size) + '</span></div>' +
      '<button class="btn btn-primary btn-sm" data-dl>' + icon('download') + 'Download</button><button class="icon-btn" data-close aria-label="Close preview">' + icon('x') + '</button></div><div class="modal-body"></div></div>';
    document.body.appendChild(wrap); document.body.classList.add('modal-open');
    const body = $('.modal-body', wrap);
    let alive = true;
    const close = () => { alive = false; wrap.remove(); document.body.classList.remove('modal-open'); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
    $('[data-dl]', wrap).addEventListener('click', () => S.download(res.blob, res.name));
    $('[data-close]', wrap).focus();
    if (type.startsWith('image/') || ['jpg', 'png', 'webp', 'gif', 'bmp', 'svg'].includes(ext)) {
      body.innerHTML = '<div class="pv-img checker"><img alt="Preview of ' + esc(res.name) + '" src="' + S.url(res.blob) + '"></div>';
    } else if (ext === 'pdf') {
      body.innerHTML = '<div class="pv-pages"><div class="pv-loading"><span class="spinner"></span>Rendering preview…</div></div>';
      try {
        const doc = await S.pdf.open(res.blob instanceof File ? res.blob : new File([res.blob], res.name));
        const host = $('.pv-pages', body); host.innerHTML = '';
        const width = Math.min(860, body.clientWidth - 32) * (window.devicePixelRatio > 1 ? 1.6 : 1);
        for (let i = 1; i <= Math.min(doc.numPages, 60) && alive; i++) {
          const page = await doc.getPage(i);
          const c = await S.pdf.renderPage(doc, i, width / page.getViewport({ scale: 1 }).width);
          c.className = 'pv-page'; c.setAttribute('aria-label', 'Page ' + i);
          const fig = document.createElement('figure'); fig.appendChild(c);
          fig.insertAdjacentHTML('beforeend', '<figcaption>Page ' + i + ' of ' + doc.numPages + '</figcaption>');
          host.appendChild(fig);
        }
        if (doc.numPages > 60 && alive) host.insertAdjacentHTML('beforeend', '<p class="muted center">Preview shows the first 60 of ' + doc.numPages + ' pages.</p>');
        doc.destroy();
      } catch (e) { body.innerHTML = '<div class="pv-empty">' + icon('alert') + '<p>' + esc(S.friendlyError(e)) + '</p></div>'; }
    } else if (res.text != null || /^text\//.test(type) || ['txt', 'md', 'html', 'csv'].includes(ext)) {
      const text = res.text != null ? res.text : await res.blob.text();
      body.innerHTML = '<pre class="pv-text"></pre>';
      $('.pv-text', body).textContent = text.length > 300000 ? text.slice(0, 300000) + '\n…' : text;
    } else {
      body.innerHTML = '<div class="pv-empty">' + icon(fileIconFor(ext)) + '<p>No preview is available for .' + esc(ext) + ' files. Download the file to open it.</p></div>';
    }
  };

  /* ---------- Field rendering ---------- */
  function fieldHtml(f, v) {
    const id = 'opt-' + f.id;
    const help = f.help ? '<p class="help">' + esc(f.help) + '</p>' : '';
    const lab = '<label class="lbl" for="' + id + '">' + esc(f.label) + '</label>';
    switch (f.type) {
      case 'select':
        return lab + '<div class="select"><select id="' + id + '" data-opt="' + f.id + '">' + f.options.map(([val, l]) => '<option value="' + esc(val) + '"' + (String(v) === String(val) ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select></div>' + help;
      case 'segmented':
        return '<span class="lbl" id="' + id + '-l">' + esc(f.label) + '</span><div class="seg" role="radiogroup" aria-labelledby="' + id + '-l">' + f.options.map(([val, l]) =>
          '<label><input type="radio" name="' + id + '" value="' + esc(val) + '" data-opt="' + f.id + '"' + (String(v) === String(val) ? ' checked' : '') + '><span>' + esc(l) + '</span></label>').join('') + '</div>' + help;
      case 'cards':
        return '<span class="lbl">' + esc(f.label) + '</span><div class="level-cards">' + f.options.map(([val, l, d]) =>
          '<label class="level"><input type="radio" name="' + id + '" value="' + esc(val) + '" data-opt="' + f.id + '"' + (String(v) === String(val) ? ' checked' : '') + '><span class="lv-dot"></span><span class="lv-t">' + esc(l) + '</span><span class="lv-d">' + esc(d) + '</span></label>').join('') + '</div>' + help;
      case 'range':
        return '<div class="range-head">' + lab + '<output id="' + id + '-o">' + esc(v) + (f.unit === '%' ? '%' : ' ' + (f.unit || '')) + '</output></div><input type="range" id="' + id + '" data-opt="' + f.id + '" min="' + f.min + '" max="' + f.max + '" step="' + (f.step || 1) + '" value="' + esc(v) + '">' + help;
      case 'number':
        return lab + '<input class="input" type="number" inputmode="numeric" id="' + id + '" data-opt="' + f.id + '" value="' + esc(v) + '"' + (f.min != null ? ' min="' + f.min + '"' : '') + (f.max != null ? ' max="' + f.max + '"' : '') + '>' + help;
      case 'text':
        return lab + '<input class="input" type="text" id="' + id + '" data-opt="' + f.id + '" value="' + esc(v || '') + '" placeholder="' + esc(f.placeholder || '') + '" autocomplete="off">' + help;
      case 'password':
        return lab + '<div class="pw"><input class="input" type="password" id="' + id + '" data-opt="' + f.id + '" placeholder="' + esc(f.placeholder || '') + '" autocomplete="' + (f.autocomplete || 'off') + '"><button type="button" class="pw-toggle" data-pw="' + id + '" aria-label="Show password">' + icon('eye') + '</button></div>' + help;
      case 'check':
        return '<label class="check"><input type="checkbox" id="' + id + '" data-opt="' + f.id + '"' + (v ? ' checked' : '') + '><span class="box">' + icon('check') + '</span><span>' + esc(f.label) + '</span></label>' + help;
      case 'color':
        return '<div class="color-row">' + lab + '<span class="color"><input type="color" id="' + id + '" data-opt="' + f.id + '" value="' + esc(v) + '"><span class="color-v">' + esc(String(v).toUpperCase()) + '</span></span></div>' + help;
      case 'file':
        return lab + '<label class="file-pick"><input type="file" id="' + id + '" data-opt="' + f.id + '" accept="' + esc(f.accept || '') + '"><span class="fp-btn">' + icon('upload') + 'Choose image</span><span class="fp-name">No file chosen</span></label>' + help;
      case 'dims':
        return '<span class="lbl">' + esc(f.label) + '</span><div class="dims"><div><label class="sub" for="opt-width">Width (px)</label><input class="input" type="number" min="1" max="20000" inputmode="numeric" id="opt-width" data-opt="width" placeholder="Auto"></div>' +
          '<button type="button" class="lock" data-lock aria-pressed="true" title="Keep aspect ratio" aria-label="Keep aspect ratio">' + icon('lock') + '</button>' +
          '<div><label class="sub" for="opt-height">Height (px)</label><input class="input" type="number" min="1" max="20000" inputmode="numeric" id="opt-height" data-opt="height" placeholder="Auto"></div></div><p class="help" data-dims-help>' + esc(f.help || '') + ' Aspect ratio is kept.</p>';
      default: return '';
    }
  }
  function defaults(tool) {
    const o = {};
    (tool.options || []).forEach(f => {
      if (f.type === 'dims') { o.width = ''; o.height = ''; o.keepAspect = true; }
      else if (f.value !== undefined) o[f.id] = f.value;
      else o[f.id] = f.type === 'check' ? false : '';
    });
    return o;
  }
  S.toolDefaults = defaults;

  /* ---------- The tool page ---------- */
  S.renderTool = function (root, tool) {
    const cat = S.categories.find(c => c.id === tool.cat);
    const st = { files: [], opts: defaults(tool), pageList: null, pageToken: 0, results: [], fails: [], stage: 'empty', running: false };
    const multi = tool.multiple;
    let metaQueue = Promise.resolve();
    const maxMB = S.config.maxFileMB[tool.kind] || S.config.maxFileMB.any;

    root.innerHTML =
      '<section class="tool-head"><div class="wrap">' +
      '<nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a>' + icon('arrow') + '<a href="#/tools/' + cat.id + '">' + esc(cat.name) + '</a>' + icon('arrow') + '<span aria-current="page">' + esc(tool.name) + '</span></nav>' +
      '<div class="th-row"><div><h1>' + esc(tool.name) + '</h1><p class="lead">' + esc(tool.desc) + '</p></div>' +
      '<div class="th-plates" aria-hidden="true"><span class="plate' + (tool.from.length > 5 ? ' long' : '') + '"><small>IN</small>' + esc(tool.from) + '</span><span class="arrow"></span><span class="plate out' + (tool.to.length > 5 ? ' long' : '') + '"><small>OUT</small>' + esc(tool.to) + '</span></div></div>' +
      '<div class="th-meta"><span class="flow"><b>' + esc(tool.from) + '</b>' + icon('arrow') + '<b>' + esc(tool.to) + '</b></span><span class="pill-ok">' + icon('shield') + 'Processed on your device</span>' +
      (multi ? '<span class="pill">' + icon('layers') + 'Batch supported</span>' : '') + '</div></div></section>' +
      '<section class="wrap tool-body' + (multi ? '' : ' single') + '" data-stage="empty">' +
      '<div class="tool-main">' +
      '<div class="dropzone" tabindex="0" role="button" aria-label="Choose files or drop them here"><div class="dz-inner"><span class="dz-icon">' + icon('upload') + '</span>' +
      '<p class="dz-title">Drop your ' + (multi ? 'files' : 'file') + ' here</p><p class="dz-sub">or</p><span class="btn btn-primary" data-browse>' + icon('plus') + 'Browse files</span>' +
      '<p class="dz-types">Supported: ' + esc(extLabel(tool.accept)) + ' · Up to ' + maxMB + ' MB per file' + (multi ? ' · Multiple files allowed' : '') + '</p></div></div>' +
      '<div class="issues" aria-live="polite"></div>' +
      (tool.note ? '<div class="note">' + icon('info') + '<p>' + esc(tool.note) + '</p></div>' : '') +
      '<div class="card files-card"><div class="card-head"><div><h2 class="h-sm">Selected ' + (multi ? 'files' : 'file') + '</h2><p class="muted sm files-sum"></p></div><div class="row-gap">' +
      '<button type="button" class="btn btn-ghost btn-sm" data-add>' + icon('plus') + (multi ? 'Add more' : 'Replace file') + '</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-clear>' + icon('trash') + 'Clear</button></div></div>' +
      (tool.reorder ? '<p class="muted sm reorder-tip">' + icon('reorder') + 'Drag files, or use the arrows, to set the order.</p>' : '') +
      '<ul class="file-list"></ul></div>' +
      (tool.pages ? '<div class="card pages-card" hidden><div class="card-head"><div><h2 class="h-sm">Pages</h2><p class="muted sm pages-sum"></p></div><div class="row-gap pages-tools"></div></div><div class="page-grid"></div></div>' : '') +
      '<div class="card progress-card" hidden><div class="prog-top"><span class="spinner lg"></span><div><p class="prog-label">Preparing…</p><p class="muted sm">Working locally in your browser. Keep this tab open.</p></div><span class="prog-pct">0%</span></div><div class="bar"><span></span></div></div>' +
      '<div class="results-card" hidden></div>' +
      '</div>' +
      '<aside class="tool-side card"><h2 class="h-sm">Settings</h2><div class="fields"></div>' +
      '<button type="button" class="btn btn-primary btn-lg btn-block" data-run>' + icon('bolt') + esc(tool.action) + '</button>' +
      '<p class="side-foot">' + icon('shield') + 'Your files never leave this device.</p></aside>' +
      '</section>' + relatedHtml(tool);

    const body = $('.tool-body', root);
    const dzEl = $('.dropzone', root);
    const dz = S.dropzone(dzEl, { accept: tool.accept, multiple: multi, onFiles: addFiles });
    const fieldsEl = $('.fields', root);
    const listEl = $('.file-list', root);
    const issuesEl = $('.issues', root);

    /* Settings */
    if (!(tool.options || []).length) fieldsEl.innerHTML = '<p class="muted sm">' + (tool.pages ? 'Use the page preview to make your changes, then apply them.' : 'No settings needed. Just ' + esc(tool.action.toLowerCase()) + '.') + '</p>';
    else fieldsEl.innerHTML = tool.options.map(f => '<div class="field" data-field="' + f.id + '">' + fieldHtml(f, st.opts[f.id]) + '</div>').join('');
    function applyVisibility() {
      (tool.options || []).forEach(f => { const el = $('[data-field="' + f.id + '"]', fieldsEl); if (el) el.hidden = f.show ? !f.show(st.opts) : false; });
    }
    applyVisibility();
    fieldsEl.addEventListener('input', onField); fieldsEl.addEventListener('change', onField);
    function onField(e) {
      const t = e.target; const k = t.dataset.opt; if (!k) return;
      if (t.type === 'checkbox') st.opts[k] = t.checked;
      else if (t.type === 'file') { st.opts[k] = t.files[0] || null; const n = t.closest('.file-pick').querySelector('.fp-name'); n.textContent = t.files[0] ? t.files[0].name : 'No file chosen'; }
      else st.opts[k] = t.value;
      if (t.type === 'range') { const f = tool.options.find(x => x.id === k); $('#opt-' + k + '-o', fieldsEl).textContent = t.value + (f.unit === '%' ? '%' : ' ' + (f.unit || '')); }
      if (t.type === 'color') t.parentNode.querySelector('.color-v').textContent = t.value.toUpperCase();
      if (k === 'width' || k === 'height') dimsHint(k);
      applyVisibility();
    }
    fieldsEl.addEventListener('click', e => {
      const lock = e.target.closest('[data-lock]');
      if (lock) { st.opts.keepAspect = !st.opts.keepAspect; lock.setAttribute('aria-pressed', st.opts.keepAspect); lock.innerHTML = icon(st.opts.keepAspect ? 'lock' : 'unlock'); $('[data-dims-help]', fieldsEl).textContent = 'Leave empty to keep the original size. ' + (st.opts.keepAspect ? 'Aspect ratio is kept.' : 'Image may be stretched.'); dimsHint(); }
      const pw = e.target.closest('[data-pw]');
      if (pw) { const inp = $('#' + pw.dataset.pw); inp.type = inp.type === 'password' ? 'text' : 'password'; pw.setAttribute('aria-label', inp.type === 'password' ? 'Show password' : 'Hide password'); }
    });
    function dimsHint() {
      const w = $('#opt-width', fieldsEl), h = $('#opt-height', fieldsEl); if (!w) return;
      const first = st.files.find(f => f.w);
      w.placeholder = h.placeholder = 'Auto';
      if (!first || !st.opts.keepAspect) return;
      if (st.opts.width && !st.opts.height) h.placeholder = Math.round(first.h * st.opts.width / first.w) || 'Auto';
      if (st.opts.height && !st.opts.width) w.placeholder = Math.round(first.w * st.opts.height / first.h) || 'Auto';
    }

    /* Files */
    function issue(msg, links) {
      const d = document.createElement('div');
      d.className = 'issue';
      d.innerHTML = icon('alert') + '<div><p></p>' + (links && links.length ? '<p class="sm">Try: ' + links.slice(0, 4).map(t => '<a href="#/tool/' + t.id + '">' + esc(t.name) + '</a>').join(' · ') + '</p>' : '') + '</div><button class="icon-btn sm" aria-label="Dismiss">' + icon('x') + '</button>';
      $('p', d).textContent = msg;
      d.querySelector('button').onclick = () => d.remove();
      issuesEl.appendChild(d);
    }
    function addFiles(list) {
      if (st.running) return;
      issuesEl.innerHTML = '';
      if (st.stage === 'done') resetToReady(true);
      const accepted = [];
      for (const f of list) {
        const ext = S.ext(f.name);
        if (!tool.accept.includes('*') && !tool.accept.includes(ext)) {
          issue('“' + f.name + '” isn’t supported here. This tool accepts ' + extLabel(tool.accept) + ' files.', S.toolsForExt(ext).filter(t => t.id !== tool.id));
          continue;
        }
        if (!f.size) { issue('“' + f.name + '” is empty (0 bytes) and cannot be converted.'); continue; }
        if (f.size > maxMB * 1048576) { issue('“' + f.name + '” is ' + S.bytes(f.size) + '. The limit for this tool is ' + maxMB + ' MB so your browser stays responsive.'); continue; }
        if (st.files.some(x => x.file.name === f.name && x.file.size === f.size && x.file.lastModified === f.lastModified)) continue;
        accepted.push(f);
      }
      if (!accepted.length) { render(); return; }
      if (!multi) { st.files = []; accepted.splice(1); if (list.length > 1) issue('This tool works on one file at a time, so only “' + accepted[0].name + '” was added.'); }
      accepted.forEach(f => st.files.push({ key: S.uid(), file: f, thumb: null, meta: '', bad: false }));
      st.stage = 'ready';
      render();
      // Load previews one at a time so large batches don't exhaust memory on phones.
      metaQueue = metaQueue.then(async () => { for (const f of accepted) await loadMeta(st.files.find(x => x.file === f)); }).catch(() => {});
      if (tool.pages) loadPages();
    }
    async function loadMeta(item) {
      if (!item) return;
      const ext = S.ext(item.file.name);
      try {
        if (fileIconFor(ext) === 'image') {
          const t = await S.img.thumb(item.file, 160);
          item.thumb = t.url; item.w = t.width; item.h = t.height; item.meta = t.width + ' × ' + t.height + ' px';
        } else if (ext === 'pdf') {
          const doc = await S.pdf.open(item.file);
          const c = await S.pdf.renderPage(doc, 1, 120 / (await doc.getPage(1)).getViewport({ scale: 1 }).width);
          item.thumb = c.toDataURL('image/jpeg', 0.8); item.pages = doc.numPages;
          item.meta = doc.numPages + (doc.numPages === 1 ? ' page' : ' pages');
          doc.destroy();
        }
      } catch (e) {
        if (e.password && tool.id === 'unlock-pdf') { item.meta = 'Password-protected'; }
        else if (e.password && tool.id !== 'unlock-pdf') { item.bad = true; item.meta = 'Password-protected: unlock it first'; }
        else { item.bad = true; item.meta = 'Can’t read this file: it may be damaged'; }
      }
      updateItem(item); dimsHint();
    }
    function render() {
      body.dataset.stage = st.stage;
      const total = st.files.reduce((n, x) => n + x.file.size, 0);
      $('.files-sum', root).textContent = st.files.length + (st.files.length === 1 ? ' file' : ' files') + ' · ' + S.bytes(total);
      listEl.innerHTML = st.files.map((x, i) => itemHtml(x, i)).join('');
      if (!st.files.length && st.stage !== 'empty') { st.stage = 'empty'; body.dataset.stage = 'empty'; }
      const min = tool.min || 1;
      const runBtn = $('[data-run]', root);
      runBtn.disabled = st.files.length < min || st.running;
      $('.files-sum', root).textContent += st.files.length < min ? ' · add at least ' + min + ' files' : '';
    }
    function itemHtml(x, i) {
      const ext = S.ext(x.file.name);
      return '<li class="file-item' + (x.bad ? ' bad' : '') + '" data-key="' + x.key + '">' +
        (tool.reorder ? '<span class="handle" data-handle aria-hidden="true">' + icon('grip') + '</span>' : '') +
        '<span class="fi-thumb">' + (x.thumb ? '<img alt="" src="' + x.thumb + '">' : icon(fileIconFor(ext))) + '</span>' +
        '<span class="fi-main"><span class="fi-name" title="' + esc(x.file.name) + '">' + esc(x.file.name) + '</span><span class="fi-meta"><span class="ext-badge">' + esc(ext.toUpperCase() || 'FILE') + '</span>' + S.bytes(x.file.size) + (x.meta ? ' · <span class="fi-m">' + esc(x.meta) + '</span>' : '') + '</span></span>' +
        (tool.reorder && st.files.length > 1 ? '<span class="fi-move"><button class="icon-btn sm" data-up aria-label="Move up"' + (i === 0 ? ' disabled' : '') + '>' + icon('up') + '</button><button class="icon-btn sm" data-down aria-label="Move down"' + (i === st.files.length - 1 ? ' disabled' : '') + '>' + icon('down') + '</button></span>' : '') +
        '<button class="icon-btn" data-remove aria-label="Remove ' + esc(x.file.name) + '">' + icon('x') + '</button></li>';
    }
    function updateItem(item) {
      const li = $('[data-key="' + item.key + '"]', listEl); if (!li) return;
      li.outerHTML = itemHtml(item, st.files.indexOf(item));
    }
    listEl.addEventListener('click', e => {
      const li = e.target.closest('.file-item'); if (!li || st.running) return;
      const i = st.files.findIndex(x => x.key === li.dataset.key);
      if (e.target.closest('[data-remove]')) { st.files.splice(i, 1); if (tool.pages) { st.pageList = null; showPages(); } render(); }
      else if (e.target.closest('[data-up]') && i > 0) { st.files.splice(i - 1, 0, st.files.splice(i, 1)[0]); render(); }
      else if (e.target.closest('[data-down]') && i < st.files.length - 1) { st.files.splice(i + 1, 0, st.files.splice(i, 1)[0]); render(); }
    });
    if (tool.reorder) S.sortable(listEl, '.file-item', keys => { st.files = keys.map(k => st.files.find(x => x.key === k)); render(); });
    $('[data-add]', root).addEventListener('click', () => dz.pick());
    $('[data-clear]', root).addEventListener('click', () => { if (st.running) return; st.files = []; st.pageList = null; issuesEl.innerHTML = ''; st.stage = 'empty'; if (tool.pages) showPages(); render(); });

    /* Page editor (single PDF) */
    const PG = {
      rotate: { sum: () => 'Rotate pages individually with the buttons on each page, or all at once.' },
      keep: { sum: () => { const n = st.pageList.filter(p => p.sel).length; return n + ' of ' + st.pageList.length + ' pages selected to extract'; } },
      delete: { sum: () => { const n = st.pageList.filter(p => p.sel).length; return n ? n + ' of ' + st.pageList.length + ' pages will be deleted' : 'Click the pages you want to delete'; } },
      reorder: { sum: () => 'Drag pages into the order you want, or use the arrows on each page.' }
    };
    async function loadPages() {
      const card = $('.pages-card', root); const grid = $('.page-grid', root);
      const item = st.files[0]; if (!item) return;
      const token = ++st.pageToken;
      card.hidden = false;
      grid.innerHTML = '<div class="pg-loading"><span class="spinner"></span>Loading pages…</div>';
      st.pageList = [];
      try {
        await S.pdf.thumbnails(item.file, 150, (i, url, total) => {
          if (token !== st.pageToken) return;
          if (i === 0) grid.innerHTML = '';
          const p = { i, rot: 0, sel: tool.pages === 'keep' ? false : false, thumb: url, key: 'p' + i };
          st.pageList.push(p);
          grid.insertAdjacentHTML('beforeend', pageHtml(p, st.pageList.length - 1, total));
          $('.pages-sum', root).textContent = PG[tool.pages].sum();
        }, () => token !== st.pageToken);
        if (token !== st.pageToken) return;
        showPages();
      } catch (e) {
        if (token !== st.pageToken) return;
        st.pageList = null;
        grid.innerHTML = '<div class="pg-error">' + icon('alert') + '<p>' + esc(e.password ? '“' + item.file.name + '” is password-protected. Remove the password with the Unlock PDF tool first.' : S.friendlyError(e, item.file)) + '</p>' + (e.password ? '<a class="btn btn-ghost btn-sm" href="#/tool/unlock-pdf">Open Unlock PDF</a>' : '') + '</div>';
      }
    }
    function pageHtml(p, idx, total) {
      const m = tool.pages;
      return '<div class="pg' + (p.sel ? ' sel' : '') + (m === 'delete' ? ' m-del' : '') + '" data-key="' + p.key + '" data-i="' + p.i + '"' + (m === 'keep' || m === 'delete' ? ' role="checkbox" tabindex="0" aria-checked="' + p.sel + '"' : '') + ' aria-label="Page ' + (p.i + 1) + '">' +
        '<div class="pg-img"><img alt="" draggable="false" src="' + p.thumb + '" style="transform:rotate(' + p.rot + 'deg)">' +
        (m === 'keep' || m === 'delete' ? '<span class="pg-check">' + icon(m === 'delete' ? 'trash' : 'check') + '</span>' : '') +
        (m === 'reorder' ? '<span class="pg-handle" data-handle>' + icon('grip') + '</span>' : '') + '</div>' +
        '<div class="pg-foot"><span>' + (m === 'reorder' ? (idx + 1) + ' <span class="muted">(p. ' + (p.i + 1) + ')</span>' : 'Page ' + (p.i + 1)) + '</span>' +
        (m === 'rotate' ? '<span class="pg-btns"><button class="icon-btn sm" data-rl aria-label="Rotate page ' + (p.i + 1) + ' left">' + icon('rotateL') + '</button><button class="icon-btn sm" data-rr aria-label="Rotate page ' + (p.i + 1) + ' right">' + icon('rotate') + '</button></span>' : '') +
        (m === 'reorder' ? '<span class="pg-btns"><button class="icon-btn sm" data-ml aria-label="Move earlier"' + (idx === 0 ? ' disabled' : '') + '>' + icon('back') + '</button><button class="icon-btn sm" data-mr aria-label="Move later"' + (idx === (total || st.pageList.length) - 1 ? ' disabled' : '') + '>' + icon('arrow') + '</button></span>' : '') +
        '</div></div>';
    }
    function showPages() {
      const card = $('.pages-card', root); if (!card) return;
      if (!st.pageList) { card.hidden = !st.files.length; if (!st.files.length) $('.page-grid', root).innerHTML = ''; return; }
      $('.page-grid', root).innerHTML = st.pageList.map((p, i) => pageHtml(p, i, st.pageList.length)).join('');
      $('.pages-sum', root).textContent = PG[tool.pages].sum();
      const tb = $('.pages-tools', root);
      const m = tool.pages;
      tb.innerHTML = m === 'rotate' ? btn('rot-all-l', 'rotateL', 'All left') + btn('rot-all-r', 'rotate', 'All right') + btn('reset', 'refresh', 'Reset')
        : m === 'reorder' ? btn('reverse', 'reorder', 'Reverse') + btn('reset', 'refresh', 'Reset')
          : btn('all', 'check', 'All') + btn('odd', '', 'Odd') + btn('even', '', 'Even') + btn('none', 'x', 'None');
    }
    const btn = (a, ic, l) => '<button type="button" class="btn btn-ghost btn-sm" data-pa="' + a + '">' + (ic ? icon(ic) : '') + l + '</button>';
    if (tool.pages) {
      const grid = $('.page-grid', root);
      const toggle = el => { const p = st.pageList.find(x => x.key === el.dataset.key); p.sel = !p.sel; showPages(); const again = $('[data-key="' + p.key + '"]', grid); again && again.focus(); };
      grid.addEventListener('click', e => {
        if (!st.pageList || st.running) return;
        const el = e.target.closest('.pg'); if (!el) return;
        const idx = st.pageList.findIndex(x => x.key === el.dataset.key);
        const p = st.pageList[idx];
        if (e.target.closest('[data-rl]')) { p.rot = (p.rot + 270) % 360; showPages(); }
        else if (e.target.closest('[data-rr]')) { p.rot = (p.rot + 90) % 360; showPages(); }
        else if (e.target.closest('[data-ml]') && idx > 0) { st.pageList.splice(idx - 1, 0, st.pageList.splice(idx, 1)[0]); showPages(); }
        else if (e.target.closest('[data-mr]') && idx < st.pageList.length - 1) { st.pageList.splice(idx + 1, 0, st.pageList.splice(idx, 1)[0]); showPages(); }
        else if (tool.pages === 'keep' || tool.pages === 'delete') toggle(el);
      });
      grid.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && e.target.classList.contains('pg') && (tool.pages === 'keep' || tool.pages === 'delete')) { e.preventDefault(); toggle(e.target); } });
      if (tool.pages === 'reorder') S.sortable(grid, '.pg', keys => { st.pageList = keys.map(k => st.pageList.find(p => p.key === k)); showPages(); }, { grid: true });
      $('.pages-tools', root).addEventListener('click', e => {
        const a = e.target.closest('[data-pa]'); if (!a || !st.pageList || st.running) return;
        const L = st.pageList;
        ({
          'rot-all-l': () => L.forEach(p => { p.rot = (p.rot + 270) % 360; }), 'rot-all-r': () => L.forEach(p => { p.rot = (p.rot + 90) % 360; }),
          reset: () => { L.sort((x, y) => x.i - y.i); L.forEach(p => { p.rot = 0; }); }, reverse: () => L.reverse(),
          all: () => L.forEach(p => { p.sel = true; }), none: () => L.forEach(p => { p.sel = false; }),
          odd: () => L.forEach(p => { p.sel = p.i % 2 === 0; }), even: () => L.forEach(p => { p.sel = p.i % 2 === 1; })
        })[a.dataset.pa]();
        showPages();
      });
    }

    /* Run */
    const progCard = $('.progress-card', root);
    function setProgress(f, label) {
      const pct = Math.max(0, Math.min(100, Math.round((f || 0) * 100)));
      $('.bar span', progCard).style.width = pct + '%';
      $('.prog-pct', progCard).textContent = pct + '%';
      if (label) $('.prog-label', progCard).textContent = label;
    }
    $('[data-run]', root).addEventListener('click', run);
    async function run() {
      if (st.running) return;
      issuesEl.innerHTML = '';
      const min = tool.min || 1;
      if (st.files.length < min) { issue(min > 1 ? 'Add at least ' + min + ' files to continue.' : 'Choose a file first.'); return; }
      if (tool.pages && !st.pageList) { issue('The pages are still loading, or this PDF could not be read.'); return; }
      const opts = Object.assign({}, st.opts);
      if (tool.pages) opts.pageList = st.pageList.map(p => ({ i: p.i, rot: p.rot, sel: p.sel }));
      st.running = true; st.fails = [];
      body.dataset.stage = 'working'; progCard.hidden = false; setProgress(0, 'Starting…');
      $$('input,select,button', $('.tool-side', root)).forEach(x => { x.disabled = true; });
      progCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const files = st.files.map(x => x.file);
      const ctx = {
        progress: setProgress,
        fail: (file, e) => st.fails.push({ file, msg: S.friendlyError(e, file) })
      };
      let results = [], fatal = null;
      const t0 = performance.now();
      try { results = (await tool.run(files, opts, ctx)) || []; }
      catch (e) { console.error(e); fatal = S.friendlyError(e, files.length === 1 ? files[0] : null); }
      setProgress(1, 'Finishing…');
      await S.sleep(250);
      st.running = false;
      $$('input,select,button', $('.tool-side', root)).forEach(x => { x.disabled = false; });
      progCard.hidden = true;
      if (fatal || !results.length) {
        S.track({ type: 'convert-failed' });
        S.record(tool.id, files, []);
        st.stage = 'ready'; render();
        const msgs = fatal ? [fatal] : st.fails.map(f => f.msg);
        msgs.forEach(m => issue(m));
        if (!msgs.length) issue('Nothing was produced. Check your settings and try again.');
        issuesEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      S.track({ type: 'convert', tool: tool.id, files: files.length });
      S.record(tool.id, files, results);
      st.results = results; st.stage = 'done';
      showResults((performance.now() - t0) / 1000);
    }

    /* Results */
    function showResults(secs) {
      const box = $('.results-card', root);
      body.dataset.stage = 'done';
      const R = st.results;
      const totalIn = st.files.reduce((n, x) => n + x.file.size, 0);
      const totalOut = R.reduce((n, r) => n + r.blob.size, 0);
      const isCompress = tool.cat === 'compress';
      const saved = 1 - totalOut / totalIn;
      const allKept = R.every(r => r.kept);
      box.hidden = false;
      box.innerHTML =
        '<div class="card done-card"><div class="done-head"><span class="done-ic' + (allKept ? ' warn' : '') + '">' + icon(allKept ? 'info' : 'check') + '</span><div>' +
        '<h2>' + (allKept ? 'Your file is already optimised' : (R.length === 1 ? 'Your file is ready' : R.length + ' files are ready')) + '</h2>' +
        '<p class="muted">' + (isCompress && !allKept ? S.bytes(totalIn) + ' → ' + S.bytes(totalOut) + ' · <b class="save">' + (saved > 0 ? Math.round(saved * 100) + '% smaller' : 'no saving') + '</b>' : S.bytes(totalOut) + ' in total') + ' · done in ' + (secs < 1 ? 'under a second' : secs.toFixed(1) + ' s') + '</p></div></div>' +
        '<div class="done-actions">' + (R.length > 1 ? '<button class="btn btn-primary" data-zip>' + icon('download') + 'Download all (ZIP)</button>' : '<button class="btn btn-primary" data-dl="0">' + icon('download') + 'Download</button>') +
        '<button class="btn btn-ghost" data-transfer>' + icon('transfer') + 'Transfer to another device</button>' + '<button class="btn btn-ghost" data-again>' + icon('refresh') + 'Convert another file</button><button class="btn btn-ghost" data-adjust>' + icon('back') + 'Change settings</button></div>' +
        (st.fails.length ? '<div class="issue">' + icon('alert') + '<div><p><b>' + st.fails.length + ' file(s) could not be processed:</b></p>' + st.fails.map(f => '<p class="sm">' + esc(f.msg) + '</p>').join('') + '</div></div>' : '') +
        '</div><div class="result-grid">' + R.map((r, i) => resultHtml(r, i)).join('') + '</div>';
      R.forEach((r, i) => fillPreview(r, i));
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    function resultHtml(r, i) {
      const ext = S.ext(r.name);
      const delta = r.source && (tool.cat === 'compress') && !r.kept ? Math.round((1 - r.blob.size / r.source.size) * 100) : null;
      const canPrev = ext === 'pdf' || /^image\//.test(r.blob.type) || r.text != null || ['jpg', 'png', 'webp', 'gif', 'svg', 'txt', 'md', 'html', 'csv'].includes(ext);
      return '<article class="result" data-i="' + i + '"><div class="r-prev' + (/^image\/(png|webp|gif)/.test(r.blob.type) ? ' checker' : '') + '" data-prev="' + i + '">' + icon(fileIconFor(ext)) + '</div>' +
        '<div class="r-body"><p class="r-name" title="' + esc(r.path || r.name) + '">' + esc(r.name) + '</p><p class="r-meta"><span class="ext-badge">' + esc(ext.toUpperCase()) + '</span>' + S.bytes(r.blob.size) +
        (r.width ? ' · ' + r.width + '×' + r.height : '') + (delta != null ? ' · <b class="' + (delta > 0 ? 'save' : 'nosave') + '">' + (delta > 0 ? '−' + delta + '%' : 'no saving') + '</b>' : '') + '</p>' +
        (r.note ? '<p class="r-note">' + esc(r.note) + '</p>' : '') +
        '<div class="r-actions"><button class="btn btn-primary btn-sm" data-dl="' + i + '">' + icon('download') + 'Download</button>' +
        (canPrev ? '<button class="btn btn-ghost btn-sm" data-pv="' + i + '">' + icon('eye') + 'Preview</button>' : '') +
        (r.text != null ? '<button class="btn btn-ghost btn-sm" data-copy="' + i + '">Copy text</button>' : '') + '</div></div></article>';
    }
    async function fillPreview(r, i) {
      const el = $('[data-prev="' + i + '"]', root); if (!el) return;
      const ext = S.ext(r.name);
      try {
        if (/^image\//.test(r.blob.type) || ['jpg', 'png', 'webp', 'gif', 'svg'].includes(ext)) {
          el.innerHTML = '<img alt="Preview of ' + esc(r.name) + '" src="' + S.url(r.blob) + '">';
        } else if (ext === 'pdf' && i < 24) {
          const doc = await S.pdf.open(r.blob instanceof File ? r.blob : new File([r.blob], r.name));
          const pg = await doc.getPage(1);
          const c = await S.pdf.renderPage(doc, 1, 260 / pg.getViewport({ scale: 1 }).width);
          el.innerHTML = ''; el.appendChild(c); el.insertAdjacentHTML('beforeend', '<span class="r-pages">' + doc.numPages + (doc.numPages === 1 ? ' page' : ' pages') + '</span>');
          doc.destroy();
        } else if (r.text != null) {
          el.classList.add('textprev'); el.innerHTML = '<pre></pre>'; el.firstChild.textContent = r.text.slice(0, 600) || '(empty)';
        }
      } catch (e) { /* keep icon */ }
    }
    // #main outlives this tool: scope the listener to this view so it is removed on navigation.
    const view = new AbortController();
    S.onLeave(() => view.abort());
    root.addEventListener('click', async e => {
      const t = e.target.closest('[data-dl],[data-pv],[data-copy],[data-zip],[data-again],[data-adjust],[data-transfer]');
      if (!t || !root.contains(t)) return;
      if (t.dataset.dl != null) { const r = st.results[+t.dataset.dl]; S.download(r.blob, r.name); }
      else if (t.dataset.pv != null) S.preview(st.results[+t.dataset.pv]);
      else if (t.dataset.copy != null) { try { await navigator.clipboard.writeText(st.results[+t.dataset.copy].text); S.toast('Text copied to clipboard', 'ok'); } catch (err) { S.toast('Copy failed. Use Download instead.', 'err'); } }
      else if (t.hasAttribute('data-zip')) {
        t.disabled = true; const old = t.innerHTML; t.innerHTML = '<span class="spinner sm"></span>Zipping…';
        try {
          const JSZip = await S.lib('jszip'); const zip = new JSZip(); const used = {};
          st.results.forEach(r => { let n = r.name, k = 1; while (used[n]) n = S.base(r.name) + ' (' + (k++) + ').' + S.ext(r.name); used[n] = 1; zip.file(n, r.blob); });
          const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
          S.download(blob, (tool.id === 'extract-zip' ? 'extracted' : S.base(st.files[0].file.name) + '-' + tool.to.toLowerCase().replace(/[^a-z0-9]+/g, '-')) + '.zip');
        } catch (err) { S.toast(S.friendlyError(err), 'err'); }
        t.disabled = false; t.innerHTML = old;
      }
      else if (t.hasAttribute('data-again')) { st.files = []; st.pageList = null; st.results = []; S.releaseUrls(); st.stage = 'empty'; $('.results-card', root).hidden = true; if (tool.pages) showPages(); render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
      else if (t.hasAttribute('data-adjust')) { resetToReady(false); }
      else if (t.hasAttribute('data-transfer')) {
        S.handoff.transfer = st.results.map(r => r.blob instanceof File && r.blob.name === r.name ? r.blob : new File([r.blob], r.name, { type: r.blob.type }));
        location.hash = '#/transfer';
      }
    }, { signal: view.signal });
    function resetToReady(silent) {
      st.results = []; st.stage = st.files.length ? 'ready' : 'empty';
      $('.results-card', root).hidden = true; $('.results-card', root).innerHTML = '';
      render();
      if (!silent) $('.tool-side', root).scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    /* Paste files */
    const onPaste = e => {
      if (!document.body.contains(root) || e.target.closest && e.target.closest('input,textarea')) return;
      const files = Array.from((e.clipboardData && e.clipboardData.files) || []);
      if (files.length) { e.preventDefault(); addFiles(files); }
    };
    document.addEventListener('paste', onPaste);
    S.onLeave(() => document.removeEventListener('paste', onPaste));

    render();
    if (S.handoff.files) { const f = S.handoff.files; S.handoff.files = null; addFiles(f); }
  };

  function relatedHtml(tool) {
    const rel = S.toolsIn(tool.cat).filter(t => t.id !== tool.id).slice(0, 4);
    if (!rel.length) return '';
    return '<section class="wrap related"><h2 class="h-md">More ' + esc(S.categories.find(c => c.id === tool.cat).name.toLowerCase()) + '</h2><div class="tool-grid">' + rel.map(S.toolCard).join('') + '</div></section>';
  }
})(window.MFV);
