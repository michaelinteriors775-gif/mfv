/* Image engine: decode, resize, rotate, encode and compress images with the Canvas API. */
(function (S) {
  'use strict';
  const IMG = S.img = {};

  IMG.mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

  function loadFromUrl(url) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('The image could not be decoded.'));
      im.src = url;
    });
  }

  /* SVGs without intrinsic size render at 150px or 0; give them a sensible size from viewBox. */
  async function prepareSvg(file) {
    let text = await S.readText(file);
    if (!/<svg[\s>]/i.test(text)) throw new Error('“' + file.name + '” is not a valid SVG file.');
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const svg = doc.documentElement;
    if (!svg || svg.nodeName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) throw new Error('“' + file.name + '” is not a valid SVG file.');
    let w = parseFloat(svg.getAttribute('width')), h = parseFloat(svg.getAttribute('height'));
    const vb = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
    if ((!w || !h || /%/.test(svg.getAttribute('width') || '')) && vb.length === 4 && vb[2] > 0) {
      const scale = 1024 / Math.max(vb[2], vb[3]);
      w = Math.round(vb[2] * scale); h = Math.round(vb[3] * scale);
    }
    if (!w || !h) { w = 1024; h = 1024; }
    svg.setAttribute('width', w); svg.setAttribute('height', h);
    if (!svg.getAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    text = new XMLSerializer().serializeToString(svg);
    return new Blob([text], { type: 'image/svg+xml' });
  }

  /* Returns { source (drawable), width, height, close() } */
  IMG.decode = async function (file) {
    const ext = S.ext(file.name);
    let blob = file;
    if (ext === 'heic' || ext === 'heif' || /hei[cf]/.test(file.type)) {
      const heic2any = await S.lib('heic2any');
      try {
        const out = await heic2any({ blob: file, toType: 'image/png' });
        blob = Array.isArray(out) ? out[0] : out;
      } catch (e) {
        throw new Error('“' + file.name + '” could not be decoded. Some HEIC variants (for example, Live Photos or 10-bit images) are not supported in the browser.');
      }
    } else if (ext === 'svg' || file.type === 'image/svg+xml') {
      blob = await prepareSvg(file);
    }
    const url = URL.createObjectURL(blob);
    try {
      const im = await loadFromUrl(url);
      const width = im.naturalWidth || im.width, height = im.naturalHeight || im.height;
      if (!width || !height) throw new Error('The image could not be decoded.');
      return { source: im, width, height, close: () => URL.revokeObjectURL(url) };
    } catch (e) {
      URL.revokeObjectURL(url);
      throw new Error('“' + file.name + '” could not be decoded. It may be damaged or in a format your browser does not support.');
    }
  };

  IMG.targetSize = function (w, h, o) {
    o = o || {};
    let tw = +o.width || 0, th = +o.height || 0;
    if (o.maxSide && Math.max(w, h) > o.maxSide) {
      const s = o.maxSide / Math.max(w, h); return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
    }
    if (o.scale && o.scale !== 100) return [Math.max(1, Math.round(w * o.scale / 100)), Math.max(1, Math.round(h * o.scale / 100))];
    if (!tw && !th) return [w, h];
    if (o.keepAspect !== false) {
      if (tw && th) { const s = Math.min(tw / w, th / h); return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))]; }
      if (tw) return [tw, Math.max(1, Math.round(h * tw / w))];
      return [Math.max(1, Math.round(w * th / h)), th];
    }
    return [tw || w, th || h];
  };

  const MAX_PIXELS = 16384 * 16384 * 0.25;
  /* Draw decoded image onto a canvas with optional resize, rotation, flip and background. */
  IMG.draw = function (dec, o) {
    o = o || {};
    let [w, h] = IMG.targetSize(dec.width, dec.height, o);
    if (w * h > MAX_PIXELS) throw new Error('The output dimensions (' + w + '×' + h + ') are too large for the browser. Choose smaller dimensions.');
    const rot = ((+o.rotate || 0) % 360 + 360) % 360;
    const swap = rot === 90 || rot === 270;
    const c = document.createElement('canvas');
    c.width = swap ? h : w; c.height = swap ? w : h;
    const ctx = c.getContext('2d');
    if (o.background) { ctx.fillStyle = o.background; ctx.fillRect(0, 0, c.width, c.height); }
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.translate(c.width / 2, c.height / 2);
    if (rot) ctx.rotate(rot * Math.PI / 180);
    ctx.scale(o.flipH ? -1 : 1, o.flipV ? -1 : 1);
    ctx.drawImage(dec.source, -w / 2, -h / 2, w, h);
    return c;
  };

  /* Convert one file to the target format. Returns { blob, name, width, height } */
  IMG.convert = async function (file, fmt, o) {
    o = o || {};
    if (fmt === 'webp' && !S.supportsWebP()) throw new Error('Your browser cannot create WEBP images. Try the latest Chrome, Edge or Firefox.');
    const dec = await IMG.decode(file);
    try {
      const bg = fmt === 'jpg' || fmt === 'jpeg' ? (o.background || '#ffffff') : (o.fillBackground ? o.background : null);
      const c = IMG.draw(dec, Object.assign({}, o, { background: bg }));
      const q = fmt === 'png' ? undefined : Math.min(1, Math.max(0.05, (+o.quality || 90) / 100));
      let blob = await S.canvasToBlob(c, IMG.mime[fmt], q);
      if (fmt === 'png' && o.pngColors && o.pngColors < 256) blob = await IMG.quantizePng(c, o.pngColors);
      return { blob, name: S.base(file.name) + '.' + (fmt === 'jpeg' ? 'jpg' : fmt), width: c.width, height: c.height };
    } finally { dec.close(); }
  };

  /* Lossy PNG compression via colour quantisation (UPNG.js). */
  IMG.quantizePng = async function (canvas, colors) {
    const UPNG = await S.lib('upng');
    const ctx = canvas.getContext('2d');
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const png = UPNG.encode([data.buffer], canvas.width, canvas.height, colors);
    return new Blob([png], { type: 'image/png' });
  };

  /* Compress keeping the format; never returns something larger than the original. */
  IMG.compress = async function (file, o) {
    const ext = S.ext(file.name);
    const fmt = ext === 'jpeg' ? 'jpg' : ext;
    if (!['jpg', 'png', 'webp'].includes(fmt)) throw new Error('“' + file.name + '” is not a JPG, PNG or WEBP image.');
    const dec = await IMG.decode(file);
    try {
      const c = IMG.draw(dec, { maxSide: +o.maxSide || 0, background: fmt === 'jpg' ? '#ffffff' : null });
      let blob;
      if (fmt === 'png') {
        blob = o.pngColors >= 256 ? await S.canvasToBlob(c, 'image/png') : await IMG.quantizePng(c, +o.pngColors || 128);
      } else {
        blob = await S.canvasToBlob(c, IMG.mime[fmt], Math.min(0.95, Math.max(0.1, (+o.quality || 70) / 100)));
      }
      const resized = c.width !== dec.width || c.height !== dec.height;
      if (blob.size >= file.size && !resized) {
        return { blob: file, name: file.name, kept: true, width: c.width, height: c.height };
      }
      return { blob, name: S.base(file.name) + (o.suffix === false ? '' : '-compressed') + '.' + fmt, width: c.width, height: c.height };
    } finally { dec.close(); }
  };

  /* Thumbnail data URL for previews */
  IMG.thumb = async function (file, size) {
    const dec = await IMG.decode(file);
    try {
      const c = IMG.draw(dec, { maxSide: size || 240 });
      return { url: c.toDataURL('image/png'), width: dec.width, height: dec.height };
    } finally { dec.close(); }
  };
})(window.MFV);
