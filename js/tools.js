/* Tool registry: every tool is declared here with its accepted files, settings and run function. */
(function (S) {
  'use strict';

  S.categories = [
    { id: 'image', name: 'Image Conversion', icon: 'image', blurb: 'Switch between JPG, PNG, WEBP, HEIC, SVG, BMP and GIF with full control over quality and size.' },
    { id: 'pdf', name: 'PDF Tools', icon: 'pdf', blurb: 'Turn PDFs into images and images into PDFs, merge, split, rotate, protect and stamp pages.' },
    { id: 'doc', name: 'Document Conversion', icon: 'doc', blurb: 'Word, text, RTF, HTML and CSV to PDF, and PDF back to an editable Word file.' },
    { id: 'compress', name: 'File Compression', icon: 'compress', blurb: 'Shrink images and PDFs with clear levels, and an honest answer when a file is already lean.' },
    { id: 'util', name: 'Other Utilities', icon: 'tool', blurb: 'Resize and rotate images, read text from scans, and create or open ZIP archives.' }
  ];

  const ACC = {
    image: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg', 'heic', 'heif'],
    raster: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'],
    pdf: ['pdf']
  };

  /* ---- shared option sets ---- */
  const qualityOpt = v => ({ id: 'quality', type: 'range', label: 'Quality', min: 10, max: 100, step: 1, value: v || 90, unit: '%', help: 'Higher keeps more detail; lower makes smaller files.' });
  const dimsOpt = { id: 'dims', type: 'dims', label: 'Dimensions', help: 'Leave empty to keep the original size.' };
  const bgOpt = { id: 'background', type: 'color', label: 'Background for transparent areas', value: '#ffffff', help: 'JPG has no transparency, so transparent pixels are filled with this colour.' };
  const pageRangeOpt = { id: 'pages', type: 'text', label: 'Pages', placeholder: 'All pages (or e.g. 1-3, 5, 8-)', help: 'Leave empty to convert every page.' };
  const dpiOpt = { id: 'dpi', type: 'select', label: 'Resolution', value: '150', options: [['72', 'Screen · 72 DPI'], ['110', 'Standard · 110 DPI'], ['150', 'High · 150 DPI'], ['220', 'Very high · 220 DPI'], ['300', 'Print · 300 DPI']] };
  const paperOpts = (withFit) => [
    { id: 'pageSize', type: 'select', label: 'Page size', value: withFit ? 'a4' : 'a4', options: (withFit ? [['fit', 'Same as image']] : []).concat([['a4', 'A4 (210 × 297 mm)'], ['letter', 'US Letter (8.5 × 11 in)'], ['legal', 'US Legal (8.5 × 14 in)'], ['a3', 'A3 (297 × 420 mm)'], ['a5', 'A5 (148 × 210 mm)']]) },
    { id: 'orientation', type: 'segmented', label: 'Orientation', value: withFit ? 'auto' : 'portrait', options: (withFit ? [['auto', 'Auto']] : []).concat([['portrait', 'Portrait'], ['landscape', 'Landscape']]), show: o => o.pageSize !== 'fit' },
    { id: 'margin', type: 'segmented', label: 'Margins', value: withFit ? 'small' : 'normal', options: withFit ? [['none', 'None'], ['small', 'Small'], ['large', 'Large']] : [['small', 'Narrow'], ['normal', 'Normal'], ['large', 'Wide']] }
  ];

  const results = [];
  void results;

  /* Run fn over each file with progress split evenly; collects per-file errors without stopping the batch. */
  async function each(files, ctx, fn) {
    const out = [];
    for (let i = 0; i < files.length; i++) {
      const sub = (f, label) => ctx.progress((i + Math.min(1, f || 0)) / files.length, label || 'Processing ' + files[i].name);
      sub(0);
      try {
        const r = await fn(files[i], sub, i);
        (Array.isArray(r) ? r : [r]).forEach(x => { x.source = files[i]; out.push(x); });
      } catch (e) {
        ctx.fail(files[i], e);
      }
      await S.tick();
    }
    return out;
  }
  S.each = each;

  const imageConvert = (fmt) => async (files, o, ctx) => each(files, ctx, f => S.img.convert(f, fmt, {
    quality: o.quality, width: o.width, height: o.height, keepAspect: o.keepAspect, background: o.background
  }));

  const T = [];
  const add = t => { T.push(t); return t; };

  /* ================= IMAGE CONVERSION ================= */
  const imgPairs = [
    ['png-to-jpg', 'PNG', 'JPG', ['png'], 'jpg'],
    ['jpg-to-png', 'JPG', 'PNG', ['jpg', 'jpeg'], 'png'],
    ['webp-to-png', 'WEBP', 'PNG', ['webp'], 'png'],
    ['png-to-webp', 'PNG', 'WEBP', ['png'], 'webp'],
    ['jpg-to-webp', 'JPG', 'WEBP', ['jpg', 'jpeg'], 'webp'],
    ['webp-to-jpg', 'WEBP', 'JPG', ['webp'], 'jpg'],
    ['bmp-to-png', 'BMP', 'PNG', ['bmp'], 'png'],
    ['gif-to-png', 'GIF', 'PNG', ['gif'], 'png'],
    ['heic-to-jpg', 'HEIC', 'JPG', ['heic', 'heif'], 'jpg'],
    ['svg-to-png', 'SVG', 'PNG', ['svg'], 'png'],
    ['svg-to-jpg', 'SVG', 'JPG', ['svg'], 'jpg']
  ];
  const imgNotes = {
    'gif-to-png': 'Animated GIFs are converted using their first frame.',
    'heic-to-jpg': 'HEIC decoding runs in your browser and can take a few seconds per photo. Some variants (such as Live Photos) may not decode.',
    'svg-to-png': 'SVGs that load external fonts or images may render with fallbacks. Set a width to export at high resolution.',
    'svg-to-jpg': 'SVGs that load external fonts or images may render with fallbacks. Set a width to export at high resolution.',
    'webp-to-jpg': 'Transparent areas are filled with the background colour you choose.',
    'png-to-jpg': 'Transparent areas are filled with the background colour you choose.'
  };
  imgPairs.forEach(([id, a, b, acc, fmt]) => add({
    id, cat: 'image', icon: 'image', from: a, to: b, name: a + ' to ' + b,
    short: 'Convert ' + a + ' images to ' + b + '.',
    desc: 'Convert ' + a + ' images to ' + b + ' right in your browser. Adjust quality and size, preview the result and download one by one or all together.',
    accept: acc, multiple: true, kind: 'image',
    options: [fmt !== 'png' && qualityOpt(fmt === 'webp' ? 85 : 90), dimsOpt, fmt === 'jpg' && bgOpt].filter(Boolean),
    action: 'Convert to ' + b, note: imgNotes[id],
    run: imageConvert(fmt)
  }));
  add({
    id: 'image-converter', cat: 'image', icon: 'refresh', name: 'Image Converter', from: 'Any image', to: 'JPG · PNG · WEBP',
    short: 'Convert any image to JPG, PNG or WEBP.',
    desc: 'One converter for every common image format. Drop in a mix of JPG, PNG, WEBP, GIF, BMP, SVG or HEIC files and choose the format you need.',
    accept: ACC.image, multiple: true, kind: 'image',
    options: [
      { id: 'format', type: 'segmented', label: 'Convert to', value: 'jpg', options: [['jpg', 'JPG'], ['png', 'PNG'], ['webp', 'WEBP']] },
      Object.assign(qualityOpt(90), { show: o => o.format !== 'png' }), dimsOpt,
      Object.assign({}, bgOpt, { show: o => o.format === 'jpg' })
    ],
    action: 'Convert images',
    run: (files, o, ctx) => imageConvert(o.format)(files, o, ctx)
  });

  /* ================= PDF CONVERSION ================= */
  [['pdf-to-jpg', 'JPG', 'jpg'], ['pdf-to-png', 'PNG', 'png'], ['pdf-to-webp', 'WEBP', 'webp']].forEach(([id, B, fmt]) => add({
    id, cat: 'pdf', icon: 'pdf', from: 'PDF', to: B, name: 'PDF to ' + B, popular: fmt !== 'webp',
    short: 'Turn each PDF page into a ' + B + ' image.',
    desc: 'Save every page, or just the pages you pick, as high-quality ' + B + ' images. Download them one at a time or together in a ZIP file.',
    accept: ACC.pdf, multiple: true, kind: 'pdf',
    options: [pageRangeOpt, dpiOpt, fmt !== 'png' ? qualityOpt(fmt === 'webp' ? 85 : 90) : { id: 'transparent', type: 'check', label: 'Transparent background', value: false, help: 'Keep page areas without content transparent.' }],
    action: 'Convert to ' + B,
    run: (files, o, ctx) => each(files, ctx, (f, p) => S.pdf.toImages(f, Object.assign({}, o, { format: fmt }), p))
  }));

  const imagesToPdf = (id, name, acc, a, short) => add({
    id, cat: 'pdf', icon: 'pdf', from: a, to: 'PDF', name, popular: id === 'jpg-to-pdf' || id === 'png-to-pdf',
    short, desc: 'Combine one or more images into a clean PDF. Drag to set the order, choose page size, orientation and margins, then preview before you download.',
    accept: acc, multiple: true, reorder: true, kind: 'image',
    options: paperOpts(true).concat([
      { id: 'fill', type: 'check', label: 'Enlarge small images to fill the page', value: false },
      { id: 'separate', type: 'check', label: 'Create one PDF per image', value: false }
    ]),
    action: 'Create PDF',
    run: async (files, o, ctx) => {
      if (o.separate) return each(files, ctx, async f => ({ blob: await S.pdf.fromImages([f], o), name: S.base(f.name) + '.pdf' }));
      const blob = await S.pdf.fromImages(files, o, ctx.progress);
      return [{ blob, name: (files.length === 1 ? S.base(files[0].name) : 'images') + '.pdf' }];
    }
  });
  imagesToPdf('jpg-to-pdf', 'JPG to PDF', ['jpg', 'jpeg'], 'JPG', 'Put JPG photos into a single PDF.');
  imagesToPdf('png-to-pdf', 'PNG to PDF', ['png'], 'PNG', 'Turn PNG images into a PDF.');
  imagesToPdf('webp-to-pdf', 'WEBP to PDF', ['webp'], 'WEBP', 'Turn WEBP images into a PDF.');
  imagesToPdf('images-to-pdf', 'Images to PDF', ACC.image, 'Images', 'Combine mixed images into one PDF.');

  add({
    id: 'merge-pdf', cat: 'pdf', icon: 'merge', from: 'PDFs', to: 'PDF', name: 'Merge PDF', popular: true,
    short: 'Combine several PDFs into one file.',
    desc: 'Join multiple PDF files into a single document. Drag the files into the order you want before merging.',
    accept: ACC.pdf, multiple: true, min: 2, reorder: true, kind: 'pdf', options: [],
    action: 'Merge PDFs',
    run: async (files, o, ctx) => [{ blob: await S.pdf.merge(files, ctx.progress), name: 'merged.pdf' }]
  });
  add({
    id: 'split-pdf', cat: 'pdf', icon: 'split', from: 'PDF', to: 'PDFs', name: 'Split PDF', popular: true,
    short: 'Break a PDF into separate files.',
    desc: 'Split a PDF into single pages, into fixed-size chunks, or into the exact page ranges you choose.',
    accept: ACC.pdf, multiple: false, kind: 'pdf',
    options: [
      { id: 'mode', type: 'segmented', label: 'Split by', value: 'all', options: [['all', 'Every page'], ['every', 'Every N pages'], ['ranges', 'Custom ranges']] },
      { id: 'every', type: 'number', label: 'Pages per file', value: 2, min: 1, max: 500, show: o => o.mode === 'every' },
      { id: 'ranges', type: 'text', label: 'Page ranges', placeholder: 'e.g. 1-3, 4-7, 8', help: 'Each range becomes its own PDF.', show: o => o.mode === 'ranges' }
    ],
    action: 'Split PDF',
    run: (files, o, ctx) => S.pdf.split(files[0], o, ctx.progress)
  });

  /* ================= PDF UTILITIES ================= */
  add({
    id: 'rotate-pdf', cat: 'pdf', icon: 'rotate', from: 'PDF', to: 'PDF', name: 'Rotate PDF',
    short: 'Rotate all pages or just the ones you choose.',
    desc: 'Fix sideways or upside-down pages. Rotate the whole document at once or turn individual pages using the page preview.',
    accept: ACC.pdf, multiple: false, kind: 'pdf', pages: 'rotate', options: [],
    action: 'Apply rotation',
    run: async (files, o) => [{ blob: await S.pdf.rebuild(files[0], o.pageList.map(p => ({ i: p.i, rot: p.rot }))), name: S.base(files[0].name) + '-rotated.pdf' }]
  });
  add({
    id: 'extract-pages', cat: 'pdf', icon: 'extract', from: 'PDF', to: 'PDF', name: 'Extract PDF Pages',
    short: 'Pull selected pages into a new PDF.',
    desc: 'Pick the pages you need and save them as a new PDF. The original file is left unchanged.',
    accept: ACC.pdf, multiple: false, kind: 'pdf', pages: 'keep', options: [
      { id: 'separate', type: 'check', label: 'Save each selected page as its own PDF', value: false }
    ],
    action: 'Extract pages',
    run: async (files, o, ctx) => {
      const sel = o.pageList.filter(p => p.sel);
      if (!sel.length) throw new Error('Select at least one page to extract.');
      if (o.separate) {
        const out = [];
        for (let k = 0; k < sel.length; k++) {
          ctx.progress(k / sel.length, 'Extracting page ' + (sel[k].i + 1));
          out.push({ blob: await S.pdf.rebuild(files[0], [{ i: sel[k].i }]), name: S.base(files[0].name) + '-page-' + (sel[k].i + 1) + '.pdf' });
        }
        return out;
      }
      return [{ blob: await S.pdf.rebuild(files[0], sel.map(p => ({ i: p.i }))), name: S.base(files[0].name) + '-extracted.pdf' }];
    }
  });
  add({
    id: 'delete-pages', cat: 'pdf', icon: 'trash', from: 'PDF', to: 'PDF', name: 'Delete PDF Pages',
    short: 'Remove unwanted pages from a PDF.',
    desc: 'Click the pages you want to remove, check the preview, and download the cleaned-up PDF.',
    accept: ACC.pdf, multiple: false, kind: 'pdf', pages: 'delete', options: [],
    action: 'Delete selected pages',
    run: async (files, o) => {
      const keep = o.pageList.filter(p => !p.sel);
      if (keep.length === o.pageList.length) throw new Error('Select the pages you want to delete.');
      if (!keep.length) throw new Error('You cannot delete every page. Keep at least one.');
      return [{ blob: await S.pdf.rebuild(files[0], keep.map(p => ({ i: p.i }))), name: S.base(files[0].name) + '-edited.pdf' }];
    }
  });
  add({
    id: 'reorder-pages', cat: 'pdf', icon: 'reorder', from: 'PDF', to: 'PDF', name: 'Reorder PDF Pages',
    short: 'Drag pages into a new order.',
    desc: 'Rearrange the pages of a PDF by dragging them, or use the arrows on each page. Reverse the whole document in one click.',
    accept: ACC.pdf, multiple: false, kind: 'pdf', pages: 'reorder', options: [],
    action: 'Save new order',
    run: async (files, o) => [{ blob: await S.pdf.rebuild(files[0], o.pageList.map(p => ({ i: p.i, rot: p.rot }))), name: S.base(files[0].name) + '-reordered.pdf' }]
  });
  add({
    id: 'protect-pdf', cat: 'pdf', icon: 'lock', from: 'PDF', to: 'PDF', name: 'Protect PDF',
    short: 'Add a password to a PDF.',
    desc: 'Encrypt a PDF with a password (AES-256) so it cannot be opened without it. You can also limit printing, copying and editing.',
    accept: ACC.pdf, multiple: false, kind: 'pdf',
    options: [
      { id: 'userPassword', type: 'password', label: 'Password', placeholder: 'Choose a strong password', autocomplete: 'new-password' },
      { id: 'confirmPassword', type: 'password', label: 'Confirm password', placeholder: 'Type it again', autocomplete: 'new-password' },
      { id: 'allowPrint', type: 'check', label: 'Allow printing', value: true },
      { id: 'allowCopy', type: 'check', label: 'Allow copying text and images', value: false },
      { id: 'allowModify', type: 'check', label: 'Allow editing', value: false },
      { id: 'ownerPassword', type: 'password', label: 'Permissions password (optional)', placeholder: 'Needed to change the restrictions', autocomplete: 'new-password', help: 'If left empty, a random one is used, so the restrictions cannot be removed later.' }
    ],
    note: 'Keep your password safe: it cannot be recovered. Restrictions are honoured by mainstream PDF readers but are not a guarantee against determined users.',
    action: 'Protect PDF',
    run: async (files, o) => [{ blob: await S.pdf.protect(files[0], o), name: S.base(files[0].name) + '-protected.pdf' }]
  });
  add({
    id: 'unlock-pdf', cat: 'pdf', icon: 'unlock', from: 'PDF', to: 'PDF', name: 'Unlock PDF',
    short: 'Remove a password you know.',
    desc: 'Remove the password from a PDF you are allowed to open. You must enter the correct password; this tool does not crack or guess passwords.',
    accept: ACC.pdf, multiple: false, kind: 'pdf',
    options: [{ id: 'password', type: 'password', label: 'Current password', placeholder: 'Enter the PDF password', autocomplete: 'current-password' }],
    action: 'Unlock PDF',
    run: async (files, o) => {
      const r = await S.pdf.unlock(files[0], o);
      return [{ blob: r.blob, name: S.base(files[0].name) + '-unlocked.pdf', note: r.wasEncrypted ? 'Password removed.' : 'This PDF did not need a password to open; any restrictions have been removed.' }];
    }
  });
  add({
    id: 'page-numbers', cat: 'pdf', icon: 'hash', from: 'PDF', to: 'PDF', name: 'Add Page Numbers',
    short: 'Number the pages of a PDF.',
    desc: 'Add page numbers in the position and style you want, starting from any page.',
    accept: ACC.pdf, multiple: true, kind: 'pdf',
    options: [
      { id: 'position', type: 'select', label: 'Position', value: 'bottom-center', options: [['bottom-center', 'Bottom centre'], ['bottom-right', 'Bottom right'], ['bottom-left', 'Bottom left'], ['top-center', 'Top centre'], ['top-right', 'Top right'], ['top-left', 'Top left']] },
      { id: 'format', type: 'select', label: 'Format', value: '{n}', options: [['{n}', '1'], ['Page {n}', 'Page 1'], ['Page {n} of {total}', 'Page 1 of 10'], ['{n} / {total}', '1 / 10'], ['- {n} -', '- 1 -']] },
      { id: 'from', type: 'number', label: 'Start numbering on page', value: 1, min: 1 },
      { id: 'startAt', type: 'number', label: 'First number', value: 1, min: 0 },
      { id: 'size', type: 'range', label: 'Font size', min: 7, max: 24, value: 11, unit: 'pt' },
      { id: 'color', type: 'color', label: 'Colour', value: '#333333' },
      { id: 'bold', type: 'check', label: 'Bold', value: false }
    ],
    action: 'Add page numbers',
    run: (files, o, ctx) => each(files, ctx, async f => ({ blob: await S.pdf.pageNumbers(f, o), name: S.base(f.name) + '-numbered.pdf' }))
  });
  add({
    id: 'watermark-pdf', cat: 'pdf', icon: 'stamp', from: 'PDF', to: 'PDF', name: 'Add Watermark',
    short: 'Stamp text or a logo on every page.',
    desc: 'Place a text or image watermark on every page, centred or tiled, with your choice of opacity and angle.',
    accept: ACC.pdf, multiple: true, kind: 'pdf',
    options: [
      { id: 'type', type: 'segmented', label: 'Watermark', value: 'text', options: [['text', 'Text'], ['image', 'Image']] },
      { id: 'text', type: 'text', label: 'Text', value: 'CONFIDENTIAL', show: o => o.type === 'text' },
      { id: 'imageFile', type: 'file', label: 'Image', accept: '.png,.jpg,.jpeg,.webp,.svg', show: o => o.type === 'image' },
      { id: 'size', type: 'range', label: 'Text size', min: 12, max: 140, value: 56, unit: 'pt', show: o => o.type === 'text' },
      { id: 'imageScale', type: 'range', label: 'Image size', min: 10, max: 100, value: 40, unit: '%', show: o => o.type === 'image' },
      { id: 'color', type: 'color', label: 'Colour', value: '#d02b2b', show: o => o.type === 'text' },
      { id: 'opacity', type: 'range', label: 'Opacity', min: 5, max: 100, value: 22, unit: '%' },
      { id: 'angle', type: 'segmented', label: 'Angle', value: '45', options: [['0', '0°'], ['45', '45°'], ['90', '90°'], ['-45', '−45°']] },
      { id: 'layout', type: 'segmented', label: 'Layout', value: 'center', options: [['center', 'Centred'], ['tile', 'Tiled']] }
    ],
    action: 'Add watermark',
    run: (files, o, ctx) => each(files, ctx, async f => ({ blob: await S.pdf.watermark(f, o), name: S.base(f.name) + '-watermarked.pdf' }))
  });

  /* ================= COMPRESSION ================= */
  const levelOpt = {
    id: 'level', type: 'cards', label: 'Compression level', value: 'balanced',
    options: Object.keys(S.pdf ? S.pdf.levels : {}).map(k => [k, S.pdf.levels[k].label, S.pdf.levels[k].note])
  };
  add({
    id: 'compress-pdf', cat: 'compress', alsoIn: ['pdf'], icon: 'compress', from: 'PDF', to: 'Smaller PDF', name: 'Compress PDF', popular: true,
    short: 'Reduce PDF file size.',
    desc: 'Make PDFs smaller by recompressing images and cleaning up the file structure. You see the exact saving, and you are told plainly when a file is already optimised.',
    accept: ACC.pdf, multiple: true, kind: 'pdf', options: [levelOpt],
    note: 'Text-only PDFs and files that are already optimised usually shrink very little. Most of the size in a PDF comes from images, so documents with photos or scans benefit most.',
    action: 'Compress PDF',
    run: (files, o, ctx) => each(files, ctx, async (f, p) => {
      const r = await S.pdf.compress(f, o.level, p);
      const saved = 1 - r.blob.size / f.size;
      if (saved < 0.02) {
        return { blob: f, name: f.name, kept: true, note: 'Already optimised: compressing would not make this file meaningfully smaller' + (o.level === 'basic' ? '. Try Balanced or Strong for files with images.' : '.') + ' Your original is offered unchanged.' };
      }
      let note = '';
      if (r.rasterised) note = 'Pages were converted to images: text is no longer selectable.';
      else if (o.level !== 'basic' && r.imagesSeen && !r.imagesDone) note = 'The images in this file could not be reduced further; savings come from structure clean-up.';
      return { blob: r.blob, name: S.base(f.name) + '-compressed.pdf', note };
    })
  });
  const imgCompress = (id, name, acc, fmtLabel, isPng) => add({
    id, cat: 'compress', icon: 'compress', from: fmtLabel, to: 'Smaller ' + fmtLabel, name, popular: id === 'image-compressor',
    short: isPng === 'any' ? 'Shrink JPG, PNG and WEBP images.' : 'Reduce ' + fmtLabel + ' file size.',
    desc: 'Reduce image file size while keeping the same format. Compare the before and after sizes, and keep the original automatically if it cannot be made smaller.',
    accept: acc, multiple: true, kind: 'image',
    options: [
      isPng !== true && Object.assign(qualityOpt(70), { label: isPng === 'any' ? 'Quality (JPG and WEBP)' : 'Quality', help: 'Around 60–80% is usually indistinguishable on screen.' }),
      isPng !== false && { id: 'pngColors', type: 'select', label: isPng === 'any' ? 'PNG colours' : 'Colours', value: '128', options: [['256', 'Lossless re-encode'], ['256q', 'Up to 256 colours (high quality)'], ['128', '128 colours (balanced)'], ['64', '64 colours (small)'], ['32', '32 colours (smallest)']], help: 'Reducing colours shrinks PNGs a lot. Best for graphics and screenshots; photos may show banding.' },
      { id: 'maxSide', type: 'select', label: 'Limit size', value: '0', options: [['0', 'Keep original dimensions'], ['3840', 'Max 3840 px (4K)'], ['2560', 'Max 2560 px'], ['1920', 'Max 1920 px (Full HD)'], ['1280', 'Max 1280 px'], ['800', 'Max 800 px']] }
    ].filter(Boolean),
    action: 'Compress images',
    run: (files, o, ctx) => each(files, ctx, async f => {
      const colors = o.pngColors === '256q' ? 255 : +o.pngColors || 128;
      const r = await S.img.compress(f, { quality: o.quality, pngColors: colors, maxSide: +o.maxSide });
      if (r.kept) r.note = 'Already optimised: this image could not be made smaller with these settings, so your original is offered unchanged.';
      return r;
    })
  });
  imgCompress('image-compressor', 'Image Compressor', ['jpg', 'jpeg', 'png', 'webp'], 'Images', 'any');
  imgCompress('compress-jpg', 'Compress JPG', ['jpg', 'jpeg'], 'JPG', false);
  imgCompress('compress-png', 'Compress PNG', ['png'], 'PNG', true);
  imgCompress('compress-webp', 'Compress WEBP', ['webp'], 'WEBP', false);

  /* ================= DOCUMENTS ================= */
  const docPaper = paperOpts(false);
  add({
    id: 'docx-to-pdf', cat: 'doc', icon: 'doc', from: 'DOCX', to: 'PDF', name: 'Word to PDF',
    short: 'Convert DOCX documents to PDF.',
    desc: 'Convert Word documents to PDF with their page size, margins, fonts, tables, colours and images preserved as closely as the browser allows.',
    accept: ['docx'], multiple: true, kind: 'doc',
    options: [{ id: 'quality', type: 'segmented', label: 'Output quality', value: 'high', options: [['standard', 'Standard'], ['high', 'High'], ['max', 'Maximum']], help: 'Higher quality gives sharper pages and larger files.' }],
    note: 'Pages are rendered exactly as laid out and stored as high-resolution images, so text in the PDF is not selectable. Fonts that are not installed on your device are substituted. Older .doc files are not supported; save them as .docx first.',
    action: 'Convert to PDF',
    run: (files, o, ctx) => each(files, ctx, async (f, p) => {
      const q = { standard: [1.5, 0.82], high: [2, 0.9], max: [3, 0.94] }[o.quality || 'high'];
      return { blob: await S.doc.docxToPdf(f, { scale: q[0], quality: q[1] }, p), name: S.base(f.name) + '.pdf' };
    })
  });
  add({
    id: 'pdf-to-docx', cat: 'doc', icon: 'doc', from: 'PDF', to: 'DOCX', name: 'PDF to Word',
    short: 'Turn a PDF into an editable DOCX.',
    desc: 'Rebuild the text of a PDF as an editable Word document, with paragraphs, headings and page breaks. Scanned pages can be read with text recognition (OCR).',
    accept: ACC.pdf, multiple: true, kind: 'pdf',
    options: [
      { id: 'ocr', type: 'check', label: 'Recognise text in scanned pages (OCR)', value: false, help: 'Downloads a language model once (about 10 MB). Your PDF is not uploaded.' },
      { id: 'lang', type: 'select', label: 'Document language', value: 'eng', options: [['eng', 'English'], ['fra', 'French'], ['deu', 'German'], ['spa', 'Spanish'], ['por', 'Portuguese'], ['ita', 'Italian'], ['nld', 'Dutch']], show: o => o.ocr },
      { id: 'images', type: 'check', label: 'Insert page images where no text is found', value: true }
    ],
    note: 'Conversion is not perfect for every PDF. Text, paragraphs and headings are recovered well; multi-column layouts, tables, exact fonts and positioned graphics are simplified. OCR accuracy depends on scan quality.',
    action: 'Convert to Word',
    run: (files, o, ctx) => each(files, ctx, async (f, p) => {
      const r = await S.doc.pdfToDocx(f, o, p);
      let note = '';
      if (r.scanned && !o.ocr) note = r.scanned + ' of ' + r.pages + ' page(s) look scanned (no text layer)' + (o.images !== false ? ' and were inserted as images' : '') + '. Turn on OCR to recognise their text.';
      else if (r.scanned) note = 'Text recognised on ' + r.ocrd + ' of ' + r.scanned + ' scanned page(s). Please proofread OCR text.';
      return { blob: r.blob, name: S.base(f.name) + '.docx', note };
    })
  });
  add({
    id: 'txt-to-pdf', cat: 'doc', icon: 'text', from: 'TXT', to: 'PDF', name: 'Text to PDF',
    short: 'Turn plain text files into PDF.',
    desc: 'Create a tidy PDF from a plain text file, with real selectable text, word wrapping and your choice of font and paper.',
    accept: ['txt', 'text', 'log', 'md'], multiple: true, kind: 'doc',
    options: [
      { id: 'font', type: 'segmented', label: 'Font', value: 'sans', options: [['sans', 'Sans-serif'], ['serif', 'Serif'], ['mono', 'Monospace']] },
      { id: 'fontSize', type: 'range', label: 'Font size', min: 7, max: 20, value: 11, unit: 'pt' }
    ].concat(docPaper),
    action: 'Convert to PDF',
    run: (files, o, ctx) => each(files, ctx, async (f, p) => {
      const blob = await S.doc.textToPdf(await S.readText(f), o, p);
      return { blob, name: S.base(f.name) + '.pdf', note: blob.note };
    })
  });
  add({
    id: 'rtf-to-pdf', cat: 'doc', icon: 'doc', from: 'RTF', to: 'PDF', name: 'RTF to PDF',
    short: 'Convert Rich Text documents to PDF.',
    desc: 'Convert RTF documents to PDF, keeping paragraphs, alignment, bold, italic, underline, font sizes and colours.',
    accept: ['rtf'], multiple: true, kind: 'doc', options: docPaper,
    note: 'Images, tables and embedded objects in RTF files are not reproduced; their text content is kept.',
    action: 'Convert to PDF',
    run: (files, o, ctx) => each(files, ctx, async (f, p) => ({ blob: await S.doc.htmlToPdf(S.doc.rtfToHtml(await S.readText(f)), o, p), name: S.base(f.name) + '.pdf' }))
  });
  add({
    id: 'html-to-pdf', cat: 'doc', icon: 'code', from: 'HTML', to: 'PDF', name: 'HTML to PDF',
    short: 'Convert web pages saved as HTML to PDF.',
    desc: 'Lay out an HTML file on real pages and save it as a PDF. Scripts are disabled for safety; inline styles and embedded images are kept.',
    accept: ['html', 'htm'], multiple: true, kind: 'doc', options: docPaper,
    note: 'Images and stylesheets linked by a relative path (separate files next to the HTML) cannot be loaded; images embedded in the file or hosted online usually work. Pages are stored as images.',
    action: 'Convert to PDF',
    run: (files, o, ctx) => each(files, ctx, async (f, p) => ({ blob: await S.doc.htmlToPdf(await S.readText(f), o, p), name: S.base(f.name) + '.pdf' }))
  });
  add({
    id: 'csv-to-pdf', cat: 'doc', icon: 'table', from: 'CSV', to: 'PDF', name: 'CSV to PDF',
    short: 'Turn spreadsheets saved as CSV into a PDF table.',
    desc: 'Present CSV data as a clean, paginated table. Rows are never split across pages, and the delimiter (comma, semicolon or tab) is detected automatically.',
    accept: ['csv', 'tsv'], multiple: true, kind: 'doc',
    options: [
      { id: 'header', type: 'check', label: 'First row is a header', value: true },
      { id: 'title', type: 'check', label: 'Show file name as title', value: true },
      { id: 'pageSize', type: 'select', label: 'Page size', value: 'a4', options: [['a4', 'A4'], ['letter', 'US Letter'], ['legal', 'US Legal'], ['a3', 'A3']] },
      { id: 'orientation', type: 'segmented', label: 'Orientation', value: 'landscape', options: [['portrait', 'Portrait'], ['landscape', 'Landscape']] },
      { id: 'margin', type: 'segmented', label: 'Margins', value: 'small', options: [['small', 'Narrow'], ['normal', 'Normal']] }
    ],
    action: 'Convert to PDF',
    run: (files, o, ctx) => each(files, ctx, async (f, p) => {
      const rows = S.doc.parseCsv(await S.readText(f));
      if (rows.length > 20000) throw new Error('“' + f.name + '” has more than 20,000 rows, which is too large to lay out in the browser.');
      const html = S.doc.csvToHtml(rows, { header: o.header, title: o.title ? f.name : '' });
      return { blob: await S.doc.htmlToPdf(html, o, p), name: S.base(f.name) + '.pdf' };
    })
  });
  add({
    id: 'docx-to-text', cat: 'doc', icon: 'text', from: 'DOCX', to: 'TXT', name: 'Extract Text from Word',
    short: 'Pull the text out of a DOCX file.',
    desc: 'Extract the text of a Word document as plain text, clean HTML or Markdown, ready to paste anywhere.',
    accept: ['docx'], multiple: true, kind: 'doc',
    options: [{ id: 'format', type: 'segmented', label: 'Output', value: 'txt', options: [['txt', 'Plain text'], ['html', 'HTML'], ['md', 'Markdown']] }],
    action: 'Extract text',
    run: (files, o, ctx) => each(files, ctx, async f => {
      const text = await S.doc.docxExtract(f, o.format);
      const type = { txt: 'text/plain', html: 'text/html', md: 'text/markdown' }[o.format || 'txt'];
      return { blob: new Blob([text], { type: type + ';charset=utf-8' }), name: S.base(f.name) + '.' + (o.format || 'txt'), text };
    })
  });

  /* ================= OTHER UTILITIES ================= */
  add({
    id: 'resize-image', cat: 'util', icon: 'resize', from: 'Image', to: 'Image', name: 'Resize Image',
    short: 'Change image dimensions in pixels or percent.',
    desc: 'Resize one or many images to exact pixel dimensions or by percentage, with aspect ratio locked or free.',
    accept: ACC.image, multiple: true, kind: 'image',
    options: [
      { id: 'by', type: 'segmented', label: 'Resize by', value: 'px', options: [['px', 'Pixels'], ['pct', 'Percentage']] },
      Object.assign({}, dimsOpt, { show: o => o.by === 'px', help: 'Enter a width, a height or both.' }),
      { id: 'scale', type: 'range', label: 'Scale', min: 5, max: 200, value: 50, unit: '%', show: o => o.by === 'pct' },
      { id: 'format', type: 'select', label: 'Save as', value: 'same', options: [['same', 'Same format'], ['jpg', 'JPG'], ['png', 'PNG'], ['webp', 'WEBP']] }
    ],
    action: 'Resize images',
    run: (files, o, ctx) => each(files, ctx, f => {
      if (o.by === 'px' && !o.width && !o.height) throw new Error('Enter a width or a height.');
      const e = S.ext(f.name);
      const fmt = o.format !== 'same' ? o.format : (e === 'jpeg' ? 'jpg' : ['jpg', 'png', 'webp'].includes(e) ? e : 'png');
      return S.img.convert(f, fmt, { quality: 92, width: o.by === 'px' ? o.width : 0, height: o.by === 'px' ? o.height : 0, keepAspect: o.keepAspect, scale: o.by === 'pct' ? +o.scale : 0 })
        .then(r => Object.assign(r, { name: S.base(f.name) + '-' + r.width + 'x' + r.height + '.' + fmt }));
    })
  });
  add({
    id: 'rotate-image', cat: 'util', icon: 'flip', from: 'Image', to: 'Image', name: 'Rotate & Flip Image',
    short: 'Rotate or mirror images.',
    desc: 'Rotate images by 90° steps or mirror them horizontally or vertically, in bulk.',
    accept: ACC.image, multiple: true, kind: 'image',
    options: [
      { id: 'rotate', type: 'segmented', label: 'Rotate', value: '90', options: [['0', 'None'], ['90', '90° right'], ['180', '180°'], ['270', '90° left']] },
      { id: 'flipH', type: 'check', label: 'Flip horizontally', value: false },
      { id: 'flipV', type: 'check', label: 'Flip vertically', value: false }
    ],
    action: 'Apply',
    run: (files, o, ctx) => each(files, ctx, f => {
      const e = S.ext(f.name);
      const fmt = e === 'jpeg' ? 'jpg' : ['jpg', 'png', 'webp'].includes(e) ? e : 'png';
      return S.img.convert(f, fmt, { quality: 94, rotate: +o.rotate, flipH: o.flipH, flipV: o.flipV });
    })
  });
  add({
    id: 'image-to-text', cat: 'util', icon: 'scan', from: 'Image', to: 'TXT', name: 'Image to Text (OCR)',
    short: 'Read text from photos and scans.',
    desc: 'Recognise printed text in images and screenshots and copy it as editable text. Recognition runs entirely in your browser.',
    accept: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif', 'heic'], multiple: true, kind: 'image',
    options: [{ id: 'lang', type: 'select', label: 'Language', value: 'eng', options: [['eng', 'English'], ['fra', 'French'], ['deu', 'German'], ['spa', 'Spanish'], ['por', 'Portuguese'], ['ita', 'Italian'], ['nld', 'Dutch']] }],
    note: 'The first run downloads a language model (about 10 MB) that your browser then caches. Works best on clear, printed text; handwriting is not reliably recognised.',
    action: 'Recognise text',
    run: async (files, o, ctx) => {
      ctx.progress(0.02, 'Loading text recognition');
      const worker = await S.doc.ocrWorker(o.lang);
      try {
        return await each(files, ctx, async (f, p) => {
          p(0.1, 'Recognising text in ' + f.name);
          const dec = await S.img.decode(f);
          const c = S.img.draw(dec, {}); dec.close();
          const { data } = await worker.recognize(c);
          const text = (data.text || '').trim();
          return { blob: new Blob([text], { type: 'text/plain;charset=utf-8' }), name: S.base(f.name) + '.txt', text, note: text ? 'Confidence ' + Math.round(data.confidence || 0) + '%.' : 'No text was found in this image.' };
        });
      } finally { await worker.terminate(); }
    }
  });
  add({
    id: 'create-zip', cat: 'util', icon: 'zip', from: 'Files', to: 'ZIP', name: 'Create ZIP',
    short: 'Bundle files into one ZIP archive.',
    desc: 'Put any number of files into a single compressed ZIP archive, ready to share.',
    accept: ['*'], multiple: true, kind: 'any',
    options: [
      { id: 'zipName', type: 'text', label: 'Archive name', value: 'archive', placeholder: 'archive' },
      { id: 'level', type: 'segmented', label: 'Compression', value: '6', options: [['0', 'Store'], ['6', 'Normal'], ['9', 'Maximum']] }
    ],
    action: 'Create ZIP',
    run: async (files, o, ctx) => {
      const JSZip = await S.lib('jszip');
      const zip = new JSZip(); const used = {};
      files.forEach(f => {
        let n = f.name, k = 1;
        while (used[n]) n = S.base(f.name) + ' (' + (k++) + ')' + (S.ext(f.name) ? '.' + S.ext(f.name) : '');
        used[n] = 1; zip.file(n, f);
      });
      const blob = await zip.generateAsync({ type: 'blob', compression: +o.level ? 'DEFLATE' : 'STORE', compressionOptions: { level: +o.level || 1 } }, m => ctx.progress(m.percent / 100, 'Compressing ' + (m.currentFile || '')));
      return [{ blob, name: (String(o.zipName || 'archive').replace(/[\\/:*?"<>|]+/g, '').trim() || 'archive') + '.zip' }];
    }
  });
  add({
    id: 'extract-zip', cat: 'util', icon: 'unzip', from: 'ZIP', to: 'Files', name: 'Extract ZIP',
    short: 'Open a ZIP and download its files.',
    desc: 'Look inside a ZIP archive and download the files you need, without installing anything.',
    accept: ['zip'], multiple: false, kind: 'any', options: [],
    note: 'Password-protected ZIP archives are not supported.',
    action: 'Open archive',
    run: async (files, o, ctx) => {
      const JSZip = await S.lib('jszip');
      let zip;
      try { zip = await JSZip.loadAsync(files[0]); } catch (e) { throw new Error('“' + files[0].name + '” could not be opened. It may be damaged, encrypted or not a ZIP file.'); }
      const entries = Object.values(zip.files).filter(e => !e.dir && !/(^|\/)(__MACOSX|\.DS_Store)/.test(e.name));
      if (!entries.length) throw new Error('This archive is empty.');
      const out = [];
      for (let i = 0; i < entries.length; i++) {
        ctx.progress(i / entries.length, 'Extracting ' + entries[i].name);
        const blob = await entries[i].async('blob');
        out.push({ blob, name: entries[i].name.split('/').pop(), path: entries[i].name });
      }
      return out;
    }
  });

  S.tools = T;
  S.toolById = id => T.find(t => t.id === id);
  S.toolsIn = cat => T.filter(t => t.cat === cat || (t.alsoIn || []).includes(cat));
  S.popular = ['pdf-to-jpg', 'jpg-to-pdf', 'png-to-pdf', 'pdf-to-png', 'compress-pdf', 'merge-pdf', 'split-pdf', 'image-compressor'];
  S.toolsForExt = ext => T.filter(t => t.accept.includes(ext));
})(window.MFV);
