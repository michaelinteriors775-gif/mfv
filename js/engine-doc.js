/* Document engine: HTML/DOCX/RTF/CSV/TXT -> PDF, PDF -> DOCX, DOCX text extraction, OCR. */
(function (S) {
  'use strict';
  const DOC = S.doc = {};
  const PX2PT = 0.75;

  /* ---------- Isolated render frame ---------- */
  /* Content is laid out in a sandboxed, script-free iframe so its styles cannot leak into the app. */
  function makeFrame(widthPx) {
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', 'allow-same-origin');
    f.setAttribute('aria-hidden', 'true');
    f.tabIndex = -1;
    f.style.cssText = 'position:absolute;left:-20000px;top:0;border:0;width:' + widthPx + 'px;height:1200px;background:#fff';
    document.body.appendChild(f);
    const d = f.contentDocument;
    d.open(); d.write('<!DOCTYPE html><html><head><meta charset="utf-8"></head><body></body></html>'); d.close();
    return f;
  }
  function waitImages(doc) {
    return Promise.all(Array.from(doc.images).map(im => im.complete ? 0 : new Promise(r => { im.onload = im.onerror = r; setTimeout(r, 4000); })));
  }

  /* Vertical intervals that must not be cut: text lines, images, table rows. */
  function blockedIntervals(root, originTop) {
    const out = [];
    const doc = root.ownerDocument;
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = doc.createRange();
    let n, count = 0;
    while ((n = walker.nextNode()) && count < 60000) {
      if (!n.nodeValue.trim()) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) { if (r.height > 0) { out.push([r.top - originTop, r.bottom - originTop]); count++; } }
    }
    root.querySelectorAll('img,svg,canvas,video,tr,hr,figure,pre code').forEach(e => {
      const r = e.getBoundingClientRect();
      if (r.height > 0 && r.height < 900) out.push([r.top - originTop, r.bottom - originTop]);
    });
    out.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const [a, b] of out) {
      const last = merged[merged.length - 1];
      if (last && a < last[1] - 0.5) last[1] = Math.max(last[1], b); else merged.push([a, b]);
    }
    return merged;
  }
  function forcedBreaks(root, originTop) {
    const out = [];
    root.querySelectorAll('*').forEach(e => {
      const cs = e.ownerDocument.defaultView.getComputedStyle(e);
      if (cs.breakBefore === 'page' || cs.pageBreakBefore === 'always') out.push(e.getBoundingClientRect().top - originTop);
      if (cs.breakAfter === 'page' || cs.pageBreakAfter === 'always') out.push(e.getBoundingClientRect().bottom - originTop);
    });
    return out.filter(y => y > 2).sort((a, b) => a - b);
  }
  function paginate(total, pageH, intervals, breaks) {
    const slices = [];
    let top = 0, guard = 0;
    while (top < total - 1 && guard++ < 5000) {
      let limit = top + pageH;
      const fb = breaks.find(y => y > top + 4 && y < limit);
      if (fb) { slices.push([top, fb]); top = fb; continue; }
      if (limit >= total) { slices.push([top, total]); break; }
      let cut = limit;
      for (const [a, b] of intervals) { if (a < cut && b > cut) { cut = a; break; } if (a >= cut) break; }
      if (cut - top < pageH * 0.3) cut = limit;
      slices.push([top, cut]); top = cut;
    }
    return slices;
  }

  /* Render regions of the frame document into a PDF.
     region: { el, top, bottom, left, width (px), pageW, pageH (pt), marginTop, marginLeft (pt), contentH (px), breaks } */
  async function regionsToPdf(frame, regions, o, progress) {
    const [html2canvas, { PDFDocument }] = await Promise.all([S.lib('html2canvas'), S.lib('pdflib')]);
    const pdf = await PDFDocument.create();
    const scale = o.scale || 2;
    const win = frame.contentWindow;
    const jobs = [];
    for (const r of regions) {
      const intervals = blockedIntervals(r.el, r.top);
      const slices = paginate(r.bottom - r.top, r.contentH, intervals, r.breaks || []);
      slices.forEach(s => jobs.push({ r, s }));
    }
    if (jobs.length > 400) throw new Error('This document is too long to convert in the browser (more than 400 pages).');
    for (let k = 0; k < jobs.length; k++) {
      const { r, s } = jobs[k];
      progress && progress(0.15 + 0.85 * k / jobs.length, 'Rendering page ' + (k + 1) + ' of ' + jobs.length);
      const h = Math.max(1, Math.ceil(s[1] - s[0]));
      const canvas = await html2canvas(r.el.ownerDocument.body, {
        scale, backgroundColor: '#ffffff', logging: false, useCORS: true,
        x: r.left, y: r.top + s[0], width: r.width, height: h,
        windowWidth: frame.clientWidth, windowHeight: Math.max(frame.clientHeight, 800), scrollX: 0, scrollY: 0
      });
      const blob = await S.canvasToBlob(canvas, 'image/jpeg', o.quality || 0.9);
      const img = await pdf.embedJpg(new Uint8Array(await blob.arrayBuffer()));
      const page = pdf.addPage([r.pageW, r.pageH]);
      const w = r.width * PX2PT, hh = h * PX2PT;
      page.drawImage(img, { x: r.marginLeft, y: r.pageH - r.marginTop - hh, width: w, height: hh });
      canvas.width = canvas.height = 0;
      await S.tick();
    }
    void win;
    return new Blob([await pdf.save()], { type: 'application/pdf' });
  }

  /* Generic: lay out an HTML string on a chosen paper size and paginate it. */
  DOC.htmlToPdf = async function (html, o, progress) {
    o = o || {};
    let [pw, ph] = S.pdf.sizes[o.pageSize || 'a4'];
    if (o.orientation === 'landscape') [pw, ph] = [ph, pw];
    const m = { none: 0, small: 28, normal: 54, large: 72 }[o.margin || 'normal'];
    const contentWpx = Math.round((pw - 2 * m) / PX2PT);
    const contentHpx = Math.floor((ph - 2 * m) / PX2PT);
    const frame = makeFrame(contentWpx);
    try {
      const d = frame.contentDocument;
      d.open(); d.write(html); d.close();
      const base = d.createElement('style');
      base.textContent = 'html,body{margin:0!important;padding:0!important;background:#fff;width:' + contentWpx + 'px;overflow:visible!important}' +
        'img,svg,video,canvas{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap;word-wrap:break-word}' +
        '*{-webkit-print-color-adjust:exact}' + (o.extraCss || '');
      (d.head || d.documentElement).appendChild(base);
      d.querySelectorAll('script,iframe,object,embed').forEach(e => e.remove());
      await waitImages(d);
      if (d.fonts && d.fonts.ready) await Promise.race([d.fonts.ready, S.sleep(3000)]);
      await S.sleep(60);
      const body = d.body;
      frame.style.height = '10px'; // shrink so the viewport height isn't mistaken for content
      await S.tick();
      const rect = body.getBoundingClientRect();
      const height = Math.max(body.scrollHeight, d.documentElement.scrollHeight, 1);
      frame.style.height = height + 'px';
      await S.tick();
      const region = { el: body, top: rect.top, bottom: rect.top + height, left: 0, width: contentWpx, pageW: pw, pageH: ph,
        marginTop: m, marginLeft: m, contentH: contentHpx, breaks: forcedBreaks(body, rect.top) };
      return await regionsToPdf(frame, [region], o, progress);
    } finally { frame.remove(); }
  };

  /* ---------- DOCX -> PDF (docx-preview keeps page size, margins, fonts, tables, images) ---------- */
  DOC.docxToPdf = async function (file, o, progress) {
    const docxLib = await S.lib('docxPreview');
    progress && progress(0.05, 'Reading document');
    const buf = await S.readBuffer(file);
    const frame = makeFrame(1300);
    try {
      const d = frame.contentDocument;
      const style = d.createElement('div'); const body = d.createElement('div');
      d.body.style.margin = '0'; d.body.appendChild(style); d.body.appendChild(body);
      try {
        await docxLib.renderAsync(buf, body, style, {
          inWrapper: false, ignoreWidth: false, ignoreHeight: false, ignoreFonts: false, breakPages: true,
          ignoreLastRenderedPageBreak: true, renderHeaders: true, renderFooters: true, renderFootnotes: true,
          renderEndnotes: true, useBase64URL: true, experimental: true
        });
      } catch (e) { throw new Error('“' + file.name + '” could not be read as a Word document. It may be damaged, password-protected or in the older .doc format.'); }
      const extra = d.createElement('style');
      extra.textContent = 'body{background:#fff}section.docx{box-shadow:none!important;margin:0 0 40px 0!important}';
      d.head.appendChild(extra);
      await waitImages(d);
      if (d.fonts && d.fonts.ready) await Promise.race([d.fonts.ready, S.sleep(3000)]);
      await S.sleep(80);
      frame.style.height = d.documentElement.scrollHeight + 'px';
      await S.tick();
      const sections = Array.from(body.querySelectorAll('section.docx'));
      if (!sections.length) throw new Error('No content was found in “' + file.name + '”.');
      const win = frame.contentWindow;
      const regions = sections.map(sec => {
        const cs = win.getComputedStyle(sec);
        const r = sec.getBoundingClientRect();
        const padT = parseFloat(cs.paddingTop) || 0, padB = parseFloat(cs.paddingBottom) || 0;
        // Computed style is always in px (inline styles may use mm or pt).
        const pageHpx = parseFloat(cs.minHeight) || parseFloat(cs.height) || r.width * 1.4142;
        // Content area: skip the section's top/bottom padding (page margins); keep full width.
        return {
          el: sec, top: r.top + padT, bottom: r.bottom - padB, left: r.left, width: r.width,
          pageW: r.width * PX2PT, pageH: pageHpx * PX2PT, marginTop: padT * PX2PT, marginLeft: 0,
          contentH: Math.max(200, pageHpx - padT - padB), breaks: []
        };
      });
      return await regionsToPdf(frame, regions, o, progress);
    } finally { frame.remove(); }
  };

  /* ---------- Plain text -> PDF (real, selectable text) ---------- */
  DOC.textToPdf = async function (text, o, progress) {
    text = String(text).replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
    // Standard PDF fonts only cover Western European characters: switch to the layout renderer otherwise.
    if (/[^\u0000-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac]/.test(text)) {
      const html = '<html><body><pre style="font:' + (o.fontSize || 11) + 'pt/1.45 ' + (o.font === 'mono' ? 'Consolas,monospace' : o.font === 'serif' ? 'Georgia,serif' : 'Arial,sans-serif') + ';white-space:pre-wrap;margin:0">' + S.esc(text) + '</pre></body></html>';
      const blob = await DOC.htmlToPdf(html, o, progress);
      blob.note = 'This text contains characters outside the standard PDF fonts, so pages were rendered as images to keep every character.';
      return blob;
    }
    const { PDFDocument, StandardFonts, rgb } = await S.lib('pdflib');
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(o.font === 'mono' ? StandardFonts.Courier : o.font === 'serif' ? StandardFonts.TimesRoman : StandardFonts.Helvetica);
    const size = +o.fontSize || 11, lh = size * 1.45;
    let [pw, ph] = S.pdf.sizes[o.pageSize || 'a4'];
    if (o.orientation === 'landscape') [pw, ph] = [ph, pw];
    const m = { none: 18, small: 28, normal: 54, large: 72 }[o.margin || 'normal'];
    const maxW = pw - 2 * m;
    const lines = [];
    const fit = s => font.widthOfTextAtSize(s, size) <= maxW;
    for (const para of text.split('\n')) {
      if (!para) { lines.push(''); continue; }
      const words = para.split(/(\s+)/);
      let cur = '';
      for (const w of words) {
        if (fit(cur + w)) { cur += w; continue; }
        if (cur.trim()) lines.push(cur.replace(/\s+$/, ''));
        cur = w.replace(/^\s+/, '');
        while (!fit(cur) && cur.length > 1) { // very long word: hard-break
          let k = cur.length; while (k > 1 && !fit(cur.slice(0, k))) k--;
          lines.push(cur.slice(0, k)); cur = cur.slice(k);
        }
      }
      lines.push(cur);
    }
    let page = null, y = 0;
    const color = rgb(0.1, 0.1, 0.12);
    for (let i = 0; i < lines.length; i++) {
      if (!page || y < m + size) { page = pdf.addPage([pw, ph]); y = ph - m - size; }
      if (lines[i]) page.drawText(PDFsafe(font, lines[i]), { x: m, y, size, font, color });
      y -= lh;
      if (i % 500 === 0) { progress && progress(i / lines.length, 'Laying out text'); await S.tick(); }
    }
    if (!pdf.getPageCount()) pdf.addPage([pw, ph]);
    return new Blob([await pdf.save()], { type: 'application/pdf' });
  };
  const PDFsafe = (font, s) => S.pdf.safeText(font, s);

  /* ---------- RTF -> HTML (paragraphs, bold, italic, underline, size, colour, alignment) ---------- */
  DOC.rtfToHtml = function (rtf) {
    if (!/^\s*\{\\rtf/.test(rtf)) throw new Error('This file is not a valid RTF document.');
    const SKIP = /^(fonttbl|colortbl|stylesheet|info|pict|header|headerl|headerr|headerf|footer|footerl|footerr|footerf|object|themedata|colorschememapping|latentstyles|datastore|xmlnstbl|listtable|listoverridetable|rsidtbl|generator|filetbl|revtbl|pgdsctbl|fldinst|bkmkstart|bkmkend)$/;
    const colors = [];
    const ct = /\{\\colortbl\s*;?([^}]*)\}/.exec(rtf);
    if (ct) ct[1].split(';').forEach(c => {
      const r = /\\red(\d+)/.exec(c), g = /\\green(\d+)/.exec(c), b = /\\blue(\d+)/.exec(c);
      colors.push(r ? 'rgb(' + r[1] + ',' + (g ? g[1] : 0) + ',' + (b ? b[1] : 0) + ')' : null);
    });
    if (ct && colors.length && colors[0] === null) { /* index 0 = auto */ } else colors.unshift(null);
    const stack = []; let st = { b: 0, i: 0, u: 0, fs: 24, cf: 0, skip: false, uc: 1, align: 'left' };
    const paras = []; let runs = []; let buf = ''; let pAlign = 'left';
    const flushRun = () => { if (buf) { runs.push({ t: buf, b: st.b, i: st.i, u: st.u, fs: st.fs, cf: st.cf }); buf = ''; } };
    const flushPara = () => { flushRun(); paras.push({ runs, align: pAlign }); runs = []; };
    let i = 0, skipChars = 0;
    const len = rtf.length;
    while (i < len) {
      const ch = rtf[i];
      if (ch === '{') { flushRun(); stack.push(Object.assign({}, st)); i++; if (rtf.startsWith('\\*', i)) { st.skip = true; } continue; }
      if (ch === '}') { flushRun(); st = stack.pop() || st; i++; continue; }
      if (ch === '\\') {
        const m = /^\\([a-zA-Z]+)(-?\d+)? ?|^\\'([0-9a-fA-F]{2})|^\\(.)/.exec(rtf.slice(i, i + 40));
        if (!m) { i++; continue; }
        i += m[0].length;
        if (m[3]) { if (skipChars > 0) { skipChars--; continue; } if (!st.skip) buf += new TextDecoder('windows-1252').decode(new Uint8Array([parseInt(m[3], 16)])); continue; }
        if (m[4]) { if (!st.skip) { if (m[4] === '~') buf += '\u00a0'; else if (m[4] === '-' ) {} else if (m[4] === '_') buf += '-'; else if ('\\{}'.includes(m[4])) buf += m[4]; else if (m[4] === '\n' || m[4] === '\r') { if (!st.skip) flushPara(); } } continue; }
        const w = m[1], p = m[2] !== undefined ? +m[2] : null;
        if (SKIP.test(w)) { st.skip = true; continue; }
        if (st.skip) continue;
        switch (w) {
          case 'par': case 'sect': flushPara(); break;
          case 'page': flushPara(); paras.push({ pageBreak: true }); break;
          case 'line': buf += '\n'; break;
          case 'tab': buf += '\t'; break;
          case 'cell': buf += '\t'; break;
          case 'row': flushPara(); break;
          case 'b': flushRun(); st.b = p === 0 ? 0 : 1; break;
          case 'i': flushRun(); st.i = p === 0 ? 0 : 1; break;
          case 'ul': flushRun(); st.u = p === 0 ? 0 : 1; break;
          case 'ulnone': flushRun(); st.u = 0; break;
          case 'fs': flushRun(); st.fs = p || 24; break;
          case 'cf': flushRun(); st.cf = p || 0; break;
          case 'plain': flushRun(); st.b = st.i = st.u = 0; st.fs = 24; st.cf = 0; break;
          case 'pard': pAlign = 'left'; break;
          case 'qc': pAlign = 'center'; break;
          case 'qr': pAlign = 'right'; break;
          case 'qj': pAlign = 'justify'; break;
          case 'ql': pAlign = 'left'; break;
          case 'uc': st.uc = p || 0; break;
          case 'u': { let c = p < 0 ? p + 65536 : p; buf += String.fromCharCode(c); skipChars = st.uc; break; }
          case 'emdash': buf += '—'; break; case 'endash': buf += '–'; break;
          case 'lquote': buf += '‘'; break; case 'rquote': buf += '’'; break;
          case 'ldblquote': buf += '“'; break; case 'rdblquote': buf += '”'; break;
          case 'bullet': buf += '•'; break;
          default: break;
        }
        continue;
      }
      if (ch === '\r' || ch === '\n') { i++; continue; }
      if (skipChars > 0) { skipChars--; i++; continue; }
      if (!st.skip) buf += ch;
      i++;
    }
    flushPara();
    while (paras.length && paras[paras.length - 1].runs && !paras[paras.length - 1].runs.length) paras.pop();
    const body = paras.map(p => {
      if (p.pageBreak) return '<div style="break-after:page"></div>';
      const inner = p.runs.map(r => {
        let s = S.esc(r.t).replace(/\n/g, '<br>').replace(/\t/g, '<span style="display:inline-block;width:2.5em"></span>');
        const css = 'font-size:' + (r.fs / 2) + 'pt;' + (r.cf && colors[r.cf] ? 'color:' + colors[r.cf] + ';' : '');
        if (r.b) s = '<b>' + s + '</b>'; if (r.i) s = '<i>' + s + '</i>'; if (r.u) s = '<u>' + s + '</u>';
        return '<span style="' + css + '">' + s + '</span>';
      }).join('');
      return '<p style="margin:0 0 6pt;text-align:' + p.align + '">' + (inner || '&nbsp;') + '</p>';
    }).join('\n');
    return '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:"Times New Roman",Times,serif;font-size:12pt;line-height:1.35;color:#111}</style></head><body>' + body + '</body></html>';
  };

  /* ---------- CSV ---------- */
  DOC.parseCsv = function (text) {
    text = text.replace(/^\ufeff/, '');
    const first = text.split(/\r?\n/, 1)[0] || '';
    const counts = [',', ';', '\t', '|'].map(d => [d, first.split(d).length]);
    const delim = counts.sort((a, b) => b[1] - a[1])[0][0];
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === delim) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(c => c.trim() !== ''));
  };
  DOC.csvToHtml = function (rows, o) {
    if (!rows.length) throw new Error('The CSV file is empty.');
    const cols = Math.max(...rows.map(r => r.length));
    const head = o.header !== false ? rows[0] : null;
    const body = head ? rows.slice(1) : rows;
    const fs = cols > 12 ? 7 : cols > 8 ? 8 : 9.5;
    const cell = (v, tag) => '<' + tag + (/^-?[\d.,]+%?$/.test(v.trim()) ? ' class="n"' : '') + '>' + S.esc(v) + '</' + tag + '>';
    return '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' +
      'body{font-family:Arial,Helvetica,sans-serif;font-size:' + fs + 'pt;color:#111}' +
      'h1{font-size:13pt;margin:0 0 10pt}table{border-collapse:collapse;width:100%;table-layout:auto}' +
      'th,td{border:1px solid #cfd4dc;padding:4px 6px;text-align:left;vertical-align:top;word-break:break-word}' +
      'th{background:#eef1f5;font-weight:700}tr:nth-child(even) td{background:#f8f9fb}.n{text-align:right}' +
      '</style></head><body>' + (o.title ? '<h1>' + S.esc(o.title) + '</h1>' : '') + '<table>' +
      (head ? '<thead><tr>' + Array.from({ length: cols }, (_, i) => cell(head[i] || '', 'th')).join('') + '</tr></thead>' : '') +
      '<tbody>' + body.map(r => '<tr>' + Array.from({ length: cols }, (_, i) => cell(r[i] || '', 'td')).join('') + '</tr>').join('') +
      '</tbody></table></body></html>';
  };

  /* ---------- Minimal DOCX writer ---------- */
  const xmlEsc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  /* blocks: {type:'p', runs:[{text,bold,italic,size(pt)}], align, heading} | {type:'image', bytes, w, h (pt)} | {type:'break'} */
  DOC.buildDocx = async function (blocks, o) {
    const JSZip = await S.lib('jszip');
    const zip = new JSZip();
    const pw = Math.round((o.pageW || 595.28) * 20), ph = Math.round((o.pageH || 841.89) * 20);
    const mar = Math.round((o.margin == null ? 54 : o.margin) * 20);
    const media = [];
    let docPr = 1;
    const body = blocks.map(b => {
      if (b.type === 'break') return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
      if (b.type === 'image') {
        const id = 'rIdImg' + (media.length + 1);
        media.push({ id, name: 'image' + (media.length + 1) + '.jpeg', bytes: b.bytes });
        const maxW = (pw - 2 * mar) / 20, maxH = (ph - 2 * mar) / 20 - 10;
        const s = Math.min(1, maxW / b.w, maxH / b.h);
        const cx = Math.round(b.w * s * 12700), cy = Math.round(b.h * s * 12700);
        const n = docPr++;
        return '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:docPr id="' + n + '" name="Picture ' + n + '"/>' +
          '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
          '<pic:nvPicPr><pic:cNvPr id="' + n + '" name="Picture ' + n + '"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="' + id + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
          '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
      }
      const pPr = '<w:pPr>' + (b.heading ? '<w:pStyle w:val="Heading' + b.heading + '"/>' : '') + (b.align && b.align !== 'left' ? '<w:jc w:val="' + (b.align === 'justify' ? 'both' : b.align) + '"/>' : '') +
        '<w:spacing w:after="' + (b.after == null ? 120 : b.after) + '"/>' + (b.indent ? '<w:ind w:left="' + Math.round(b.indent * 20) + '"/>' : '') + '</w:pPr>';
      const runs = (b.runs || []).map(r => '<w:r><w:rPr>' + (r.bold ? '<w:b/>' : '') + (r.italic ? '<w:i/>' : '') + (r.size ? '<w:sz w:val="' + Math.round(r.size * 2) + '"/><w:szCs w:val="' + Math.round(r.size * 2) + '"/>' : '') +
        '</w:rPr>' + String(r.text).split('\n').map(t => '<w:t xml:space="preserve">' + xmlEsc(t) + '</w:t>').join('<w:br/>') + '</w:r>').join('');
      return '<w:p>' + pPr + runs + '</w:p>';
    }).join('');
    const sect = '<w:sectPr><w:pgSz w:w="' + pw + '" w:h="' + ph + '"' + (pw > ph ? ' w:orient="landscape"' : '') + '/><w:pgMar w:top="' + mar + '" w:right="' + mar + '" w:bottom="' + mar + '" w:left="' + mar + '" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>';
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>');
    zip.file('docProps/core.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>' + xmlEsc(o.title || '') + '</dc:title><dc:creator>Miko File Converter</dc:creator></cp:coreProperties>');
    zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      media.map(m => '<Relationship Id="' + m.id + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/' + m.name + '"/>').join('') + '</Relationships>');
    const hStyle = (n, sz) => '<w:style w:type="paragraph" w:styleId="Heading' + n + '"><w:name w:val="heading ' + n + '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="' + (n - 1) + '"/></w:pPr><w:rPr><w:b/><w:sz w:val="' + sz + '"/></w:rPr></w:style>';
    zip.file('word/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' + hStyle(1, 36) + hStyle(2, 30) + hStyle(3, 26) + '</w:styles>');
    zip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>' + body + sect + '</w:body></w:document>');
    media.forEach(m => zip.file('word/media/' + m.name, m.bytes));
    return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', compression: 'DEFLATE' });
  };

  /* ---------- PDF -> DOCX ---------- */
  function pageToBlocks(pg) {
    const items = pg.items.filter(it => it.str !== undefined).map(it => {
      const t = it.transform; const size = Math.hypot(t[2], t[3]) || it.height || 10;
      return { s: it.str, x: t[4], y: t[5], w: it.width, size, eol: it.hasEOL, font: it.fontName };
    }).filter(it => it.s.length || it.eol);
    // Group into lines (top to bottom, left to right)
    items.sort((a, b) => (b.y - a.y) || (a.x - b.x));
    const lines = [];
    for (const it of items) {
      if (!it.s.trim() && !it.s.length) continue;
      let line = lines.find(l => Math.abs(l.y - it.y) < Math.max(2, Math.min(l.size, it.size) * 0.45));
      if (!line) { line = { y: it.y, size: it.size, items: [] }; lines.push(line); }
      line.items.push(it); line.size = Math.max(line.size, it.size);
    }
    lines.sort((a, b) => b.y - a.y);
    lines.forEach(l => {
      l.items.sort((a, b) => a.x - b.x);
      let text = '', end = null;
      for (const it of l.items) {
        if (end !== null && it.x - end > l.size * 0.2 && !/\s$/.test(text) && !/^\s/.test(it.s)) text += it.x - end > l.size * 2.5 ? '\t' : ' ';
        text += it.s; end = it.x + it.w;
      }
      l.text = text.replace(/\s+$/, '');
      l.x0 = l.items[0].x; l.x1 = end;
    });
    const body = lines.filter(l => l.text.trim());
    if (!body.length) return [];
    const sizes = body.map(l => Math.round(l.size)).sort((a, b) => a - b);
    const median = sizes[Math.floor(sizes.length / 2)] || 11;
    const leftEdge = Math.min(...body.map(l => l.x0));
    const blocks = []; let cur = null, prev = null;
    for (const l of body) {
      const gap = prev ? prev.y - l.y : 0;
      const heading = l.size >= median * 1.6 ? 1 : l.size >= median * 1.3 ? 2 : l.size >= median * 1.12 ? 3 : 0;
      const centre = (l.x0 + l.x1) / 2;
      const align = Math.abs(centre - pg.width / 2) < pg.width * 0.04 && (l.x1 - l.x0) < pg.width * 0.65 && l.x0 - leftEdge > 20 ? 'center' : 'left';
      const startsNew = !cur || gap > Math.max(prev.size, l.size) * 1.75 || Math.abs(prev.size - l.size) > 1.2 || heading !== cur.heading || align !== cur.align || /^[•\-–▪●◦]\s|^\d+[.)]\s/.test(l.text);
      if (startsNew) {
        cur = { type: 'p', heading, align, runs: [{ text: l.text, size: Math.round(l.size * 2) / 2, bold: heading > 0 }], indent: Math.max(0, Math.round(l.x0 - leftEdge)) > 15 && align === 'left' ? Math.min(144, l.x0 - leftEdge) : 0 };
        blocks.push(cur);
      } else {
        const r = cur.runs[cur.runs.length - 1];
        r.text = /-$/.test(r.text) && /^[a-z]/.test(l.text) ? r.text.slice(0, -1) + l.text : r.text + ' ' + l.text;
      }
      prev = l;
    }
    return blocks;
  }

  DOC.pdfToDocx = async function (file, o, progress) {
    const { pages, doc } = await S.pdf.textPages(file, progress);
    const blocks = [];
    let scanned = 0, ocrd = 0, worker = null;
    try {
      for (let i = 0; i < pages.length; i++) {
        const pg = pages[i];
        progress && progress(0.5 + 0.45 * i / pages.length, 'Rebuilding page ' + (i + 1) + ' of ' + pages.length);
        let b = pageToBlocks(pg);
        const chars = pg.items.reduce((n, it) => n + it.str.trim().length, 0);
        if (chars < 15) {
          scanned++;
          const c = await S.pdf.renderPage(doc, i + 1, o.ocr ? 2.2 : 1.6);
          if (o.ocr) {
            if (!worker) {
              progress && progress(0.5 + 0.45 * i / pages.length, 'Loading text recognition (first time can take a while)');
              worker = await DOC.ocrWorker(o.lang || 'eng');
            }
            progress && progress(0.5 + 0.45 * i / pages.length, 'Recognising text on page ' + (i + 1));
            const { data } = await worker.recognize(c);
            const paras = String(data.text || '').split(/\n\s*\n/).map(t => t.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
            b = paras.map(t => ({ type: 'p', runs: [{ text: t }] }));
            if (b.length) ocrd++;
          }
          if (!b.length && o.images !== false) {
            const blob = await S.canvasToBlob(c, 'image/jpeg', 0.85);
            b = [{ type: 'image', bytes: new Uint8Array(await blob.arrayBuffer()), w: pg.width, h: pg.height }];
          }
          c.width = c.height = 0;
        }
        if (i > 0) blocks.push({ type: 'break' });
        blocks.push(...(b.length ? b : [{ type: 'p', runs: [{ text: '' }] }]));
        await S.tick();
      }
    } finally {
      doc.destroy();
      if (worker) await worker.terminate();
    }
    const first = pages[0] || { width: 595.28, height: 841.89 };
    const blob = await DOC.buildDocx(blocks, { pageW: first.width, pageH: first.height, margin: 54, title: S.base(file.name) });
    return { blob, scanned, ocrd, pages: pages.length };
  };

  /* ---------- OCR (Tesseract.js; language data is downloaded once, your file is not uploaded) ---------- */
  DOC.ocrWorker = async function (lang) {
    const Tesseract = await S.lib('tesseract');
    return Tesseract.createWorker(lang || 'eng', 1, { logger: () => {} });
  };

  /* ---------- DOCX text extraction ---------- */
  DOC.docxExtract = async function (file, format) {
    const mammoth = await S.lib('mammoth');
    const arrayBuffer = await S.readBuffer(file);
    try {
      if (format === 'html') {
        const r = await mammoth.convertToHtml({ arrayBuffer });
        return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + S.esc(S.base(file.name)) + '</title></head><body>' + r.value + '</body></html>';
      }
      if (format === 'md') { const r = await mammoth.convertToMarkdown({ arrayBuffer }); return r.value; }
      const r = await mammoth.extractRawText({ arrayBuffer });
      return r.value.replace(/\n{3,}/g, '\n\n');
    } catch (e) {
      throw new Error('“' + file.name + '” could not be read as a Word document. It may be damaged, password-protected or in the older .doc format.');
    }
  };
})(window.MFV);
