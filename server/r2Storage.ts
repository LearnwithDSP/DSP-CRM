import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const required = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME'] as const;
export const R2_STORAGE_BUCKET = 'r2-primary';

// Isolated in-memory adapter for automated tests only. Production and preview
// deployments always use the real Cloudflare R2 client and credentials.
const testObjects = new Map<string, { body: Buffer; contentType: string }>();
const useInMemoryTestStorage = process.env.NODE_ENV === 'test';

function clean(value: unknown): string {
  return String(value ?? '').trim().replace(/^["']|["']$/g, '');
}
export function isR2Configured(): boolean {
  if (useInMemoryTestStorage) return true;
  return required.every((key) => Boolean(clean(process.env[key]))) &&
    Boolean(clean(process.env.R2_ENDPOINT) || clean(process.env.R2_ACCOUNT_ID));
}
function client(): S3Client {
  if (!isR2Configured()) throw new Error('Cloudflare R2 storage is not configured.');
  const endpoint = clean(process.env.R2_ENDPOINT) ||
    `https://${clean(process.env.R2_ACCOUNT_ID)}.r2.cloudflarestorage.com`;
  return new S3Client({
    region: 'auto',
    endpoint,
    credentials: {
      accessKeyId: clean(process.env.R2_ACCESS_KEY_ID),
      secretAccessKey: clean(process.env.R2_SECRET_ACCESS_KEY),
    },
  });
}
function bucket(): string {
  const value = clean(process.env.R2_BUCKET_NAME);
  if (!value) throw new Error('Cloudflare R2 bucket is not configured.');
  return value;
}
export async function putR2Object(key: string, body: Buffer, contentType: string) {
  if (useInMemoryTestStorage) {
    testObjects.set(key, { body: Buffer.from(body), contentType });
    return;
  }
  const configuredEndpoint = clean(process.env.R2_ENDPOINT) ||
    `https://${clean(process.env.R2_ACCOUNT_ID)}.r2.cloudflarestorage.com`;
  const configuredBucket = bucket();
  try {
    await client().send(new PutObjectCommand({
      Bucket: configuredBucket, Key: key, Body: body, ContentType: contentType,
      ContentLength: body.length,
    }));
  } catch (err: any) {
    const metadata = err?.$metadata || {};
    const response = err?.$response;
    const headers = response?.headers || {};
    // Read only a bounded portion of the provider's XML error body. Extract
    // allow-listed diagnostic fields; never log the raw body, object key or credentials.
    let responseBody = '';
    try {
      const body = response?.body;
      if (body && typeof body[Symbol.asyncIterator] === 'function') {
        const chunks: Buffer[] = [];
        let total = 0;
        for await (const chunk of body) {
          const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          const remaining = 8192 - total;
          if (remaining <= 0) break;
          chunks.push(part.subarray(0, remaining));
          total += Math.min(part.length, remaining);
          if (total >= 8192) break;
        }
        responseBody = Buffer.concat(chunks).toString('utf8');
      }
    } catch {
      responseBody = '';
    }
    const xmlField = (name: string): string | null => {
      const match = responseBody.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i'));
      return match?.[1]?.replace(/&amp;/g, '&').replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
        .replace(/[\\r\\n\\t]+/g, ' ').trim().slice(0, 300) || null;
    };
    // Diagnostic only: test bucket-level ListBucket access after a failed PutObject.
    let listAccess: 'allowed' | 'denied' | 'error' = 'error';
    let listErrorCode: string | null = null;
    let listHttpStatus: number | null = null;
    try {
      await client().send(new ListObjectsV2Command({ Bucket: configuredBucket, MaxKeys: 1 }));
      listAccess = 'allowed';
    } catch (listErr: any) {
      listAccess = 'denied';
      const listMeta = listErr?.$metadata || {};
      listErrorCode = String(listErr?.Code || listErr?.code || listErr?.name || 'Error').slice(0, 100);
      listHttpStatus = Number.isFinite(Number(listMeta.httpStatusCode)) ? Number(listMeta.httpStatusCode) : null;
    }
    let endpointHost: string | null = null;
    try { endpointHost = new URL(configuredEndpoint).host; } catch { endpointHost = 'invalid-endpoint'; }
    const safeHeader = (name: string): string | null => {
      const value = headers[name] ?? headers[name.toLowerCase()];
      return value == null ? null : String(value).slice(0, 200);
    };
    console.error('[r2.put-object] failed', JSON.stringify({
      operation: 'PutObject',
      endpointHost,
      bucket: configuredBucket,
      region: 'auto',
      listAccess,
      listErrorCode,
      listHttpStatus,
      hasAccessKeyId: Boolean(clean(process.env.R2_ACCESS_KEY_ID)),
      hasSecretAccessKey: Boolean(clean(process.env.R2_SECRET_ACCESS_KEY)),
      errorName: String(err?.name || 'Error').slice(0, 100),
      errorMessage: String(err?.message || 'Unknown error').slice(0, 300),
      providerCode: String(err?.Code || err?.code || xmlField('Code') || '').slice(0, 100) || null,
      providerMessage: xmlField('Message'),
      providerRegion: xmlField('Region'),
      providerRequestId: xmlField('RequestId'),
      providerHostId: xmlField('HostId'),
      responseHeaders: {
        requestId: safeHeader('x-amz-request-id'),
        extendedRequestId: safeHeader('x-amz-id-2'),
        cloudflareRay: safeHeader('cf-ray'),
        bucketRegion: safeHeader('x-amz-bucket-region'),
        server: safeHeader('server'),
        contentType: safeHeader('content-type'),
      },
      httpStatusCode: Number.isFinite(Number(metadata.httpStatusCode)) ? Number(metadata.httpStatusCode) : null,
      requestId: String(metadata.requestId || '').slice(0, 120) || null,
      extendedRequestId: String(metadata.extendedRequestId || '').slice(0, 120) || null,
    }));
    throw err;
  }
}
export async function getR2Object(key: string): Promise<Buffer> {
  if (useInMemoryTestStorage) {
    const stored = testObjects.get(key);
    if (!stored) throw new Error('Stored media is unavailable.');
    return Buffer.from(stored.body);
  }
  const result = await client().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  if (!result.Body) throw new Error('Stored media is unavailable.');
  return Buffer.from(await result.Body.transformToByteArray());
}
export async function deleteR2Object(key: string): Promise<void> {
  if (useInMemoryTestStorage) {
    testObjects.delete(key);
    return;
  }
  await client().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
}
export async function headR2Object(key: string) {
  if (useInMemoryTestStorage) {
    const stored = testObjects.get(key);
    if (!stored) throw new Error('Stored media is unavailable.');
    return { ContentLength: stored.body.length, ContentType: stored.contentType };
  }
  return client().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
}
export async function createR2MultipartUpload(key: string, contentType: string) {
  const result = await client().send(new CreateMultipartUploadCommand({
    Bucket: bucket(), Key: key, ContentType: contentType,
  }));
  if (!result.UploadId) throw new Error('Unable to create multipart upload.');
  return result.UploadId;
}
export async function signR2UploadPart(key: string, uploadId: string, partNumber: number, expiresIn = 900) {
  return getSignedUrl(client(), new UploadPartCommand({
    Bucket: bucket(), Key: key, UploadId: uploadId, PartNumber: partNumber,
  }), { expiresIn });
}
export async function signR2DownloadUrl(key: string, expiresIn = 600): Promise<string> {
  if (useInMemoryTestStorage) throw new Error('Signed R2 URLs are unavailable in test storage.');
  return getSignedUrl(client(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn });
}
export async function completeR2MultipartUpload(
  key: string, uploadId: string, parts: Array<{ ETag: string; PartNumber: number }>
) {
  return client().send(new CompleteMultipartUploadCommand({
    Bucket: bucket(), Key: key, UploadId: uploadId,
    MultipartUpload: { Parts: parts.sort((a, b) => a.PartNumber - b.PartNumber) },
  }));
}
export async function abortR2MultipartUpload(key: string, uploadId: string) {
  await client().send(new AbortMultipartUploadCommand({ Bucket: bucket(), Key: key, UploadId: uploadId }));
}
