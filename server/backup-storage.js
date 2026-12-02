import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { config } from './config.js';
import { convexQuery, convexMutation } from './convex.js';

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

/**
 * Overridable transport hooks used strictly by automated tests to simulate
 * destination failures, timeouts, and recoveries without mutating production.
 */
const transports = {
  convexUpload: null,
  convexDownload: null,
  convexDelete: null,
  convexHealth: null,
  cloudinaryVerify: null,
  cloudinaryHealth: null,
  s3Upload: null,
  s3Download: null,
  s3Delete: null,
  s3Health: null
};

export function setBackupStorageTransports(overrides = {}) {
  for (const key of Object.keys(transports)) {
    if (key in overrides) {
      transports[key] = overrides[key];
    }
  }
}

export function resetBackupStorageTransports() {
  for (const key of Object.keys(transports)) {
    transports[key] = null;
  }
}

/* ================================================================== *
 * Compression & Checksum Utilities
 * ================================================================== */

export function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function compressSnapshotJson(payloadObj) {
  const json = JSON.stringify(payloadObj);
  const rawBytes = Buffer.byteLength(json, 'utf8');
  const gzBuffer = await gzip(Buffer.from(json, 'utf8'), { level: 6 });
  const checksum = sha256Buffer(gzBuffer);
  return { gzBuffer, checksum, sizeBytes: gzBuffer.length, rawBytes };
}

export async function decompressAndVerifyArchive(gzBuffer, expectedChecksum = null) {
  if (!Buffer.isBuffer(gzBuffer) || gzBuffer.length === 0) {
    throw new Error('Archive buffer is empty.');
  }
  const actualChecksum = sha256Buffer(gzBuffer);
  if (expectedChecksum && actualChecksum !== expectedChecksum) {
    throw new Error(`Archive checksum mismatch (expected ${expectedChecksum.slice(0, 12)}, got ${actualChecksum.slice(0, 12)}).`);
  }
  const raw = await gunzip(gzBuffer);
  const parsed = JSON.parse(raw.toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || !parsed.manifest || !parsed.tables) {
    throw new Error('Archive payload is malformed: missing manifest or tables.');
  }
  return { payload: parsed, checksum: actualChecksum, sizeBytes: gzBuffer.length };
}

/* ================================================================== *
 * Local Archive Vault (HTTP-blocked `data/backups/`)
 * ================================================================== */

