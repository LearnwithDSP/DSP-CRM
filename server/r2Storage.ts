import crypto from 'node:crypto';
import { Readable } from 'node:stream';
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
const diagEnvKeys = [
  'R2_ACCOUNT_ID',
  'R2_BUCKET_NAME',
  'R2_ENDPOINT',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
] as const;

export const R2_STORAGE_BUCKET = 'r2-primary';
const DIAGNOSTIC_PREFIX = '_r2-diagnostics/';
const MAX_ERROR_BODY_BYTES = 16 * 1024;
const MAX_ERROR_READ_TIMEOUT_MS = 2000;
export const DEFAULT_R2_DIAG_OPERATION_TIMEOUT_MS = 4000;
export const DEFAULT_R2_DIAG_TOTAL_TIMEOUT_MS = 18000;
export const DEFAULT_R2_DIAG_CLEANUP_TIMEOUT_MS = 2500;

// Isolated in-memory adapter for automated tests only. Production and preview
// deployments always use the real Cloudflare R2 client and credentials.
const testObjects = new Map<string, { body: Buffer; contentType: string }>();
const useInMemoryTestStorage = process.env.NODE_ENV === 'test';

export interface R2SafeResponseHeaders {
  requestId: string | null;
  extendedRequestId: string | null;
  cloudflareRay: string | null;
  bucketRegion: string | null;
  server: string | null;
  contentType: string | null;
  date: string | null;
}

export interface R2SafeErrorSnapshot {
  operation: string;
  endpointHost: string | null;
  forcePathStyle: boolean;
  httpStatusCode: number | null;
  errorName: string | null;
  errorMessage: string | null;
  providerCode: string | null;
  providerMessage: string | null;
  providerRegion: string | null;
  providerRequestId: string | null;
  providerHostId: string | null;
  responseHeaders: R2SafeResponseHeaders;
  requestId: string | null;
  extendedRequestId: string | null;
}

export interface R2EndpointInfo {
  isValid: boolean;
  endpoint: string | null;
  endpointHost: string | null;
  endpointHadPath: boolean;
  usesEuJurisdiction: boolean;
  source: 'R2_ENDPOINT' | 'R2_ACCOUNT_ID' | 'override' | 'missing';
}

export interface R2EnvFieldInspection {
  present: boolean;
  length: number;
  hasLeadingOrTrailingWhitespace: boolean;
  hasSurroundingQuotes: boolean;
}

export interface R2DiagnosticOperationResult {
  operation: 'PutObject' | 'GetObject' | 'ListObjectsV2' | 'DeleteObject';
  ok: boolean;
  skipped?: boolean;
  timedOut?: boolean;
  durationMs: number;
  httpStatusCode: number | null;
  errorName: string | null;
  providerCode: string | null;
  providerMessage: string | null;
  providerRegion: string | null;
  providerRequestId: string | null;
  providerHostId: string | null;
  responseHeaders: R2SafeResponseHeaders | null;
}

export interface R2DiagnosticsReport {
  requestId?: string;
  configured: boolean;
  timestamp: string;
  totalDurationMs: number;
  timedOut: boolean;
  timeoutMs: number;
  operationTimeoutMs: number;
  cleanupAttempted: boolean;
  cleanupSucceeded: boolean | null;
  endpointInfo: Omit<R2EndpointInfo, 'endpoint'>;
  bucketConfigured: boolean;
  forcePathStylePrimary: boolean;
  env: Record<(typeof diagEnvKeys)[number], R2EnvFieldInspection>;
  results: R2DiagnosticOperationResult[];
  alternateAddressingProbe?: {
    forcePathStyle: boolean;
    operation: 'PutObject';
    ok: boolean;
    timedOut?: boolean;
    durationMs?: number;
    httpStatusCode: number | null;
    providerCode: string | null;
    providerMessage: string | null;
    providerRegion: string | null;
    providerRequestId: string | null;
    cloudflareRay: string | null;
  };
}

