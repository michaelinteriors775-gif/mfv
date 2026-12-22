# MIKO FILE CONVERTER (MFV)

Two products in one web app, free and without accounts:

- **MFV Convert**: 46 file tools that run entirely in the visitor's browser. Converting never uploads a file.
- **MFV Transfer**: sends files to another device, either directly (WebRTC, nothing stored) or as a shareable link (temporary cloud storage, deleted on expiry).

Cloud links need Supabase and Cloudflare R2. See [SETUP-TRANSFER.md](SETUP-TRANSFER.md). Without it, everything else still works.

## Run it locally

The app is plain HTML, CSS and JavaScript with no build step. Browsers block some features on `file://`, so serve the folder over HTTP:

- Windows (nothing to install): `powershell -ExecutionPolicy Bypass -File serve.ps1`, then open http://localhost:8080/
- Or any static server, such as `npx serve .` or `python -m http.server`

## Deploy

The site is static files, so any static host works. Accounts and cloud links are on for `localhost`, and on the public site once `live` is `true` in `js/config.js`. Routing uses `#/` hashes.

## Structure

| File | Purpose |
|---|---|
| `index.html` | App shell |
| `css/styles.css` | Design system and all styles |
| `js/core.js` | Settings (`contactEmail`, size limits), library loader, helpers, icons |
| `js/engine-image.js` | Image decode, resize, rotate, encode, compress (Canvas, heic-to, UPNG) |
| `js/engine-pdf.js` | PDF create, edit, render, compress, encrypt (pdf-lib fork, PDF.js) |
| `js/engine-doc.js` | DOCX, RTF, HTML, CSV, TXT to PDF; PDF to DOCX; OCR (docx-preview, html2canvas, Mammoth, Tesseract.js) |
| `js/tools.js` | Registry of all 46 tools: accepted files, settings and run function |
| `js/ui-tool.js` | Shared tool workspace: upload, file list, page editor, settings, progress, results, preview |
| `js/pages.js` | Home, tool listings, compression centre, About, Help, Privacy, Terms, Formats, Contact |
| `js/app.js` | Header, product switch, footer and router |
| `js/transfer.js`, `js/transfer-ui.js` | Direct transfer engine; Send and Receive pages |
| `js/cloud.js`, `js/cloud-ui.js` | Cloud link engine; upload, share, download and My links screens |
| `js/account*.js`, `js/dashboard.js`, `js/config.js` | Accounts, dashboard, and the public Supabase settings |
| `js/controls.js` | Applies the switches set in the admin app: paused tools, file types, limits, maintenance |
| `supabase/migrations/`, `supabase/tests/` | Database, access rules and limits, with their tests |
| `supabase/functions/` | Server code: `transfers`, `jobs` (cleanup and queued email), `track` (counters), `account`, `send-email`, `unsubscribe` |
| `admin/` | Admin app, a separate site for staff ([docs/SETUP-ADMIN.md](docs/SETUP-ADMIN.md)) |

To add a tool, add an entry in `js/tools.js`, and its name in `admin/tools.js`. The workspace UI is generated from its `options` list.

## Libraries

Processing libraries are loaded on demand from jsDelivr, with exact versions pinned in `js/core.js`. Only code is downloaded; files are not sent anywhere. For fully offline or self-hosted use, download those files into a `vendor/` folder and point the URLs in `core.js` at them.

## Known limits (also shown on each tool)

- **Word, HTML, RTF and CSV to PDF** render pages as high-resolution images to keep the layout exact, so text is not selectable. TXT to PDF produces real text.
- **PDF to Word** rebuilds text, paragraphs and headings. Tables, columns and positioned graphics are simplified. Scanned pages need the optional OCR.
- **Legacy .doc, .xls and .ppt files** are not supported.

## Cloud links

- The server never handles file data. It signs short-lived URLs, and browsers upload to and download from a private R2 bucket.
- File sizes are fixed when a link is created and checked in storage before the link goes live.
- Links use 128-bit random ids. Removing one needs the owner token kept in the sender's browser.
- Expired links stop working at once. Their files are deleted by a cleanup that runs with new uploads and daily, with an R2 lifecycle rule as backup.
- Links are encrypted in transit (HTTPS) but are **not** end-to-end encrypted.

## Direct transfer (device to device)

Direct transfer sends files directly between two browsers over **WebRTC** data channels
(`js/transfer.js` is the engine, `js/transfer-ui.js` the pages at `#/transfer` and `#/receive/CODE`).

- **Signalling.** WebRTC can't connect two browsers by itself: they first have to swap
  connection offers. MFV uses the free public **PeerJS** server (`0.peerjs.com`) for this.
  It only sees the random transfer code and connection details. File data never goes
  through it.
- **NAT traversal.** Public STUN servers from Google and Cloudflare. No TURN relay is
  configured by default, so devices on very strict networks (some office, school or mobile
  networks) may fail to connect.
- **Security.**
  - Codes are 10 characters (50 random bits) from `crypto.getRandomValues`.
  - Each code serves one receiver at a time, and the receiver must accept the files.
  - Sessions expire after 15 minutes, and the peer is destroyed when the transfer
    finishes, is cancelled, expires or the page is closed.
  - Data is encrypted by WebRTC (DTLS) and only ever held in browser memory.
- **Reliability.**
  - 64 KB chunks with back-pressure.
  - Per-file and overall progress.
  - Cancel from either side.
  - Resume after a dropped connection, skipping files already received.

All settings live in `S.config.transfer` in `js/core.js`.

### Upgrading the infrastructure (optional)

| Need | Free / low-cost option |
| --- | --- |
| Your own signalling server (more control and uptime than the shared public one) | Run [PeerServer](https://github.com/peers/peerjs-server) on Render, Fly.io or Railway (free or about $5/month) and set `peerServer.host` |
| TURN relay for strict networks | Metered.ca Open Relay (free tier), Cloudflare Calls TURN (pay as you go), or self-hosted coturn on a small VPS. Add it to `turnServers` |