export function getBackupVaultDir() {
  const dir = config.backup?.dir || path.join(config.dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function safeVaultPath(fileNameOrPath) {
  const vaultDir = path.resolve(getBackupVaultDir());
  const base = path.basename(String(fileNameOrPath || ''));
  if (!base || base === '.' || base === '..' || !/^[a-zA-Z0-9._-]+$/.test(base)) {
    throw new Error('Invalid backup archive filename.');
  }
  const resolved = path.resolve(vaultDir, base);
  if (!resolved.startsWith(vaultDir + path.sep)) {
    throw new Error('Backup archive path escapes vault directory.');
  }
  return resolved;
}

export function writeLocalArchive(backupId, gzBuffer, expectedChecksum) {
  const fileName = `${backupId}.json.gz`;
  const targetPath = safeVaultPath(fileName);
  const tmpPath = `${targetPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, gzBuffer, { mode: 0o600 });
  fs.renameSync(tmpPath, targetPath);

  // Read-back verification: never mark written until disk content matches checksum.
  const readBack = fs.readFileSync(targetPath);
  const actual = sha256Buffer(readBack);
  if (expectedChecksum && actual !== expectedChecksum) {
    try { fs.unlinkSync(targetPath); } catch {}
    throw new Error('Local archive read-back verification failed: checksum mismatch.');
  }
  return {
    localPath: fileName,
    absolutePath: targetPath,
    sizeBytes: readBack.length,
    checksum: actual,
    verified: true
  };
}

export function readLocalArchive(localPath) {
  const resolved = safeVaultPath(localPath);
  if (!fs.existsSync(resolved)) {
    throw new Error('Local backup archive file not found.');
  }
  return fs.readFileSync(resolved);
}

export function deleteLocalArchive(localPath) {
  if (!localPath) return false;
  try {
    const resolved = safeVaultPath(localPath);
    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
      return true;
    }
  } catch {}
  return false;
}

export function getLocalVaultStats() {
  try {
    const dir = getBackupVaultDir();
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    let count = 0;
    let totalBytes = 0;
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json.gz')) continue;
      const st = fs.statSync(path.join(dir, entry.name));
      count += 1;
      totalBytes += st.size;
    }
    return { healthy: true, dir, fileCount: count, totalBytes };
  } catch (err) {
    return { healthy: false, fileCount: 0, totalBytes: 0, error: err.message };
  }
}

/* ================================================================== *
 * Convex Cloud Archive Storage (`_storage`)
 * ================================================================== */

export async function uploadArchiveToConvex(gzBuffer, expectedChecksum) {
  if (typeof transports.convexUpload === 'function') {
    return await transports.convexUpload(gzBuffer, expectedChecksum);
  }
  if (!config.convex?.cloudUrl || !config.convex?.syncSecret || config.isTest) {
    return { skipped: true, reason: config.isTest ? 'test_mode' : 'convex_not_configured' };
  }
  const uploadUrl = await convexMutation('backups:generateBackupUploadUrl', {});
  if (!uploadUrl) {
    throw new Error('Convex backup upload URL generation failed.');
  }
  const upRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/gzip' },
    body: gzBuffer,
    signal: AbortSignal.timeout(30000)
  });
  if (!upRes.ok) {
    const txt = await upRes.text().catch(() => '');
    throw new Error(`Convex _storage upload failed (HTTP ${upRes.status}): ${txt.slice(0, 160)}`);
  }
  const data = await upRes.json();
  if (!data || !data.storageId) {
    throw new Error('Convex _storage upload returned no storageId.');
  }

  // Destination confirmation: resolve signed URL and confirm readable bytes + checksum.
  const downloadUrl = await convexQuery('backups:getBackupDownloadUrl', { storageId: data.storageId });
  if (!downloadUrl) {
    throw new Error('Convex _storage verification failed: download URL could not be resolved.');
  }
  const verifyRes = await fetch(downloadUrl, { signal: AbortSignal.timeout(20000) });
  if (!verifyRes.ok) {
    throw new Error(`Convex _storage read-back failed (HTTP ${verifyRes.status}).`);
  }
  const verifyBuf = Buffer.from(await verifyRes.arrayBuffer());
  const actualChecksum = sha256Buffer(verifyBuf);
  if (expectedChecksum && actualChecksum !== expectedChecksum) {
    throw new Error('Convex _storage checksum verification failed.');
  }
  return {
    storageId: String(data.storageId),
    sizeBytes: verifyBuf.length,
    checksum: actualChecksum,
    verified: true
  };
}

export async function downloadArchiveFromConvex(storageId) {
  if (typeof transports.convexDownload === 'function') {
    return await transports.convexDownload(storageId);
  }
  if (!storageId) throw new Error('storageId is required.');
  const downloadUrl = await convexQuery('backups:getBackupDownloadUrl', { storageId });
  if (!downloadUrl) throw new Error('Could not resolve Convex backup download URL.');
  const res = await fetch(downloadUrl, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`Convex backup download failed (HTTP ${res.status}).`);
  return Buffer.from(await res.arrayBuffer());
}

export async function deleteArchiveFromConvex(storageId) {
  if (typeof transports.convexDelete === 'function') {
    return await transports.convexDelete(storageId);
  }
  if (!storageId || config.isTest) return false;
  const res = await convexMutation('backups:deleteBackupStorageBlob', { storageId });
  return Boolean(res && res.deleted);
}

export async function checkConvexDestinationHealth() {
  if (typeof transports.convexHealth === 'function') {
    return await transports.convexHealth();
  }
  if (!config.convex?.cloudUrl || !config.convex?.syncSecret) {
    return { configured: false, healthy: false, message: 'CONVEX_URL or SYNC_SECRET not configured' };
  }
  if (config.isTest) {
    return { configured: true, healthy: true, message: 'Convex test mode (local vault active)' };
  }
  const started = Date.now();
  const res = await convexQuery('health:ping', {});
  const latencyMs = Date.now() - started;
  if (res && res.ok) {
    return { configured: true, healthy: true, latencyMs, message: 'Connected & authenticated' };
  }
  return { configured: true, healthy: false, latencyMs, message: 'Convex ping failed or functions not deployed' };
}

/* ================================================================== *
 * Independent S3-Compatible Object Storage (Cloudflare R2 / S3 / B2)
 * Zero-dependency AWS Signature V4 implementation using node:crypto.
 * ================================================================== */

export function isS3Configured() {
  const s3 = config.backup?.s3;
  return Boolean(s3 && s3.endpoint && s3.bucket && s3.accessKeyId && s3.secretAccessKey);
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function buildS3SignedRequest(method, objectKey, bodyBuffer = null, contentType = '') {
  const s3 = config.backup.s3;
  const endpoint = s3.endpoint.replace(/\/+$/, '');
  const bucket = s3.bucket.replace(/^\/+|\/+$/g, '');
  const cleanKey = String(objectKey || '').replace(/^\/+/, '');
  const fullUrl = cleanKey ? `${endpoint}/${bucket}/${cleanKey}` : `${endpoint}/${bucket}`;
  const url = new URL(fullUrl);

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = s3.region || 'auto';
  const service = 's3';

  const payloadHash = bodyBuffer
    ? sha256Buffer(bodyBuffer)
    : sha256Buffer(Buffer.alloc(0));

  const headers = {
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate
  };
  if (contentType) headers['content-type'] = contentType;

  const sortedKeys = Object.keys(headers).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalUri = url.pathname
    .split('/')
    .map((seg) => encodeURIComponent(decodeURIComponent(seg)))
    .join('/');
  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    crypto.createHash('sha256').update(canonicalRequest).digest('hex')
  ].join('\n');

  const kDate = hmacSha256(`AWS4${s3.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  headers.authorization =
    `AWS4-HMAC-SHA256 Credential=${s3.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return { url: fullUrl, headers };
}

export async function uploadArchiveToS3(backupId, gzBuffer, expectedChecksum) {
  if (typeof transports.s3Upload === 'function') {
    return await transports.s3Upload(backupId, gzBuffer, expectedChecksum);
  }
  if (!isS3Configured()) {
    return { skipped: true, reason: 's3_not_configured' };
  }
  const prefix = (config.backup.s3.prefix || 'quantalflow-backups').replace(/^\/+|\/+$/g, '');
  const s3Key = `${prefix}/${backupId}.json.gz`;

  const putReq = buildS3SignedRequest('PUT', s3Key, gzBuffer, 'application/gzip');
  const putRes = await fetch(putReq.url, {
    method: 'PUT',
    headers: putReq.headers,
    body: gzBuffer,
    signal: AbortSignal.timeout(30000)
  });
  if (!putRes.ok) {
    throw new Error(`Off-platform S3/R2 upload failed (HTTP ${putRes.status}).`);
  }

  // Destination confirmation via signed HEAD check.
  const headReq = buildS3SignedRequest('HEAD', s3Key);
  const headRes = await fetch(headReq.url, {
    method: 'HEAD',
    headers: headReq.headers,
    signal: AbortSignal.timeout(15000)
  });
  if (!headRes.ok) {
    throw new Error(`Off-platform S3/R2 verification HEAD failed (HTTP ${headRes.status}).`);
  }
  const remoteLen = Number(headRes.headers.get('content-length') || 0);
  if (remoteLen > 0 && remoteLen !== gzBuffer.length) {
    throw new Error(`Off-platform S3/R2 size mismatch (expected ${gzBuffer.length}, got ${remoteLen}).`);
  }
  return {
    s3Key,
    sizeBytes: gzBuffer.length,
    checksum: expectedChecksum || sha256Buffer(gzBuffer),
    verified: true
  };
}

export async function downloadArchiveFromS3(s3Key) {
  if (typeof transports.s3Download === 'function') {
    return await transports.s3Download(s3Key);
  }
  if (!isS3Configured()) throw new Error('Off-platform S3/R2 storage is not configured.');
  const getReq = buildS3SignedRequest('GET', s3Key);
  const res = await fetch(getReq.url, {
    method: 'GET',
    headers: getReq.headers,
    signal: AbortSignal.timeout(30000)
  });
  if (!res.ok) throw new Error(`Off-platform S3/R2 download failed (HTTP ${res.status}).`);
  return Buffer.from(await res.arrayBuffer());
}

export async function deleteArchiveFromS3(s3Key) {
  if (typeof transports.s3Delete === 'function') {
    return await transports.s3Delete(s3Key);
  }
  if (!isS3Configured() || !s3Key) return false;
  const delReq = buildS3SignedRequest('DELETE', s3Key);
  const res = await fetch(delReq.url, {
    method: 'DELETE',
    headers: delReq.headers,
    signal: AbortSignal.timeout(15000)
  });
  return res.ok || res.status === 404;
}

export async function checkS3DestinationHealth() {
  if (typeof transports.s3Health === 'function') {
    return await transports.s3Health();
  }
  if (!isS3Configured()) {
    return {
      configured: false,
      healthy: false,
      recommended: true,
      message: 'Optional off-platform S3/R2 bucket not configured (set BACKUP_S3_* env vars)'
    };
  }
  try {
    const started = Date.now();
    const headReq = buildS3SignedRequest('HEAD', '');
    const res = await fetch(headReq.url, {
      method: 'HEAD',
      headers: headReq.headers,
      signal: AbortSignal.timeout(10000)
    });
    const latencyMs = Date.now() - started;
    if (res.ok || res.status === 403 || res.status === 404) {
      return {
        configured: true,
        healthy: res.ok,
        latencyMs,
        bucket: config.backup.s3.bucket,
        message: res.ok ? 'Connected & verified' : `Bucket responded HTTP ${res.status}`
      };
    }
    return { configured: true, healthy: false, latencyMs, message: `HTTP ${res.status}` };
  } catch (err) {
    return { configured: true, healthy: false, message: err.message };
  }
}

/* ================================================================== *
 * Cloudinary Media Verification (No Asset Duplication, No Secret Leak)
 * ================================================================== */

export function parseCloudinaryConfig() {
  const m = String(config.cloudinary?.url || '').match(/^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/);
  if (!m) return null;
  return {
    apiKey: m[1],
    apiSecret: m[2],
    cloudName: m[3],
    folder: config.cloudinary?.folder || ''
  };
}

export async function verifyCloudinaryAssets(mediaItems = []) {
  if (typeof transports.cloudinaryVerify === 'function') {
    return await transports.cloudinaryVerify(mediaItems);
  }
  const creds = parseCloudinaryConfig();
  const cloudinaryItems = (mediaItems || []).filter((item) => item && (item.publicId || (item.url && /cloudinary\.com/i.test(item.url))));

  if (!cloudinaryItems.length) {
    return { ok: true, total: 0, verified: 0, missing: 0, errors: [], items: [] };
  }
  if (!creds) {
    return {
      ok: false,
      total: cloudinaryItems.length,
      verified: 0,
      missing: cloudinaryItems.length,
      errors: ['Cloudinary credentials are not configured.'],
      items: cloudinaryItems.map((i) => ({ ...i, verified: false, error: 'not_configured' }))
    };
  }
  if (config.isTest) {
    // In automated test mode without a custom transport override, verify structurally
    // without hitting the live internet.
    const verifiedItems = cloudinaryItems.map((item) => ({
      fileId: item.fileId,
      publicId: item.publicId || '',
      resourceType: item.resourceType || 'image',
      url: item.url || '',
      size: Number(item.size || 0),
      verified: Boolean(item.publicId && item.url),
      method: 'structural_test'
    }));
    const missing = verifiedItems.filter((i) => !i.verified).length;
    return {
      ok: missing === 0,
      total: verifiedItems.length,
      verified: verifiedItems.length - missing,
      missing,
      errors: missing ? ['One or more media records lack publicId or URL.'] : [],
      items: verifiedItems
    };
  }

  const basicAuth = Buffer.from(`${creds.apiKey}:${creds.apiSecret}`).toString('base64');
  const results = [];
  const errors = [];
  let verified = 0;
  let missing = 0;

  // Deduplicate by publicId so we never make redundant checks or duplicate assets.
  const seen = new Map();
  for (const item of cloudinaryItems) {
    const dedupKey = item.publicId || item.url;
    if (seen.has(dedupKey)) {
      const prev = seen.get(dedupKey);
      results.push({ ...prev, fileId: item.fileId });
      if (prev.verified) verified += 1;
      else missing += 1;
      continue;
    }

    let entry = {
      fileId: item.fileId,
      publicId: item.publicId || '',
      resourceType: item.resourceType || 'image',
      url: item.url || '',
      size: Number(item.size || 0),
      etag: '',
      verified: false,
      error: ''
    };

    try {
      let ok = false;
      if (item.publicId) {
        const rt = ['image', 'video', 'raw'].includes(item.resourceType) ? item.resourceType : 'image';
        const apiUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(creds.cloudName)}/resources/${rt}/upload/${encodeURIComponent(item.publicId)}`;
        const res = await fetch(apiUrl, {
          headers: { Authorization: `Basic ${basicAuth}` },
          signal: AbortSignal.timeout(10000)
        });
        if (res.ok) {
          const meta = await res.json();
          ok = true;
          entry.etag = String(meta.etag || '');
          entry.size = Number(meta.bytes || entry.size || 0);
          entry.verified = true;
        } else if (res.status === 404) {
          entry.error = 'Asset not found in Cloudinary (404)';
        }
      }
      if (!ok && !entry.error && item.url) {
        const headRes = await fetch(item.url, { method: 'HEAD', signal: AbortSignal.timeout(10000) });
        if (headRes.ok) {
          entry.verified = true;
          entry.etag = String(headRes.headers.get('etag') || '').replace(/"/g, '');
        } else {
          entry.error = `Cloudinary asset URL returned HTTP ${headRes.status}`;
        }
      }
    } catch (err) {
      entry.error = `Cloudinary verification error: ${err.message}`;
    }

    seen.set(dedupKey, entry);
    results.push(entry);
    if (entry.verified) {
      verified += 1;
    } else {
      missing += 1;
      errors.push(`${item.publicId || item.fileId}: ${entry.error || 'unverified'}`);
    }
  }

  return {
    ok: missing === 0,
    total: results.length,
    verified,
    missing,
    errors,
    items: results
  };
}

export async function checkCloudinaryHealth() {
  if (typeof transports.cloudinaryHealth === 'function') {
    return await transports.cloudinaryHealth();
  }
  const creds = parseCloudinaryConfig();
  if (!creds) {
    return { configured: false, healthy: false, message: 'CLOUDINARY_URL not configured' };
  }
  if (config.isTest) {
    return { configured: true, healthy: true, cloudName: creds.cloudName, message: 'Configured (test mode)' };
  }
  try {
    const started = Date.now();
    const basicAuth = Buffer.from(`${creds.apiKey}:${creds.apiSecret}`).toString('base64');
    const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(creds.cloudName)}/ping`, {
      headers: { Authorization: `Basic ${basicAuth}` },
      signal: AbortSignal.timeout(10000)
    });
    const latencyMs = Date.now() - started;
    return {
      configured: true,
      healthy: res.ok,
      cloudName: creds.cloudName,
      latencyMs,
      message: res.ok ? `Connected (${creds.cloudName})` : `Cloudinary ping HTTP ${res.status}`
    };
  } catch (err) {
    return { configured: true, healthy: false, cloudName: creds.cloudName, message: err.message };
  }
}