function clean(value: unknown): string {
  return String(value ?? '').trim().replace(/^["']|["']$/g, '');
}

function isAllowedEndpointProtocol(parsed: URL): boolean {
  if (parsed.protocol === 'https:') return true;
  if (
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
  ) {
    return true;
  }
  return false;
}

function inspectEnvVar(raw: string | undefined): R2EnvFieldInspection {
  const value = raw ?? '';
  const trimmed = value.trim();
  const hasSurroundingQuotes =
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")));
  return {
    present: Boolean(clean(value)),
    length: value.length,
    hasLeadingOrTrailingWhitespace: value.length !== trimmed.length,
    hasSurroundingQuotes,
  };
}

export function inspectR2Env(): Record<(typeof diagEnvKeys)[number], R2EnvFieldInspection> {
  return {
    R2_ACCOUNT_ID: inspectEnvVar(process.env.R2_ACCOUNT_ID),
    R2_BUCKET_NAME: inspectEnvVar(process.env.R2_BUCKET_NAME),
    R2_ENDPOINT: inspectEnvVar(process.env.R2_ENDPOINT),
    R2_ACCESS_KEY_ID: inspectEnvVar(process.env.R2_ACCESS_KEY_ID),
    R2_SECRET_ACCESS_KEY: inspectEnvVar(process.env.R2_SECRET_ACCESS_KEY),
  };
}

export function resolveR2EndpointInfo(endpointOverride?: string): R2EndpointInfo {
  const overrideValue = clean(endpointOverride);
  const envEndpoint = clean(process.env.R2_ENDPOINT);
  const accountId = clean(process.env.R2_ACCOUNT_ID);

  let raw = '';
  let source: R2EndpointInfo['source'] = 'missing';
  if (overrideValue) {
    raw = overrideValue;
    source = 'override';
  } else if (envEndpoint) {
    raw = envEndpoint;
    source = 'R2_ENDPOINT';
  } else if (accountId) {
    raw = `https://${accountId}.r2.cloudflarestorage.com`;
    source = 'R2_ACCOUNT_ID';
  }

  if (!raw) {
    return {
      isValid: false,
      endpoint: null,
      endpointHost: null,
      endpointHadPath: false,
      usesEuJurisdiction: false,
      source,
    };
  }

  try {
    const parsed = new URL(raw);
    if (!isAllowedEndpointProtocol(parsed)) {
      return {
        isValid: false,
        endpoint: null,
        endpointHost: parsed.host || 'invalid-endpoint',
        endpointHadPath: false,
        usesEuJurisdiction: false,
        source,
      };
    }
    const endpointHadPath =
      (parsed.pathname !== '' && parsed.pathname !== '/') ||
      Boolean(parsed.search) ||
      Boolean(parsed.hash);
    const origin = parsed.origin;
    return {
      isValid: true,
      endpoint: origin,
      endpointHost: parsed.host,
      endpointHadPath,
      usesEuJurisdiction: parsed.hostname.toLowerCase().includes('.eu.r2.cloudflarestorage.com'),
      source,
    };
  } catch {
    return {
      isValid: false,
      endpoint: null,
      endpointHost: 'invalid-endpoint',
      endpointHadPath: false,
      usesEuJurisdiction: false,
      source,
    };
  }
}

export function isR2Configured(): boolean {
  if (useInMemoryTestStorage) return true;
  return (
    required.every((key) => Boolean(clean(process.env[key]))) &&
    resolveR2EndpointInfo().isValid
  );
}

function emptyHeaders(): R2SafeResponseHeaders {
  return {
    requestId: null,
    extendedRequestId: null,
    cloudflareRay: null,
    bucketRegion: null,
    server: null,
    contentType: null,
    date: null,
  };
}

function extractSafeHeaders(headers: Record<string, unknown> | undefined): R2SafeResponseHeaders {
  if (!headers) return emptyHeaders();
  const pick = (name: string): string | null => {
    const value = headers[name] ?? headers[name.toLowerCase()];
    return value == null ? null : String(value).replace(/[\r\n\t]+/g, ' ').trim().slice(0, 200) || null;
  };
  return {
    requestId: pick('x-amz-request-id'),
    extendedRequestId: pick('x-amz-id-2'),
    cloudflareRay: pick('cf-ray'),
    bucketRegion: pick('x-amz-bucket-region'),
    server: pick('server'),
    contentType: pick('content-type'),
    date: pick('date'),
  };
}

function extractXmlField(xml: string, name: 'Code' | 'Message' | 'Region' | 'RequestId' | 'HostId'): string | null {
  if (!xml) return null;
  const match = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i'));
  if (!match?.[1]) return null;
  return (
    match[1]
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 300) || null
  );
}

function toBufferChunk(chunk: unknown): Buffer {
  if (Buffer.isBuffer(chunk)) return chunk;
  if (chunk instanceof Uint8Array) return Buffer.from(chunk);
  return Buffer.from(String(chunk), 'utf8');
}

async function raceWithTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  const safeMs = Math.max(1, timeoutMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error(`${label} timed out after ${safeMs}ms`);
          err.name = 'TimeoutError';
          reject(err);
        }, safeMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function readBoundedErrorBodyAndReplay(
  httpResp: any,
  timeoutMs = MAX_ERROR_READ_TIMEOUT_MS
): Promise<string> {
  const body = httpResp?.body;
  if (!body) return '';

  if (typeof body === 'string') {
    return body.slice(0, MAX_ERROR_BODY_BYTES);
  }
  if (body instanceof Uint8Array || Buffer.isBuffer(body)) {
    return Buffer.from(body).subarray(0, MAX_ERROR_BODY_BYTES).toString('utf8');
  }

  // Handle Web ReadableStream or Node/async-iterable streams with bounded byte count
  // AND bounded read deadline so a stalled error stream can never hang the request.
  const collected: Buffer[] = [];
  let total = 0;
  const deadline = Date.now() + Math.max(100, timeoutMs);
  const remainingMs = () => Math.max(1, deadline - Date.now());

  try {
    if (typeof body[Symbol.asyncIterator] === 'function') {
      const iterator: AsyncIterator<unknown> = body[Symbol.asyncIterator]();
      let done = false;
      let timedOut = false;
      while (total < MAX_ERROR_BODY_BYTES) {
        if (Date.now() >= deadline) {
          timedOut = true;
          break;
        }
        let next: IteratorResult<unknown>;
        try {
          next = await raceWithTimeout(iterator.next(), remainingMs(), 'R2 error body read');
        } catch {
          timedOut = true;
          break;
        }
        if (next.done) {
          done = true;
          break;
        }
        const part = toBufferChunk(next.value);
        collected.push(part);
        total += part.length;
      }
      const replayBuffer = Buffer.concat(collected);
      if (done || timedOut || total >= MAX_ERROR_BODY_BYTES) {
        if (!done && typeof body.destroy === 'function') {
          try { body.destroy(); } catch { /* ignore */ }
        }
        httpResp.body = Readable.from([replayBuffer]);
      }
      return replayBuffer.subarray(0, MAX_ERROR_BODY_BYTES).toString('utf8');
    }

    if (typeof body.getReader === 'function') {
      const reader = body.getReader();
      let done = false;
      let timedOut = false;
      while (total < MAX_ERROR_BODY_BYTES) {
        if (Date.now() >= deadline) {
          timedOut = true;
          break;
        }
        let next: ReadableStreamReadResult<unknown>;
        try {
          next = await raceWithTimeout(reader.read(), remainingMs(), 'R2 error stream read');
        } catch {
          timedOut = true;
          break;
        }
        if (next.done) {
          done = true;
          break;
        }
        const part = toBufferChunk(next.value);
        collected.push(part);
        total += part.length;
      }
      const replayBuffer = Buffer.concat(collected);
      if (done || timedOut || total >= MAX_ERROR_BODY_BYTES) {
        if (!done && typeof reader.cancel === 'function') {
          try { void reader.cancel(); } catch { /* ignore */ }
        }
        httpResp.body = Readable.from([replayBuffer]);
      }
      return replayBuffer.subarray(0, MAX_ERROR_BODY_BYTES).toString('utf8');
    }
  } catch {
    const replayBuffer = Buffer.concat(collected);
    if (replayBuffer.length > 0) {
      httpResp.body = Readable.from([replayBuffer]);
    }
    return replayBuffer.subarray(0, MAX_ERROR_BODY_BYTES).toString('utf8');
  }

  return '';
}

function attachSafeErrorCaptureMiddleware(
  s3: S3Client,
  meta: {
    endpointHost: string | null;
    forcePathStyle: boolean;
    onErrorSnapshot?: (snapshot: R2SafeErrorSnapshot) => void;
  }
) {
  if (!meta.onErrorSnapshot) return;
  const onErrorSnapshot = meta.onErrorSnapshot;
  s3.middlewareStack.add(
    (next, context) => async (args) => {
      const result: any = await next(args);
      const httpResp = result?.response;
      const statusCode = Number(httpResp?.statusCode);
      if (Number.isFinite(statusCode) && statusCode >= 400) {
        const xml = await readBoundedErrorBodyAndReplay(httpResp);
        const safeHeaders = extractSafeHeaders(httpResp?.headers);
        onErrorSnapshot({
          operation: String((context as any)?.commandName || 'S3Command').replace(/Command$/, ''),
          endpointHost: meta.endpointHost,
          forcePathStyle: meta.forcePathStyle,
          httpStatusCode: statusCode,
          errorName: null,
          errorMessage: null,
          providerCode: extractXmlField(xml, 'Code'),
          providerMessage: extractXmlField(xml, 'Message'),
          providerRegion: extractXmlField(xml, 'Region'),
          providerRequestId: extractXmlField(xml, 'RequestId'),
          providerHostId: extractXmlField(xml, 'HostId'),
          responseHeaders: safeHeaders,
          requestId: safeHeaders.requestId,
          extendedRequestId: safeHeaders.extendedRequestId,
        });
      }
      return result;
    },
    {
      step: 'deserialize',
      priority: 'low',
      name: 'r2SafeErrorXmlCaptureMiddleware',
      override: true,
    }
  );
}

export interface CreateR2ClientOptions {
  endpointOverride?: string;
  forcePathStyle?: boolean;
  maxAttempts?: number;
  credentialsOverride?: { accessKeyId: string; secretAccessKey: string };
  onErrorSnapshot?: (snapshot: R2SafeErrorSnapshot) => void;
}

export function createR2Client(options: CreateR2ClientOptions = {}): S3Client {
  const endpointInfo = resolveR2EndpointInfo(options.endpointOverride);
  if (!endpointInfo.isValid || !endpointInfo.endpoint) {
    throw new Error('Cloudflare R2 storage endpoint is not configured.');
  }

  const accessKeyId = options.credentialsOverride
    ? clean(options.credentialsOverride.accessKeyId)
    : clean(process.env.R2_ACCESS_KEY_ID);
  const secretAccessKey = options.credentialsOverride
    ? clean(options.credentialsOverride.secretAccessKey)
    : clean(process.env.R2_SECRET_ACCESS_KEY);

  if (!accessKeyId || !secretAccessKey) {
    throw new Error('Cloudflare R2 storage is not configured.');
  }

  const forcePathStyle = Boolean(options.forcePathStyle);
  const s3 = new S3Client({
    region: 'auto',
    endpoint: endpointInfo.endpoint,
    forcePathStyle,
    ...(typeof options.maxAttempts === 'number' ? { maxAttempts: Math.max(1, Math.floor(options.maxAttempts)) } : {}),
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  attachSafeErrorCaptureMiddleware(s3, {
    endpointHost: endpointInfo.endpointHost,
    forcePathStyle,
    onErrorSnapshot: options.onErrorSnapshot,
  });

  return s3;
}

function client(onErrorSnapshot?: (snapshot: R2SafeErrorSnapshot) => void): S3Client {
  if (!isR2Configured()) throw new Error('Cloudflare R2 storage is not configured.');
  return createR2Client({ onErrorSnapshot });
}

function bucket(bucketOverride?: string): string {
  const value = clean(bucketOverride ?? process.env.R2_BUCKET_NAME);
  if (!value) throw new Error('Cloudflare R2 bucket is not configured.');
  return value;
}

function mergeErrorDetails(
  operation: R2DiagnosticOperationResult['operation'],
  err: any,
  snapshot: R2SafeErrorSnapshot | null,
  durationMs: number
): R2DiagnosticOperationResult {
  const metadata = err?.$metadata || {};
  const httpStatusCode =
    snapshot?.httpStatusCode ??
    (Number.isFinite(Number(metadata.httpStatusCode)) ? Number(metadata.httpStatusCode) : null);
  return {
    operation,
    ok: false,
    durationMs,
    httpStatusCode,
    errorName: String(err?.name || 'Error').slice(0, 100),
    providerCode:
      snapshot?.providerCode ||
      String(err?.Code || err?.code || '').slice(0, 100) ||
      null,
    providerMessage: snapshot?.providerMessage || null,
    providerRegion: snapshot?.providerRegion || null,
    providerRequestId:
      snapshot?.providerRequestId ||
      String(metadata.requestId || '').slice(0, 120) ||
      null,
    providerHostId: snapshot?.providerHostId || null,
    responseHeaders: snapshot?.responseHeaders || extractSafeHeaders(err?.$response?.headers),
  };
}

export async function putR2Object(key: string, body: Buffer, contentType: string) {
  if (useInMemoryTestStorage) {
    testObjects.set(key, { body: Buffer.from(body), contentType });
    return;
  }
  const endpointInfo = resolveR2EndpointInfo();
  const configuredBucket = bucket();
  let putSnapshot: R2SafeErrorSnapshot | null = null;
  try {
    await client((snap) => {
      putSnapshot = snap;
    }).send(
      new PutObjectCommand({
        Bucket: configuredBucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentLength: body.length,
      })
    );
  } catch (err: any) {
    const metadata = err?.$metadata || {};
    let listAccess: 'allowed' | 'denied' | 'error' = 'error';
    let listSnapshot: R2SafeErrorSnapshot | null = null;
    let listErrorCode: string | null = null;
    let listHttpStatus: number | null = null;
    const listAbort = new AbortController();
    const listTimer = setTimeout(() => listAbort.abort(), DEFAULT_R2_DIAG_OPERATION_TIMEOUT_MS);
    try {
      await raceWithTimeout(
        createR2Client({
          maxAttempts: 1,
          onErrorSnapshot: (snap) => {
            listSnapshot = snap;
          },
        }).send(
          new ListObjectsV2Command({
            Bucket: configuredBucket,
            Prefix: DIAGNOSTIC_PREFIX,
            MaxKeys: 1,
          }),
          { abortSignal: listAbort.signal }
        ),
        DEFAULT_R2_DIAG_OPERATION_TIMEOUT_MS,
        'R2 ListObjectsV2 diagnostic'
      );
      listAccess = 'allowed';
    } catch (listErr: any) {
      listAccess = 'denied';
      const listMeta = listErr?.$metadata || {};
      const capturedList = listSnapshot as R2SafeErrorSnapshot | null;
      listErrorCode =
        capturedList?.providerCode ||
        String(listErr?.Code || listErr?.code || listErr?.name || 'Error').slice(0, 100);
      listHttpStatus =
        capturedList?.httpStatusCode ??
        (Number.isFinite(Number(listMeta.httpStatusCode)) ? Number(listMeta.httpStatusCode) : null);
    } finally {
      clearTimeout(listTimer);
    }
    const capturedPut = putSnapshot as R2SafeErrorSnapshot | null;
    const capturedList = listSnapshot as R2SafeErrorSnapshot | null;
    const responseHeaders =
      capturedPut?.responseHeaders || extractSafeHeaders(err?.$response?.headers);
    // Log strictly allow-listed diagnostic fields; never log raw XML, object key, or credentials.
    console.error(
      '[r2.put-object] failed',
      JSON.stringify({
        operation: 'PutObject',
        endpointHost: endpointInfo.endpointHost,
        endpointHadPath: endpointInfo.endpointHadPath,
        usesEuJurisdiction: endpointInfo.usesEuJurisdiction,
        forcePathStyle: false,
        bucket: configuredBucket,
        region: 'auto',
        listAccess,
        listErrorCode,
        listHttpStatus,
        listProviderMessage: capturedList?.providerMessage || null,
        listProviderRequestId: capturedList?.providerRequestId || null,
        hasAccessKeyId: Boolean(clean(process.env.R2_ACCESS_KEY_ID)),
        hasSecretAccessKey: Boolean(clean(process.env.R2_SECRET_ACCESS_KEY)),
        errorName: String(err?.name || 'Error').slice(0, 100),
        errorMessage: String(err?.message || 'Unknown error').slice(0, 300),
        providerCode:
          capturedPut?.providerCode ||
          String(err?.Code || err?.code || '').slice(0, 100) ||
          null,
        providerMessage: capturedPut?.providerMessage || null,
        providerRegion: capturedPut?.providerRegion || null,
        providerRequestId: capturedPut?.providerRequestId || null,
        providerHostId: capturedPut?.providerHostId || null,
        responseHeaders,
        httpStatusCode:
          capturedPut?.httpStatusCode ??
          (Number.isFinite(Number(metadata.httpStatusCode))
            ? Number(metadata.httpStatusCode)
            : null),
        requestId: String(metadata.requestId || '').slice(0, 120) || null,
        extendedRequestId: String(metadata.extendedRequestId || '').slice(0, 120) || null,
      })
    );
    throw err;
  }
}

export interface RunR2DiagnosticsOptions {
  endpointOverride?: string;
  bucketOverride?: string;
  credentialsOverride?: { accessKeyId: string; secretAccessKey: string };
  forcePathStylePrimary?: boolean;
  operationTimeoutMs?: number;
  totalTimeoutMs?: number;
  cleanupTimeoutMs?: number;
  requestId?: string;
  onLog?: (entry: Record<string, unknown>) => void;
}

function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  return (
    e.name === 'TimeoutError' ||
    e.name === 'AbortError' ||
    /timed out|aborted/i.test(String(e.message || ''))
  );
}

export async function runR2Diagnostics(
  options: RunR2DiagnosticsOptions = {}
): Promise<R2DiagnosticsReport> {
  const startedAt = Date.now();
  const requestId = options.requestId || crypto.randomUUID();
  const operationTimeoutMs = Math.max(
    100,
    options.operationTimeoutMs ?? DEFAULT_R2_DIAG_OPERATION_TIMEOUT_MS
  );
  const totalTimeoutMs = Math.max(
    operationTimeoutMs,
    options.totalTimeoutMs ?? DEFAULT_R2_DIAG_TOTAL_TIMEOUT_MS
  );
  const cleanupTimeoutMs = Math.max(
    100,
    options.cleanupTimeoutMs ?? DEFAULT_R2_DIAG_CLEANUP_TIMEOUT_MS
  );
  const deadline = startedAt + totalTimeoutMs;
  const emitLog = (entry: Record<string, unknown>) => {
    const safeEntry = {
      requestId,
      elapsedMs: Date.now() - startedAt,
      ...entry,
    };
    if (options.onLog) {
      options.onLog(safeEntry);
      return;
    }
    console.log('[r2.diagnostics]', JSON.stringify(safeEntry));
  };

  const endpointInfo = resolveR2EndpointInfo(options.endpointOverride);
  const env = inspectR2Env();
  const forcePathStylePrimary = Boolean(options.forcePathStylePrimary);
  const hasCreds = options.credentialsOverride
    ? Boolean(
        clean(options.credentialsOverride.accessKeyId) &&
          clean(options.credentialsOverride.secretAccessKey)
      )
    : env.R2_ACCESS_KEY_ID.present && env.R2_SECRET_ACCESS_KEY.present;
  const resolvedBucket = clean(options.bucketOverride ?? process.env.R2_BUCKET_NAME);
  const configured = endpointInfo.isValid && hasCreds && Boolean(resolvedBucket);

  const safeEndpointInfo: Omit<R2EndpointInfo, 'endpoint'> = {
    isValid: endpointInfo.isValid,
    endpointHost: endpointInfo.endpointHost,
    endpointHadPath: endpointInfo.endpointHadPath,
    usesEuJurisdiction: endpointInfo.usesEuJurisdiction,
    source: endpointInfo.source,
  };

  emitLog({
    event: 'diagnostics.start',
    configured,
    endpointHost: safeEndpointInfo.endpointHost,
    endpointHadPath: safeEndpointInfo.endpointHadPath,
    usesEuJurisdiction: safeEndpointInfo.usesEuJurisdiction,
    forcePathStylePrimary,
    operationTimeoutMs,
    totalTimeoutMs,
  });

  if (!configured) {
    const totalDurationMs = Date.now() - startedAt;
    emitLog({
      event: 'diagnostics.complete',
      configured: false,
      totalDurationMs,
      timedOut: false,
    });
    return {
      requestId,
      configured: false,
      timestamp: new Date().toISOString(),
      totalDurationMs,
      timedOut: false,
      timeoutMs: totalTimeoutMs,
      operationTimeoutMs,
      cleanupAttempted: false,
      cleanupSucceeded: null,
      endpointInfo: safeEndpointInfo,
      bucketConfigured: Boolean(resolvedBucket),
      forcePathStylePrimary,
      env,
      results: [],
    };
  }

  const probeKey = `${DIAGNOSTIC_PREFIX}probe-${crypto.randomUUID()}.txt`;
  const probeBody = Buffer.from(`dsp-crm-r2-diagnostic:${new Date().toISOString()}`, 'utf8');
  const results: R2DiagnosticOperationResult[] = [];
  let putSucceeded = false;
  let anyTimedOut = false;
  let cleanupAttempted = false;
  let cleanupSucceeded: boolean | null = null;

  const remainingBudgetMs = () => deadline - Date.now();

  const makeSkippedResult = (
    operation: R2DiagnosticOperationResult['operation'],
    timedOut = false
  ): R2DiagnosticOperationResult => ({
    operation,
    ok: false,
    skipped: true,
    ...(timedOut ? { timedOut: true } : {}),
    durationMs: 0,
    httpStatusCode: null,
    errorName: timedOut ? 'TimeoutError' : null,
    providerCode: null,
    providerMessage: null,
    providerRegion: null,
    providerRequestId: null,
    providerHostId: null,
    responseHeaders: null,
  });

  const runWithCapture = async (
    operation: R2DiagnosticOperationResult['operation'],
    forcePathStyle: boolean,
    budgetMs: number,
    fn: (s3: S3Client, signal: AbortSignal) => Promise<void>
  ): Promise<{ result: R2DiagnosticOperationResult; snapshot: R2SafeErrorSnapshot | null }> => {
    const effectiveTimeoutMs = Math.max(50, Math.min(operationTimeoutMs, budgetMs));
    let captured: R2SafeErrorSnapshot | null = null;
    const opStarted = Date.now();
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let s3: S3Client | null = null;

    emitLog({
      event: 'op.start',
      operation,
      forcePathStyle,
      timeoutMs: effectiveTimeoutMs,
    });

    try {
      s3 = createR2Client({
        endpointOverride: options.endpointOverride,
        credentialsOverride: options.credentialsOverride,
        forcePathStyle,
        maxAttempts: 1,
        onErrorSnapshot: (snap) => {
          captured = snap;
        },
      });
      timer = setTimeout(() => {
        const timeoutErr = new Error(`${operation} timed out after ${effectiveTimeoutMs}ms`);
        timeoutErr.name = 'TimeoutError';
        ac.abort(timeoutErr);
      }, effectiveTimeoutMs);

      await raceWithTimeout(
        fn(s3, ac.signal),
        effectiveTimeoutMs,
        `R2 ${operation}`
      );

      const okResult: R2DiagnosticOperationResult = {
        operation,
        ok: true,
        timedOut: false,
        durationMs: Date.now() - opStarted,
        httpStatusCode: operation === 'DeleteObject' ? 204 : 200,
        errorName: null,
        providerCode: null,
        providerMessage: null,
        providerRegion: null,
        providerRequestId: null,
        providerHostId: null,
        responseHeaders: null,
      };
      emitLog({
        event: 'op.end',
        operation,
        forcePathStyle,
        ok: true,
        timedOut: false,
        durationMs: okResult.durationMs,
        httpStatusCode: okResult.httpStatusCode,
      });
      return { result: okResult, snapshot: captured };
    } catch (err: any) {
      const timedOut = ac.signal.aborted || isTimeoutError(err);
      if (timedOut) anyTimedOut = true;
      const merged = mergeErrorDetails(operation, err, captured, Date.now() - opStarted);
      merged.timedOut = timedOut;
      if (timedOut) {
        merged.errorName = 'TimeoutError';
      }
      emitLog({
        event: 'op.end',
        operation,
        forcePathStyle,
        ok: false,
        timedOut,
        durationMs: merged.durationMs,
        httpStatusCode: merged.httpStatusCode,
        errorName: merged.errorName,
        providerCode: merged.providerCode,
        providerRequestId: merged.providerRequestId,
        cloudflareRay: merged.responseHeaders?.cloudflareRay || null,
      });
      return { result: merged, snapshot: captured };
    } finally {
      if (timer) clearTimeout(timer);
      if (s3) {
        try {
          s3.destroy();
        } catch {
          // Ignore client teardown errors.
        }
      }
    }
  };

  try {
    const putRun = await runWithCapture(
      'PutObject',
      forcePathStylePrimary,
      remainingBudgetMs(),
      async (s3, signal) => {
        await s3.send(
          new PutObjectCommand({
            Bucket: resolvedBucket,
            Key: probeKey,
            Body: probeBody,
            ContentType: 'text/plain',
            ContentLength: probeBody.length,
          }),
          { abortSignal: signal }
        );
      }
    );
    results.push(putRun.result);
    putSucceeded = putRun.result.ok;

    if (putSucceeded && remainingBudgetMs() > 0) {
      const getRun = await runWithCapture(
        'GetObject',
        forcePathStylePrimary,
        remainingBudgetMs(),
        async (s3, signal) => {
          const res = await s3.send(
            new GetObjectCommand({ Bucket: resolvedBucket, Key: probeKey }),
            { abortSignal: signal }
          );
          if (!res.Body) throw new Error('Diagnostic object body was empty.');
          await raceWithTimeout(
            res.Body.transformToByteArray(),
            Math.max(50, Math.min(operationTimeoutMs, remainingBudgetMs())),
            'R2 GetObject body read'
          );
        }
      );
      results.push(getRun.result);
    } else if (!putSucceeded) {
      results.push(makeSkippedResult('GetObject', false));
    } else {
      anyTimedOut = true;
      results.push(makeSkippedResult('GetObject', true));
    }

    if (remainingBudgetMs() > 0) {
      const listRun = await runWithCapture(
        'ListObjectsV2',
        forcePathStylePrimary,
        remainingBudgetMs(),
        async (s3, signal) => {
          await s3.send(
            new ListObjectsV2Command({
              Bucket: resolvedBucket,
              Prefix: DIAGNOSTIC_PREFIX,
              MaxKeys: 5,
            }),
            { abortSignal: signal }
          );
        }
      );
      results.push(listRun.result);
    } else {
      anyTimedOut = true;
      results.push(makeSkippedResult('ListObjectsV2', true));
    }
  } finally {
    if (putSucceeded) {
      cleanupAttempted = true;
      const deleteRun = await runWithCapture(
        'DeleteObject',
        forcePathStylePrimary,
        Math.min(cleanupTimeoutMs, Math.max(cleanupTimeoutMs, remainingBudgetMs())),
        async (s3, signal) => {
          await s3.send(
            new DeleteObjectCommand({ Bucket: resolvedBucket, Key: probeKey }),
            { abortSignal: signal }
          );
        }
      );
      cleanupSucceeded = deleteRun.result.ok;
      results.push(deleteRun.result);
    } else {
      results.push(makeSkippedResult('DeleteObject', false));
    }
  }

  let alternateAddressingProbe: R2DiagnosticsReport['alternateAddressingProbe'];
  const primaryPut = results.find((r) => r.operation === 'PutObject');
  if (!putSucceeded && primaryPut?.httpStatusCode === 403 && remainingBudgetMs() > 250) {
    const altForcePathStyle = !forcePathStylePrimary;
    const altKey = `${DIAGNOSTIC_PREFIX}probe-alt-${crypto.randomUUID()}.txt`;
    const altPut = await runWithCapture(
      'PutObject',
      altForcePathStyle,
      remainingBudgetMs(),
      async (s3, signal) => {
        await s3.send(
          new PutObjectCommand({
            Bucket: resolvedBucket,
            Key: altKey,
            Body: probeBody,
            ContentType: 'text/plain',
            ContentLength: probeBody.length,
          }),
          { abortSignal: signal }
        );
      }
    );
    if (altPut.result.ok) {
      await runWithCapture(
        'DeleteObject',
        altForcePathStyle,
        cleanupTimeoutMs,
        async (s3, signal) => {
          await s3.send(
            new DeleteObjectCommand({ Bucket: resolvedBucket, Key: altKey }),
            { abortSignal: signal }
          );
        }
      );
    }
    alternateAddressingProbe = {
      forcePathStyle: altForcePathStyle,
      operation: 'PutObject',
      ok: altPut.result.ok,
      timedOut: Boolean(altPut.result.timedOut),
      durationMs: altPut.result.durationMs,
      httpStatusCode: altPut.result.httpStatusCode,
      providerCode: altPut.result.providerCode,
      providerMessage: altPut.result.providerMessage,
      providerRegion: altPut.result.providerRegion,
      providerRequestId: altPut.result.providerRequestId,
      cloudflareRay: altPut.result.responseHeaders?.cloudflareRay || null,
    };
  }

  const totalDurationMs = Date.now() - startedAt;
  emitLog({
    event: 'diagnostics.complete',
    configured: true,
    totalDurationMs,
    timedOut: anyTimedOut,
    cleanupAttempted,
    cleanupSucceeded,
    putOk: results.find((r) => r.operation === 'PutObject')?.ok ?? false,
    getOk: results.find((r) => r.operation === 'GetObject')?.ok ?? false,
    listOk: results.find((r) => r.operation === 'ListObjectsV2')?.ok ?? false,
    deleteOk: results.find((r) => r.operation === 'DeleteObject')?.ok ?? false,
  });

  return {
    requestId,
    configured: true,
    timestamp: new Date().toISOString(),
    totalDurationMs,
    timedOut: anyTimedOut,
    timeoutMs: totalTimeoutMs,
    operationTimeoutMs,
    cleanupAttempted,
    cleanupSucceeded,
    endpointInfo: safeEndpointInfo,
    bucketConfigured: true,
    forcePathStylePrimary,
    env,
    results,
    ...(alternateAddressingProbe ? { alternateAddressingProbe } : {}),
  };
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
  const result = await client().send(
    new CreateMultipartUploadCommand({
      Bucket: bucket(),
      Key: key,
      ContentType: contentType,
    })
  );
  if (!result.UploadId) throw new Error('Unable to create multipart upload.');
  return result.UploadId;
}
export async function signR2UploadPart(
  key: string,
  uploadId: string,
  partNumber: number,
  expiresIn = 900
) {
  return getSignedUrl(
    client(),
    new UploadPartCommand({
      Bucket: bucket(),
      Key: key,
      UploadId: uploadId,
      PartNumber: partNumber,
    }),
    { expiresIn }
  );
}
export async function signR2DownloadUrl(key: string, expiresIn = 600): Promise<string> {
  if (useInMemoryTestStorage) throw new Error('Signed R2 URLs are unavailable in test storage.');
  return getSignedUrl(client(), new GetObjectCommand({ Bucket: bucket(), Key: key }), {
    expiresIn,
  });
}
export async function completeR2MultipartUpload(
  key: string,
  uploadId: string,
  parts: Array<{ ETag: string; PartNumber: number }>
) {
  return client().send(
    new CompleteMultipartUploadCommand({
      Bucket: bucket(),
      Key: key,
      UploadId: uploadId,
      MultipartUpload: { Parts: parts.sort((a, b) => a.PartNumber - b.PartNumber) },
    })
  );
}
export async function abortR2MultipartUpload(key: string, uploadId: string) {
  await client().send(
    new AbortMultipartUploadCommand({ Bucket: bucket(), Key: key, UploadId: uploadId })
  );
}
