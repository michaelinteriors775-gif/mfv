/* PDF engine: pdf-lib (edit/create) and pdf.js (render/read). */
(function (S) {
  'use strict';
  const PDF = S.pdf = {};

  PDF.sizes = {
    a4: [595.28, 841.89], letter: [612, 792], legal: [612, 1008], a3: [841.89, 1190.55], a5: [419.53, 595.28]
  };
  const pdfBlob = bytes => new Blob([bytes], { type: 'application/pdf' });

  /* ---------- Loading ---------- */
  PDF.load = async function (file, password) {
    const { PDFDocument } = await S.lib('pdflib');
    const bytes = file instanceof Uint8Array ? file : new Uint8Array(await S.readBuffer(file));
    if (!looksLikePdf(bytes)) throw new Error('“' + (file.name || 'This file') + '” is not a valid PDF file.');
    try {
      const opts = { updateMetadata: false };
      if (password != null) { opts.ignoreEncryption = true; opts.password = password; }
      return await PDFDocument.load(bytes, opts);
    } catch (e) {
      if (/encrypt/i.test(e.message)) throw new Error('“' + (file.name || 'This PDF') + '” is password-protected. Unlock it first with the Unlock PDF tool.');
      throw new Error(S.friendlyError(e, file));
    }
  };
  function looksLikePdf(bytes) {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(1024, bytes.length)));
    return head.includes('%PDF-');
  }

  PDF.open = async function (file, password) {
    const pdfjsLib = await S.lib('pdfjs');
    const data = new Uint8Array(await S.readBuffer(file));
    try {
      return await pdfjsLib.getDocument({ data, password: password || undefined, isEvalSupported: false }).promise;
    } catch (e) {
      if (e && e.name === 'PasswordException') {
        const err = new Error(e.code === 2 ? 'The password is incorrect.' : '“' + file.name + '” is password-protected. Unlock it first with the Unlock PDF tool.');
        err.password = true; throw err;
      }
      throw new Error(S.friendlyError(e, file));
    }
  };

  PDF.pageCount = async function (file) {
    const doc = await PDF.open(file);
    const n = doc.numPages; doc.destroy(); return n;
  };

  /* Render one page to a canvas */
  PDF.renderPage = async function (doc, num, scale, opts) {
    const page = await doc.getPage(num);
    const vp = page.getViewport({ scale: scale || 1, rotation: ((page.rotate || 0) + ((opts && opts.rotate) || 0)) % 360 });
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.floor(vp.width)); c.height = Math.max(1, Math.floor(vp.height));
    const ctx = c.getContext('2d');
    ctx.fillStyle = (opts && opts.background) || '#ffffff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    page.cleanup();
    return c;
  };

  /* Thumbnails: calls onThumb(index, dataUrl) as they render */
  PDF.thumbnails = async function (file, width, onThumb, isCancelled) {
    const doc = await PDF.open(file);
    try {
      for (let i = 1; i <= doc.numPages; i++) {
        if (isCancelled && isCancelled()) break;
        const page = await doc.getPage(i);
        const vp0 = page.getViewport({ scale: 1 });
        const c = await PDF.renderPage(doc, i, (width || 160) / vp0.width);
        onThumb(i - 1, c.toDataURL('image/jpeg', 0.8), doc.numPages);
      }
      return doc.numPages;
    } finally { doc.destroy(); }
  };

  /* ---------- PDF -> images ---------- */
  PDF.toImages = async function (file, o, progress) {
    const doc = await PDF.open(file);
    try {
      const pages = S.parsePages(o.pages, doc.numPages);
      const fmt = o.format || 'jpg';
      const mime = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[fmt];
      const out = [];
      for (let k = 0; k < pages.length; k++) {
        progress && progress(k / pages.length, 'Rendering page ' + (pages[k] + 1) + ' of ' + doc.numPages);
        const c = await PDF.renderPage(doc, pages[k] + 1, (+o.dpi || 150) / 72, { background: fmt === 'png' && o.transparent ? 'rgba(0,0,0,0)' : '#ffffff' });
        const blob = await S.canvasToBlob(c, mime, fmt === 'png' ? undefined : (+o.quality || 90) / 100);
        out.push({ blob, name: S.base(file.name) + '-page-' + (pages[k] + 1) + '.' + fmt, width: c.width, height: c.height });
        c.width = c.height = 0;
        await S.tick();
      }
      return out;
    } finally { doc.destroy(); }
  };

  /* ---------- Images -> PDF ---------- */
  PDF.fromImages = async function (files, o, progress) {
    const { PDFDocument } = await S.lib('pdflib');
    const doc = await PDFDocument.create();
    const margin = { none: 0, small: 20, medium: 36, large: 56 }[o.margin || 'none'] || 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      progress && progress(i / files.length, 'Adding ' + f.name);
      const ext = S.ext(f.name);
      let img;
      try {
        if (ext === 'jpg' || ext === 'jpeg') img = await doc.embedJpg(new Uint8Array(await S.readBuffer(f)));
        else if (ext === 'png') img = await doc.embedPng(new Uint8Array(await S.readBuffer(f)));
      } catch (e) { img = null; }
      if (!img) {
        const dec = await S.img.decode(f);
        try {
          const c = S.img.draw(dec, {});
          const lossless = ext === 'svg' || ext === 'gif' || ext === 'bmp';
          const blob = await S.canvasToBlob(c, lossless ? 'image/png' : 'image/jpeg', 0.92);
          const bytes = new Uint8Array(await blob.arrayBuffer());
          img = lossless ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
        } finally { dec.close(); }
      }
      const iw = img.width * 0.75, ih = img.height * 0.75; // px at 96 dpi -> pt
      let pw, ph;
      if (!o.pageSize || o.pageSize === 'fit') { pw = iw + margin * 2; ph = ih + margin * 2; }
      else {
        [pw, ph] = PDF.sizes[o.pageSize];
        const land = o.orientation === 'landscape' || (o.orientation === 'auto' && iw > ih);
        if (land) [pw, ph] = [ph, pw];
      }
      const page = doc.addPage([pw, ph]);
      const aw = pw - margin * 2, ah = ph - margin * 2;
      let s = Math.min(aw / iw, ah / ih);
      if (!o.fill) s = Math.min(s, 1); // never enlarge small images unless asked
      const dw = iw * s, dh = ih * s;
      page.drawImage(img, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
      await S.tick();
    }
    return pdfBlob(await doc.save());
  };

  /* ---------- Merge / split / rebuild ---------- */
  PDF.merge = async function (files, progress) {
    const { PDFDocument } = await S.lib('pdflib');
    const out = await PDFDocument.create();
    for (let i = 0; i < files.length; i++) {
      progress && progress(i / files.length, 'Merging ' + files[i].name);
      const src = await PDF.load(files[i]);
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach(p => out.addPage(p));
      await S.tick();
    }
    return pdfBlob(await out.save({ useObjectStreams: true }));
  };

  async function subset(src, indexes, rotations) {
    const { PDFDocument, degrees } = await S.lib('pdflib');
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, indexes);
    pages.forEach((p, k) => {
      const r = rotations && rotations[k];
      if (r) p.setRotation(degrees(((p.getRotation().angle || 0) + r) % 360));
      out.addPage(p);
    });
    return out;
  }

  /* list = [{ i: sourceIndex, rot: extraDegrees }] in output order */
  PDF.rebuild = async function (file, list) {
    if (!list.length) throw new Error('The result would have no pages. Keep at least one page.');
    const src = await PDF.load(file);
    const out = await subset(src, list.map(x => x.i), list.map(x => x.rot || 0));
    return pdfBlob(await out.save({ useObjectStreams: true }));
  };

  PDF.split = async function (file, o, progress) {
    const src = await PDF.load(file);
    const n = src.getPageCount();
    let groups;
    if (o.mode === 'ranges') {
      groups = S.parseGroups(o.ranges, n);
      if (!groups.length) throw new Error('Enter at least one page range, for example 1-3, 4-6.');
    } else if (o.mode === 'every') {
      const k = Math.max(1, +o.every || 1); groups = [];
      for (let i = 0; i < n; i += k) groups.push(Array.from({ length: Math.min(k, n - i) }, (_, j) => i + j));
    } else {
      groups = Array.from({ length: n }, (_, i) => [i]);
    }
    if (n === 1 && o.mode !== 'ranges') throw new Error('This PDF has only one page, so there is nothing to split.');
    const out = [];
    for (let g = 0; g < groups.length; g++) {
      progress && progress(g / groups.length, 'Creating part ' + (g + 1) + ' of ' + groups.length);
      const d = await subset(src, groups[g]);
      const label = groups[g].length === 1 ? 'page-' + (groups[g][0] + 1) : 'pages-' + (groups[g][0] + 1) + '-' + (groups[g][groups[g].length - 1] + 1);
      out.push({ blob: pdfBlob(await d.save({ useObjectStreams: true })), name: S.base(file.name) + '-' + label + '.pdf' });
      await S.tick();
    }
    return out;
  };

  /* ---------- Security ---------- */
  PDF.protect = async function (file, o) {
    if (!o.userPassword) throw new Error('Enter a password to protect the PDF.');
    if (o.userPassword !== o.confirmPassword) throw new Error('The passwords do not match.');
    const doc = await PDF.load(file);
    doc.encrypt({
      userPassword: o.userPassword,
      ownerPassword: o.ownerPassword || o.userPassword + '#' + S.uid() + S.uid(),
      permissions: {
        printing: o.allowPrint ? 'highResolution' : false,
        modifying: !!o.allowModify, copying: !!o.allowCopy, annotating: !!o.allowModify,
        fillingForms: true, contentAccessibility: true, documentAssembly: !!o.allowModify
      }
    });
    return pdfBlob(await doc.save({ useObjectStreams: false }));
  };

  PDF.unlock = async function (file, o) {
    // Verify the password with pdf.js first: it reports wrong passwords reliably.
    const pdfjsLib = await S.lib('pdfjs');
    const data = new Uint8Array(await S.readBuffer(file));
    let encrypted = true;
    try {
      const d = await pdfjsLib.getDocument({ data: data.slice(), isEvalSupported: false }).promise;
      d.destroy(); encrypted = false;
    } catch (e) {
      if (!(e && e.name === 'PasswordException')) throw new Error(S.friendlyError(e, file));
    }
    if (encrypted) {
      if (!o.password) throw new Error('Enter the password for “' + file.name + '”.');
      try {
        const d = await pdfjsLib.getDocument({ data: data.slice(), password: o.password, isEvalSupported: false }).promise;
        d.destroy();
      } catch (e) {
        if (e && e.name === 'PasswordException') throw new Error('The password for “' + file.name + '” is incorrect.');
        throw new Error(S.friendlyError(e, file));
      }
    }
    const { PDFDocument } = await S.lib('pdflib');
    const src = await PDFDocument.load(data, { ignoreEncryption: true, password: o.password || '', updateMetadata: false });
    // Copy pages into a fresh, unencrypted document.
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach(p => out.addPage(p));
    try { const t = src.getTitle(); if (t) out.setTitle(t); } catch (e) { /* ignore */ }
    return { blob: pdfBlob(await out.save({ useObjectStreams: true })), wasEncrypted: encrypted };
  };

  /* ---------- Stamping helpers ---------- */
  function hexToRgb(hex, rgb) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '#000000');
    const n = parseInt(m ? m[1] : '000000', 16);
    return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  }
  function safeText(font, s) {
    let out = '';
    for (const ch of String(s)) {
      try { font.encodeText(ch); out += ch; } catch (e) { out += '?'; }
    }
    return out;
  }
  PDF.safeText = safeText;

  PDF.pageNumbers = async function (file, o) {
    const { StandardFonts, rgb } = await S.lib('pdflib');
    const doc = await PDF.load(file);
    const font = await doc.embedFont(o.bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica);
    const pages = doc.getPages(), total = pages.length;
    const start = Math.max(0, (+o.from || 1) - 1);
    const size = +o.size || 11, m = +o.margin || 28;
    const color = hexToRgb(o.color, rgb);
    const first = +o.startAt || 1;
    pages.forEach((p, i) => {
      if (i < start) return;
      const n = first + i - start, count = first + total - 1 - start;
      const label = safeText(font, (o.format || '{n}').replace('{n}', n).replace('{total}', count));
      const { width, height } = p.getSize();
      const tw = font.widthOfTextAtSize(label, size);
      const pos = o.position || 'bottom-center';
      const x = pos.endsWith('left') ? m : pos.endsWith('right') ? width - m - tw : (width - tw) / 2;
      const y = pos.startsWith('top') ? height - m - size : m;
      p.drawText(label, { x, y, size, font, color });
    });
    return pdfBlob(await doc.save({ useObjectStreams: true }));
  };

  PDF.watermark = async function (file, o) {
    const { StandardFonts, rgb, degrees } = await S.lib('pdflib');
    const doc = await PDF.load(file);
    let font, img, text;
    if (o.type === 'image') {
      if (!o.imageFile) throw new Error('Choose an image to use as the watermark.');
      const f = o.imageFile, ext = S.ext(f.name);
      const bytes = new Uint8Array(await S.readBuffer(f));
      img = ext === 'png' ? await doc.embedPng(bytes) : (ext === 'jpg' || ext === 'jpeg') ? await doc.embedJpg(bytes) : null;
      if (!img) {
        const dec = await S.img.decode(f);
        const c = S.img.draw(dec, {}); dec.close();
        img = await doc.embedPng(new Uint8Array(await (await S.canvasToBlob(c, 'image/png')).arrayBuffer()));
      }
    } else {
      if (!String(o.text || '').trim()) throw new Error('Enter the watermark text.');
      font = await doc.embedFont(StandardFonts.HelveticaBold);
      text = safeText(font, o.text);
    }
    const opacity = Math.min(1, Math.max(0.03, (+o.opacity || 25) / 100));
    const angle = +o.angle || 0;
    const color = hexToRgb(o.color, rgb);
    for (const p of doc.getPages()) {
      const { width, height } = p.getSize();
      const stamp = (cx, cy, scaleK) => {
        const rad = angle * Math.PI / 180;
        if (img) {
          const w = Math.min(width, height) * (+o.imageScale || 40) / 100 * (scaleK || 1);
          const h = w * img.height / img.width;
          // rotate around centre: compute bottom-left origin
          const x = cx - (w / 2) * Math.cos(rad) + (h / 2) * Math.sin(rad);
          const y = cy - (w / 2) * Math.sin(rad) - (h / 2) * Math.cos(rad);
          p.drawImage(img, { x, y, width: w, height: h, opacity, rotate: degrees(angle) });
        } else {
          const size = (+o.size || 48) * (scaleK || 1);
          const tw = font.widthOfTextAtSize(text, size), th = size * 0.7;
          const x = cx - (tw / 2) * Math.cos(rad) + (th / 2) * Math.sin(rad);
          const y = cy - (tw / 2) * Math.sin(rad) - (th / 2) * Math.cos(rad);
          p.drawText(text, { x, y, size, font, color, opacity, rotate: degrees(angle) });
        }
      };
      if (o.layout === 'tile') {
        const stepX = width / 2.2, stepY = height / 3.2;
        for (let y = stepY / 2; y < height + stepY / 2; y += stepY)
          for (let x = stepX / 2; x < width + stepX / 2; x += stepX) stamp(x, y, 0.55);
      } else stamp(width / 2, height / 2);
    }
    return pdfBlob(await doc.save({ useObjectStreams: true }));
  };

  /* ---------- Compression ---------- */
  PDF.levels = {
    basic: { label: 'Basic', maxSide: 0, quality: 0, note: 'Lossless. Rewrites the file structure and compresses uncompressed data. Quality and text are unchanged; savings are usually small.' },
    balanced: { label: 'Balanced', maxSide: 1800, quality: 0.72, note: 'Recompresses photos and large images. Text stays sharp and selectable. Recommended for most files.' },
    strong: { label: 'Strong', maxSide: 1200, quality: 0.5, note: 'Smaller images with visible softening on close zoom. Text stays selectable.' },
    maximum: { label: 'Maximum', raster: 110, quality: 0.6, note: 'Turns every page into an image. Smallest size for scanned documents, but text is no longer selectable or searchable.' }
  };

  PDF.compress = async function (file, level, progress) {
    const L = PDF.levels[level] || PDF.levels.balanced;
    if (L.raster) return compressRaster(file, L, progress);
    const PDFLib = await S.lib('pdflib');
    const pako = await S.lib('pako');
    const { PDFName, PDFRawStream, PDFNumber } = PDFLib;
    const doc = await PDF.load(file);
    const ctx = doc.context;
    const N = n => PDFName.of(n);
    const objs = ctx.enumerateIndirectObjects();
    let imagesDone = 0, imagesSeen = 0;
    for (let k = 0; k < objs.length; k++) {
      const [ref, obj] = objs[k];
      if (!(obj instanceof PDFRawStream)) continue;
      const dict = obj.dict;
      const filter = dict.get(N('Filter'));
      const isImage = dict.get(N('Subtype')) === N('Image');
      if (!isImage) {
        // Lossless: deflate streams that are stored uncompressed.
        if (!filter && obj.contents.length > 200 && dict.get(N('Type')) !== N('XRef') && dict.get(N('Type')) !== N('Metadata')) {
          const z = pako.deflate(obj.contents);
          if (z.length < obj.contents.length * 0.9) {
            dict.set(N('Filter'), N('FlateDecode'));
            dict.set(N('Length'), PDFNumber.of(z.length));
            ctx.assign(ref, PDFRawStream.of(dict, z));
          }
        }
        continue;
      }
      if (!L.maxSide) continue;
      imagesSeen++;
      if (k % 4 === 0) { progress && progress(k / objs.length, 'Optimising images (' + imagesSeen + ')'); await S.tick(); }
      try {
        const res = await recompressImage(obj, dict, L, PDFLib, pako);
        if (res) {
          ['Filter', 'DecodeParms', 'Decode'].forEach(x => dict.delete(N(x)));
          dict.set(N('Filter'), N('DCTDecode'));
          dict.set(N('Width'), PDFNumber.of(res.w));
          dict.set(N('Height'), PDFNumber.of(res.h));
          dict.set(N('ColorSpace'), N('DeviceRGB'));
          dict.set(N('BitsPerComponent'), PDFNumber.of(8));
          dict.set(N('Length'), PDFNumber.of(res.bytes.length));
          ctx.assign(ref, PDFRawStream.of(dict, res.bytes));
          imagesDone++;
        }
      } catch (e) { /* leave this image untouched */ }
    }
    progress && progress(0.95, 'Saving');
    const bytes = await doc.save({ useObjectStreams: true });
    return { blob: pdfBlob(bytes), imagesSeen, imagesDone };
  };

  async function recompressImage(obj, dict, L, PDFLib, pako) {
    const { PDFName, PDFArray, PDFNumber } = PDFLib;
    const N = n => PDFName.of(n);
    if (dict.get(N('ImageMask')) || dict.get(N('Decode'))) return null;
    let filter = dict.get(N('Filter'));
    if (filter instanceof PDFArray) { if (filter.size() !== 1) return null; filter = filter.get(0); }
    const w = (dict.get(N('Width')) || {}).asNumber ? dict.get(N('Width')).asNumber() : 0;
    const h = (dict.get(N('Height')) || {}).asNumber ? dict.get(N('Height')).asNumber() : 0;
    if (!w || !h || w * h < 40000) return null; // skip tiny images
    const bpc = dict.get(N('BitsPerComponent'));
    if (bpc && bpc.asNumber && bpc.asNumber() !== 8) return null;
    let cs = dict.get(N('ColorSpace'));
    let comps = 0;
    const resolve = v => (v instanceof PDFLib.PDFRef) ? dict.context.lookup(v) : v;
    cs = resolve(cs);
    if (cs === N('DeviceRGB')) comps = 3;
    else if (cs === N('DeviceGray')) comps = 1;
    else if (cs instanceof PDFArray && cs.get(0) === N('ICCBased')) {
      const icc = resolve(cs.get(1));
      const nObj = icc && icc.dict ? icc.dict.get(N('N')) : null;
      comps = nObj && nObj.asNumber ? nObj.asNumber() : 0;
      if (comps !== 1 && comps !== 3) return null;
    } else return null;

    let source;
    if (filter === N('DCTDecode')) {
      source = await createImageBitmap(new Blob([obj.contents], { type: 'image/jpeg' }));
    } else if (filter === N('FlateDecode')) {
      const parms = resolve(dict.get(N('DecodeParms')));
      if (parms && parms.get && parms.get(N('Predictor')) && parms.get(N('Predictor')).asNumber() > 1) return null;
      const raw = pako.inflate(obj.contents);
      if (raw.length < w * h * comps) return null;
      const id = new ImageData(w, h);
      const d = id.data;
      for (let i = 0, j = 0; i < w * h; i++, j += comps) {
        const o = i * 4;
        if (comps === 3) { d[o] = raw[j]; d[o + 1] = raw[j + 1]; d[o + 2] = raw[j + 2]; }
        else { d[o] = d[o + 1] = d[o + 2] = raw[j]; }
        d[o + 3] = 255;
      }
      source = await createImageBitmap(id);
    } else return null;

    const s = Math.min(1, L.maxSide / Math.max(w, h));
    const nw = Math.max(1, Math.round(w * s)), nh = Math.max(1, Math.round(h * s));
    const c = document.createElement('canvas'); c.width = nw; c.height = nh;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, nw, nh);
    g.imageSmoothingQuality = 'high';
    g.drawImage(source, 0, 0, nw, nh);
    source.close && source.close();
    const blob = await S.canvasToBlob(c, 'image/jpeg', L.quality);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.length >= obj.contents.length * 0.92) return null; // not worth it
    return { bytes, w: nw, h: nh };
  }

  async function compressRaster(file, L, progress) {
    const { PDFDocument } = await S.lib('pdflib');
    const src = await PDF.open(file);
    const out = await PDFDocument.create();
    try {
      for (let i = 1; i <= src.numPages; i++) {
        progress && progress((i - 1) / src.numPages, 'Rasterising page ' + i + ' of ' + src.numPages);
        const page = await src.getPage(i);
        const vp = page.getViewport({ scale: 1, rotation: page.rotate });
        const c = await PDF.renderPage(src, i, L.raster / 72);
        const blob = await S.canvasToBlob(c, 'image/jpeg', L.quality);
        const img = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
        const p = out.addPage([vp.width, vp.height]);
        p.drawImage(img, { x: 0, y: 0, width: vp.width, height: vp.height });
        c.width = c.height = 0;
        await S.tick();
      }
    } finally { src.destroy(); }
    return { blob: pdfBlob(await out.save({ useObjectStreams: true })), rasterised: true };
  }

  /* Text content with positions, for PDF -> DOCX */
  PDF.textPages = async function (file, progress) {
    const doc = await PDF.open(file);
    const pages = [];
    try {
      for (let i = 1; i <= doc.numPages; i++) {
        progress && progress((i - 1) / doc.numPages * 0.5, 'Reading page ' + i);
        const page = await doc.getPage(i);
        const vp = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        pages.push({ num: i, width: vp.width, height: vp.height, items: tc.items.filter(it => 'str' in it), styles: tc.styles });
      }
      return { pages, doc };
    } catch (e) { doc.destroy(); throw e; }
  };
})(window.MFV);
