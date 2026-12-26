import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import type { CloudBackupProvidersStatus } from '../src/types';
import { cleanEnvSecret } from './security';

export type CloudBackupSlot = 'latest_complete' | 'previous_good';

const SLOT_DOC_IDS: Record<CloudBackupSlot, string> = {
  latest_complete: 'latest_complete_backup',
  previous_good: 'previous_good_backup',
};

const CHUNK_CHAR_LIMIT = 600_000;

interface R2Config {
  endpointUrl: URL;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  prefix: string;
}

function getR2Config(): R2Config | null {
  const accessKeyId = cleanEnvSecret(process.env.R2_ACCESS_KEY_ID);
  const secretAccessKey = cleanEnvSecret(process.env.R2_SECRET_ACCESS_KEY);
  const bucket = cleanEnvSecret(process.env.R2_BUCKET_NAME);
  const rawEndpoint = cleanEnvSecret(process.env.R2_ENDPOINT);
  const accountId =
    cleanEnvSecret(process.env.R2_ACCOUNT_ID) || cleanEnvSecret(process.env.CLOUDFLARE_ACCOUNT_ID);

  if (!accessKeyId || !secretAccessKey || !bucket) return null;
  const endpointStr = rawEndpoint || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');
  if (!endpointStr) return null;

  try {
    const endpointUrl = new URL(endpointStr);
    const prefix = (cleanEnvSecret(process.env.R2_PREFIX) || 'dastaan-m-plus-backups')
      .replace(/^\/+|\/+$/g, '');
    return { endpointUrl, bucket, accessKeyId, secretAccessKey, prefix };
  } catch {
    return null;
  }
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeRfc3986Path(pathname: string): string {
  return pathname
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

async function signedR2Request(
  cfg: R2Config,
  method: 'PUT' | 'GET' | 'HEAD' | 'DELETE',
  objectKey: string,
  body?: Buffer,
  contentType = 'application/octet-stream'
): Promise<Response> {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';

  const basePath = cfg.endpointUrl.pathname.replace(/\/+$/, '');
  const fullPath = encodeRfc3986Path(
    `${basePath}/${cfg.bucket}/${cfg.prefix}/${objectKey}`.replace(/\/+/g, '/')
  );
  const url = `${cfg.endpointUrl.origin}${fullPath}`;
  const payloadHash = sha256Hex(body || Buffer.alloc(0));

  const headersMap: Record<string, string> = {
    host: cfg.endpointUrl.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (method === 'PUT' && body) {
    headersMap['content-type'] = contentType;
  }

  const sortedKeys = Object.keys(headersMap).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headersMap[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    method,
    fullPath,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authHeader = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return fetch(url, {
    method,
    headers: {
      ...headersMap,
      Authorization: authHeader,
    },
    body: body ? new Uint8Array(body) : undefined,
    signal: AbortSignal.timeout(25000),
  });
}

export interface R2VerificationResult {
  configured: boolean;
  verified: boolean;
  checkedAt: string;
  uploadOk: boolean;
  readOk: boolean;
  deleteOk: boolean;
  error?: string;
}

let cachedR2Verification: { result: R2VerificationResult; atMs: number } | null = null;

export function getCachedR2Verification(): R2VerificationResult {
  const configured = Boolean(getR2Config());
  if (!configured) {
    return {
      configured: false,
      verified: false,
      checkedAt: new Date().toISOString(),
      uploadOk: false,
      readOk: false,
      deleteOk: false,
      error: 'Cloudflare R2 credentials (R2_BUCKET_NAME, R2_ACCOUNT_ID/R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) are not configured on the server.',
    };
  }
  if (cachedR2Verification && Date.now() - cachedR2Verification.atMs < 5 * 60_000) {
    return cachedR2Verification.result;
  }
  return {
    configured: true,
    verified: false,
    checkedAt: '',
    uploadOk: false,
    readOk: false,
    deleteOk: false,
    error: 'Credentials present — click Verify R2 to test live upload, read, and delete permissions.',
  };
}

/**
 * Runs a real PUT -> GET (byte-match) -> DELETE probe against Cloudflare R2.
 * Never reports verified=true unless every permission actually succeeds.
 */
export async function verifyR2StorageConnection(): Promise<R2VerificationResult> {
  const checkedAt = new Date().toISOString();
  const cfg = getR2Config();
  if (!cfg) {
    const result: R2VerificationResult = {
      configured: false,
      verified: false,
      checkedAt,
      uploadOk: false,
      readOk: false,
      deleteOk: false,
      error: 'Cloudflare R2 environment credentials are not configured.',
    };
    cachedR2Verification = { result, atMs: Date.now() };
    return result;
  }

  const probeKey = `_health/probe-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.txt`;
  const payload = Buffer.from(`dastaan-r2-probe:${checkedAt}`, 'utf8');
  let uploadOk = false;
  let readOk = false;
  let deleteOk = false;
  let error: string | undefined;

  try {
    const putResp = await signedR2Request(cfg, 'PUT', probeKey, payload, 'text/plain');
    uploadOk = putResp.ok;
    if (!uploadOk) {
      error = `R2 PUT failed (HTTP ${putResp.status}).`;
    } else {
      const getResp = await signedR2Request(cfg, 'GET', probeKey);
      if (getResp.ok) {
        const received = Buffer.from(await getResp.arrayBuffer());
        readOk = received.equals(payload);
        if (!readOk) error = 'R2 GET returned mismatched bytes.';
      } else {
        error = `R2 GET failed (HTTP ${getResp.status}).`;
      }
      const delResp = await signedR2Request(cfg, 'DELETE', probeKey);
      deleteOk = delResp.ok || delResp.status === 204;
      if (!deleteOk && !error) error = `R2 DELETE failed (HTTP ${delResp.status}).`;
    }
  } catch (err) {
    error = err instanceof Error ? err.message : 'R2 connectivity test failed.';
  }

  const result: R2VerificationResult = {
    configured: true,
    verified: uploadOk && readOk && deleteOk,
    checkedAt,
    uploadOk,
    readOk,
    deleteOk,
    error,
  };
  cachedR2Verification = { result, atMs: Date.now() };
  return result;
}

function loadFirebaseConfig(): { projectId?: string; firestoreDatabaseId?: string } | null {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
      projectId?: string;
      firestoreDatabaseId?: string;
    };
    return parsed?.projectId ? parsed : null;
  } catch {
    return null;
  }
}

function getFirestoreBaseInfo(): { projectId: string; databaseId: string; docsBaseUrl: string } | null {
  const fb = loadFirebaseConfig();
  if (!fb?.projectId) return null;
  const databaseId = fb.firestoreDatabaseId || '(default)';
  const docsBaseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    fb.projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents`;
  return { projectId: fb.projectId, databaseId, docsBaseUrl };
}

export function getCloudProvidersStatus(
  firebaseIdToken?: string | null,
  cloudSyncedAt?: string | null
): CloudBackupProvidersStatus {
  const r2Configured = Boolean(getR2Config());
  const fsInfo = getFirestoreBaseInfo();
  const firestoreConfigured = Boolean(fsInfo);
  const firestoreAuthReady = Boolean(fsInfo && firebaseIdToken && firebaseIdToken.length > 20);

  const activeProviders: ('local' | 'r2' | 'firestore')[] = ['local'];
  if (r2Configured) activeProviders.push('r2');
  if (firestoreAuthReady) activeProviders.push('firestore');

  let primaryCloudLabel = 'Local Server Verified Storage';
  if (r2Configured && firestoreConfigured) {
    primaryCloudLabel = 'Cloudflare R2 + Firebase Firestore Cloud';
  } else if (r2Configured) {
    primaryCloudLabel = 'Cloudflare R2 Cloud Object Storage';
  } else if (firestoreConfigured) {
    primaryCloudLabel = 'Firebase Firestore Cloud Backup';
  }

  return {
    r2Configured,
    firestoreConfigured,
    firestoreAuthReady,
    activeProviders,
    primaryCloudLabel,
    cloudSyncedAt: cloudSyncedAt || null,
  };
}

export interface CloudUploadMetadata {
  label: string;
  sha256: string;
  sizeBytes: number;
  schemaVersion: number;
  summaryJson: string;
  actorEmail?: string;
}

export interface CloudSlotSummary {
  slot: CloudBackupSlot;
  exists: boolean;
  source: 'r2' | 'firestore' | 'none';
  label?: string;
  sha256?: string;
  sizeBytes?: number;
  createdAt?: string;
  counts?: {
    content?: number;
    dramas?: number;
    movies?: number;
    osts?: number;
    episodes?: number;
    publishedContent?: number;
    publishedEpisodes?: number;
    promos?: number;
    channels?: number;
  };
  error?: string;
}

export async function inspectCloudBackupSlotMetadata(
  slot: CloudBackupSlot,
  firebaseIdToken?: string | null
): Promise<CloudSlotSummary> {
  const fsInfo = getFirestoreBaseInfo();
  if (fsInfo && firebaseIdToken && firebaseIdToken.length > 20) {
    try {
      const docId = SLOT_DOC_IDS[slot];
      const metaResp = await fetch(
        `${fsInfo.docsBaseUrl}/system_backups/${encodeURIComponent(docId)}`,
        {
          headers: { Authorization: `Bearer ${firebaseIdToken}` },
          signal: AbortSignal.timeout(10000),
        }
      );
      if (metaResp.ok) {
        const docJson = (await metaResp.json()) as {
          fields?: {
            label?: { stringValue?: string };
            sha256?: { stringValue?: string };
            sizeBytes?: { integerValue?: string };
            summaryJson?: { stringValue?: string };
          };
          updateTime?: string;
        };
        let parsedSummary: { createdAt?: string; counts?: CloudSlotSummary['counts'] } = {};
        try {
          if (docJson.fields?.summaryJson?.stringValue) {
            parsedSummary = JSON.parse(docJson.fields.summaryJson.stringValue);
          }
        } catch {
          // ignore invalid summaryJson
        }
        return {
          slot,
          exists: true,
          source: 'firestore',
          label: docJson.fields?.label?.stringValue,
          sha256: docJson.fields?.sha256?.stringValue,
          sizeBytes: Number(docJson.fields?.sizeBytes?.integerValue || '0') || undefined,
          createdAt: parsedSummary.createdAt || docJson.updateTime,
          counts: parsedSummary.counts,
        };
      }
      if (metaResp.status === 404) {
        return { slot, exists: false, source: 'firestore' };
      }
      return {
        slot,
        exists: false,
        source: 'firestore',
        error: `Firestore metadata check returned HTTP ${metaResp.status}.`,
      };
    } catch (err) {
      return {
        slot,
        exists: false,
        source: 'firestore',
        error: err instanceof Error ? err.message : 'Firestore metadata check failed.',
      };
    }
  }

  const r2 = getR2Config();
  if (r2) {
    try {
      const metaResp = await signedR2Request(r2, 'GET', `${SLOT_DOC_IDS[slot]}.meta.json`);
      if (metaResp.ok) {
        const json = (await metaResp.json()) as {
          label?: string;
          sha256?: string;
          sizeBytes?: number;
          updatedAt?: string;
        };
        return {
          slot,
          exists: true,
          source: 'r2',
          label: json.label,
          sha256: json.sha256,
          sizeBytes: json.sizeBytes,
          createdAt: json.updatedAt,
        };
      }
    } catch {
      // ignore R2 metadata check failure
    }
  }

  return {
    slot,
    exists: false,
    source: 'none',
    error: 'Owner Google sign-in or R2 credentials required to inspect cloud backups.',
  };
}

export interface CloudUploadResult {
  r2Uploaded: boolean;
  firestoreUploaded: boolean;
  uploadedProviders: ('local' | 'r2' | 'firestore')[];
  warnings: string[];
}

export async function uploadCloudBackupBundle(
  slot: CloudBackupSlot,
  envelopeJson: string,
  meta: CloudUploadMetadata,
  firebaseIdToken?: string | null,
  options?: { allowSmallerCloudOverwrite?: boolean }
): Promise<CloudUploadResult> {
  const uploadedProviders: ('local' | 'r2' | 'firestore')[] = ['local'];
  const warnings: string[] = [];
  let r2Uploaded = false;
  let firestoreUploaded = false;

  // Guard against overwriting a larger remote Firestore backup slot with a smaller snapshot unless explicitly allowed
  if (!options?.allowSmallerCloudOverwrite && firebaseIdToken && firebaseIdToken.length > 20) {
    try {
      let localCounts: { content?: number; episodes?: number } = {};
      try {
        localCounts = (JSON.parse(meta.summaryJson) as { counts?: { content?: number; episodes?: number } })?.counts || {};
      } catch {
        localCounts = {};
      }
      const remoteMeta = await inspectCloudBackupSlotMetadata(slot, firebaseIdToken);
      const remoteContent = Number(remoteMeta.counts?.content || 0);
      const remoteEpisodes = Number(remoteMeta.counts?.episodes || 0);
      const localContent = Number(localCounts.content || 0);
      const localEpisodes = Number(localCounts.episodes || 0);
      if (
        remoteMeta.exists &&
        ((remoteContent >= 20 && localContent < Math.floor(remoteContent * 0.85)) ||
          (remoteEpisodes >= 200 && localEpisodes < Math.floor(remoteEpisodes * 0.85)))
      ) {
        warnings.push(
          `Cloud Safety Guard preserved larger ${slot} Firestore backup (${remoteContent} titles, ${remoteEpisodes} episodes) instead of overwriting it with ${localContent} titles / ${localEpisodes} episodes.`
        );
        return {
          r2Uploaded: false,
          firestoreUploaded: false,
          uploadedProviders,
          warnings,
        };
      }
    } catch {
      // non-fatal guard check
    }
  }

  const rawBuf = Buffer.from(envelopeJson, 'utf8');
  const gzBuf = zlib.gzipSync(rawBuf, { level: 6 });

  // 1. Cloudflare R2 Upload (when R2 credentials are configured)
  const r2 = getR2Config();
  if (r2) {
    try {
      const objectKey = `${SLOT_DOC_IDS[slot]}.json.gz`;
      const putResp = await signedR2Request(r2, 'PUT', objectKey, gzBuf, 'application/gzip');
      if (!putResp.ok) {
        const errBody = await putResp.text().catch(() => '');
        warnings.push(`R2 upload failed (HTTP ${putResp.status}): ${errBody.slice(0, 140)}`);
      } else {
        const metaResp = await signedR2Request(
          r2,
          'PUT',
          `${SLOT_DOC_IDS[slot]}.meta.json`,
          Buffer.from(
            JSON.stringify({
              slot,
              label: meta.label,
              sha256: meta.sha256,
              sizeBytes: meta.sizeBytes,
              gzipBytes: gzBuf.length,
              updatedAt: new Date().toISOString(),
            }),
            'utf8'
          ),
          'application/json'
        );
        if (metaResp.ok) {
          r2Uploaded = true;
          uploadedProviders.push('r2');
        }
      }
    } catch (err) {
      warnings.push(err instanceof Error ? `R2 upload error: ${err.message}` : 'R2 upload error.');
    }
  }

  // 2. Firebase Firestore Cloud Backup (compressed & chunked via Owner Firebase ID token)
  const fsInfo = getFirestoreBaseInfo();
  if (fsInfo && firebaseIdToken && firebaseIdToken.length > 20) {
    try {
      const b64 = gzBuf.toString('base64');
      const chunks: string[] = [];
      for (let i = 0; i < b64.length; i += CHUNK_CHAR_LIMIT) {
        chunks.push(b64.slice(i, i + CHUNK_CHAR_LIMIT));
      }
      if (chunks.length === 0) chunks.push(b64);

      const docId = SLOT_DOC_IDS[slot];
      const docPathPrefix = `projects/${fsInfo.projectId}/databases/${fsInfo.databaseId}/documents`;

      const commitWrites: unknown[] = [
        {
          update: {
            name: `${docPathPrefix}/system_backups/${docId}`,
            fields: {
              id: { stringValue: docId },
              slot: { stringValue: slot },
              label: { stringValue: meta.label.slice(0, 160) },
              sha256: { stringValue: meta.sha256 },
              sizeBytes: { integerValue: String(meta.sizeBytes) },
              chunkCount: { integerValue: String(chunks.length) },
              schemaVersion: { integerValue: String(meta.schemaVersion) },
              summaryJson: { stringValue: meta.summaryJson.slice(0, 32000) },
              ...(meta.actorEmail ? { actorEmail: { stringValue: meta.actorEmail.slice(0, 254) } } : {}),
            },
          },
          updateTransforms: [
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      ];

      chunks.forEach((chunkData, idx) => {
        const chunkId = `c_${String(idx).padStart(4, '0')}`;
        commitWrites.push({
          update: {
            name: `${docPathPrefix}/system_backups/${docId}/chunks/${chunkId}`,
            fields: {
              id: { stringValue: chunkId },
              backupId: { stringValue: docId },
              index: { integerValue: String(idx) },
              dataB64: { stringValue: chunkData },
            },
          },
          updateTransforms: [
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        });
      });

      // Commit parent + up to 8 chunks per Firestore commit call to stay comfortably under request size limits
      const batchSize = 8;
      let commitFailed = false;
      for (let start = 0; start < commitWrites.length; start += batchSize) {
        const slice = commitWrites.slice(start, start + batchSize);
        const resp = await fetch(`${fsInfo.docsBaseUrl}:commit`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${firebaseIdToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ writes: slice }),
          signal: AbortSignal.timeout(25000),
        });
        if (!resp.ok) {
          const errTxt = await resp.text().catch(() => '');
          warnings.push(`Firestore cloud backup failed (HTTP ${resp.status}): ${errTxt.slice(0, 180)}`);
          commitFailed = true;
          break;
        }
      }

      if (!commitFailed) {
        firestoreUploaded = true;
        uploadedProviders.push('firestore');
      }
    } catch (err) {
      warnings.push(
        err instanceof Error ? `Firestore backup error: ${err.message}` : 'Firestore backup error.'
      );
    }
  } else if (fsInfo && !firebaseIdToken) {
    warnings.push('Firebase session token unavailable for Firestore cloud mirror (saved locally).');
  }

  return {
    r2Uploaded,
    firestoreUploaded,
    uploadedProviders,
    warnings,
  };
}

export async function downloadCloudBackupBundle(
  slot: CloudBackupSlot,
  firebaseIdToken?: string | null
): Promise<{
  ok: boolean;
  source?: 'r2' | 'firestore';
  envelopeJson?: string;
  expectedSha256?: string;
  error?: string;
}> {
  const r2 = getR2Config();
  if (r2) {
    try {
      const objectKey = `${SLOT_DOC_IDS[slot]}.json.gz`;
      const resp = await signedR2Request(r2, 'GET', objectKey);
      if (resp.ok) {
        const gzBuf = Buffer.from(await resp.arrayBuffer());
        const jsonBuf = zlib.gunzipSync(gzBuf);
        return {
          ok: true,
          source: 'r2',
          envelopeJson: jsonBuf.toString('utf8'),
        };
      }
    } catch {
      // fall through to Firestore cloud backup
    }
  }

  const fsInfo = getFirestoreBaseInfo();
  if (fsInfo && firebaseIdToken && firebaseIdToken.length > 20) {
    try {
      const docId = SLOT_DOC_IDS[slot];
      const metaResp = await fetch(
        `${fsInfo.docsBaseUrl}/system_backups/${encodeURIComponent(docId)}`,
        {
          headers: { Authorization: `Bearer ${firebaseIdToken}` },
          signal: AbortSignal.timeout(15000),
        }
      );
      if (!metaResp.ok) {
        return { ok: false, error: `Firestore cloud backup not found (HTTP ${metaResp.status}).` };
      }
      const metaDoc = (await metaResp.json()) as {
        fields?: {
          sha256?: { stringValue?: string };
          chunkCount?: { integerValue?: string };
        };
      };
      const expectedSha = metaDoc.fields?.sha256?.stringValue || '';
      const chunkCount = Math.max(1, Number(metaDoc.fields?.chunkCount?.integerValue || '1'));

      const chunkStrings: string[] = [];
      for (let i = 0; i < chunkCount; i++) {
        const chunkId = `c_${String(i).padStart(4, '0')}`;
        const chunkResp = await fetch(
          `${fsInfo.docsBaseUrl}/system_backups/${encodeURIComponent(
            docId
          )}/chunks/${encodeURIComponent(chunkId)}`,
          {
            headers: { Authorization: `Bearer ${firebaseIdToken}` },
            signal: AbortSignal.timeout(15000),
          }
        );
        if (!chunkResp.ok) {
          return {
            ok: false,
            error: `Missing cloud backup chunk ${chunkId} (HTTP ${chunkResp.status}).`,
          };
        }
        const chunkJson = (await chunkResp.json()) as {
          fields?: { dataB64?: { stringValue?: string } };
        };
        const part = chunkJson.fields?.dataB64?.stringValue || '';
        if (!part) {
          return { ok: false, error: `Empty cloud backup chunk ${chunkId}.` };
        }
        chunkStrings.push(part);
      }

      const fullB64 = chunkStrings.join('');
      const gzBuf = Buffer.from(fullB64, 'base64');
      const jsonBuf = zlib.gunzipSync(gzBuf);
      return {
        ok: true,
        source: 'firestore',
        envelopeJson: jsonBuf.toString('utf8'),
        expectedSha256: expectedSha || undefined,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to download Firestore cloud backup.',
      };
    }
  }

  return { ok: false, error: 'No cloud backup provider available.' };
}

export async function verifyCloudBackupBundleReadability(
  slot: CloudBackupSlot,
  expectedSha256: string,
  firebaseIdToken?: string | null
): Promise<{ ok: boolean; providersVerified: ('r2' | 'firestore')[] }> {
  const verified: ('r2' | 'firestore')[] = [];

  const r2 = getR2Config();
  if (r2) {
    try {
      const headResp = await signedR2Request(r2, 'HEAD', `${SLOT_DOC_IDS[slot]}.json.gz`);
      if (headResp.ok) {
        verified.push('r2');
      }
    } catch {
      // ignore R2 head failure
    }
  }

  const fsInfo = getFirestoreBaseInfo();
  if (fsInfo && firebaseIdToken && firebaseIdToken.length > 20) {
    try {
      const docId = SLOT_DOC_IDS[slot];
      const metaResp = await fetch(
        `${fsInfo.docsBaseUrl}/system_backups/${encodeURIComponent(docId)}`,
        {
          headers: { Authorization: `Bearer ${firebaseIdToken}` },
          signal: AbortSignal.timeout(10000),
        }
      );
      if (metaResp.ok) {
        const docJson = (await metaResp.json()) as {
          fields?: { sha256?: { stringValue?: string } };
        };
        if (docJson.fields?.sha256?.stringValue === expectedSha256) {
          verified.push('firestore');
        }
      }
    } catch {
      // ignore Firestore check failure
    }
  }

  return { ok: verified.length > 0, providersVerified: verified };
}

export async function uploadMediaFileToR2(
  filename: string,
  buffer: Buffer,
  contentType = 'image/jpeg'
): Promise<boolean> {
  if (!filename || !/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|gif|avif)$/i.test(filename)) {
    return false;
  }
  const r2 = getR2Config();
  if (!r2 || buffer.length === 0) return false;
  try {
    const resp = await signedR2Request(r2, 'PUT', `media/${filename}`, buffer, contentType);
    return resp.ok;
  } catch {
    return false;
  }
}

export async function downloadMediaFileFromR2(
  filename: string
): Promise<{ buffer: Buffer; contentType: string } | null> {
  if (!filename || !/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|gif|avif)$/i.test(filename)) {
    return null;
  }
  const r2 = getR2Config();
  if (!r2) return null;
  try {
    const resp = await signedR2Request(r2, 'GET', `media/${filename}`);
    if (!resp.ok) return null;
    const buffer = Buffer.from(await resp.arrayBuffer());
    if (buffer.length === 0) return null;
    const contentType = resp.headers.get('content-type') || 'image/jpeg';
    return { buffer, contentType };
  } catch {
    return null;
  }
}

