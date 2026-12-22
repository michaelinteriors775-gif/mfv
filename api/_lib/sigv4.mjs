// AWS Signature Version 4 query-string presigning (S3 API), used for Cloudflare R2.
// Uses only Web Crypto, so it runs on Vercel (Node 18+) and in a browser for testing.
const enc = new TextEncoder();
const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');

async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? enc.encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc.encode(data));
}
async function sha256hex(s) { return hex(await crypto.subtle.digest('SHA-256', enc.encode(s))); }

// RFC 3986 encoding as S3 expects it.
export const uriEncode = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/**
 * Returns a presigned URL.
 * path: raw (unencoded) path, e.g. "/bucket/t/abc/file1". Each segment is encoded here.
 * headers: extra headers the client must send unchanged (they become signed), e.g. content-length.
 */
export async function presign({ method, host, path, query = {}, headers = {}, accessKeyId, secretAccessKey, region = 'auto', service = 's3', expires = 900, date = new Date() }) {
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${region}/${service}/aws4_request`;
  const hdrs = { host };
  for (const [k, v] of Object.entries(headers)) hdrs[k.toLowerCase()] = String(v).trim();
  const names = Object.keys(hdrs).sort();
  const signedHeaders = names.join(';');
  const q = Object.assign({}, query, {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': signedHeaders
  });
  const canonicalQuery = Object.keys(q).map(k => [uriEncode(k), uriEncode(String(q[k]))]).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).map(([k, v]) => k + '=' + v).join('&');
  const canonicalHeaders = names.map(k => k + ':' + hdrs[k] + '\n').join('');
  const canonicalPath = path.split('/').map(uriEncode).join('/');
  const canonicalRequest = [method, canonicalPath, canonicalQuery, canonicalHeaders, signedHeaders, 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256hex(canonicalRequest)].join('\n');
  let key = await hmac('AWS4' + secretAccessKey, day);
  key = await hmac(key, region); key = await hmac(key, service); key = await hmac(key, 'aws4_request');
  const signature = hex(await hmac(key, stringToSign));
  return `https://${host}${canonicalPath}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}
