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
  GetBucketCorsCommand,
  PutBucketCorsCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export type StorageProvider = 'r2' | 'backblaze-b2';

export function resolveStorageProvider(): StorageProvider {
  const value = clean(process.env.STORAGE_PROVIDER).toLowerCase();
  return value === 'b2' || value === 'backblaze' || value === 'backblaze-b2'
    ? 'backblaze-b2'
    : 'r2';
}

function storageProviderLabel(): string {
  return resolveStorageProvider() === 'backblaze-b2' ? 'Backblaze B2' : 'Cloudflare R2';
}

const diagEnvKeys = [
  'STORAGE_PROVIDER',
  'B2_REGION',
  'B2_BUCKET_NAME',
  'B2_ENDPOINT',
  'B2_ACCESS_KEY_ID',
  'B2_SECRET_ACCESS_KEY',
  'B2_FORCE_PATH_STYLE',
  'R2_ACCOUNT_ID',
  'R2_BUCKET_NAME',
  'R2_ENDPOINT',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_FORCE_PATH_STYLE',
] as const;

// Historical database marker retained for compatibility with existing media rows.
// It is a logical storage identifier, not the name of the provider's physical bucket.
export const R2_STORAGE_BUCKET = 'r2-primary';
const DIAGNOSTIC_PREFIX = '_r2-diagnostics/';
const MAX_ERROR_BODY_BYTES = 16 * 1024;
const MAX_ERROR_READ_TIMEOUT_MS = 2000;
export const DEFAULT_R2_DIAG_OPERATION_TIMEOUT_MS = 4000;
export const DEFAULT_R2_DIAG_TOTAL_TIMEOUT_MS = 18000;
export const DEFAULT_R2_DIAG_CLEANUP_TIMEOUT_MS = 2500;

// Isolated in-memory adapter for automated tests only. Production and preview
// deployments always use the configured S3-compatible object-storage provider.
const testObjects = new Map<string, { body: Buffer; contentType: string }>();
const useInMemoryTestStorage = process.env.NODE_ENV === 'test';

export interface R2TestHooks {
  onPutObject?: (key: string, body: Buffer, contentType: string) => Promise<void> | void;
  onGetObject?: (key: string) => Promise<Buffer> | Buffer;
  onDeleteObject?: (key: string) => Promise<void> | void;
  isConfiguredOverride?: boolean;
}

let activeTestHooks: R2TestHooks | null = null;

export function setR2TestHooks(hooks: R2TestHooks | null): void {
  if (!useInMemoryTestStorage) {
    throw new Error('R2 test hooks are only permitted in test environment.');
  }
  activeTestHooks = hooks;
}

export function clearR2TestObjects(): void {
  if (!useInMemoryTestStorage) return;
  testObjects.clear();
}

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
  source: 'R2_ENDPOINT' | 'R2_ACCOUNT_ID' | 'B2_ENDPOINT' | 'override' | 'missing';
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

export interface R2DiagnosticsSummary {
  healthy: boolean;
  primaryAddressingSucceeded: boolean;
  recommendedForcePathStyle: boolean;
  likelyCause: string;
  recommendation: string;
}

export interface R2DiagnosticsReport {
  requestId?: string;
  provider: StorageProvider;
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
  forcePathStyleEnv: 'true' | 'false' | 'unset';
  env: Record<(typeof diagEnvKeys)[number], R2EnvFieldInspection>;
  results: R2DiagnosticOperationResult[];
  alternateAddressingProbe?: {
    forcePathStyle: boolean;
    operation: 'PutObject';
    ok: boolean;
    listOk?: boolean | null;
    cleanupAttempted?: boolean;
    cleanupSucceeded?: boolean | null;
    timedOut?: boolean;
    durationMs?: number;
    httpStatusCode: number | null;
    providerCode: string | null;
    providerMessage: string | null;
    providerRegion: string | null;
    providerRequestId: string | null;
    cloudflareRay: string | null;
  };
  summary?: R2DiagnosticsSummary;
}

export type R2ErrorCode =
  | 'R2_NOT_CONFIGURED'
  | 'R2_ACCESS_DENIED'
  | 'R2_SIGNATURE_MISMATCH'
  | 'R2_BUCKET_NOT_FOUND'
  | 'R2_TIMEOUT'
  | 'R2_NETWORK_ERROR'
  | 'R2_STORAGE_ERROR';

export class R2StorageError extends Error {
  status: number;
  code: R2ErrorCode;
  errorCategory = 'storage' as const;
  stage = 'r2_upload' as const;
  retryable: boolean;
  httpStatusCode: number | null;
  providerCode: string | null;
  providerMessage: string | null;
  providerRequestId: string | null;
  cloudflareRay: string | null;
  forcePathStyle: boolean | null;
  endpointHost: string | null;
  usesEuJurisdiction: boolean | null;

  constructor(options: {
    message: string;
    status: number;
    code: R2ErrorCode;
    retryable: boolean;
    httpStatusCode?: number | null;
    providerCode?: string | null;
    providerMessage?: string | null;
    providerRequestId?: string | null;
    cloudflareRay?: string | null;
    forcePathStyle?: boolean | null;
    endpointHost?: string | null;
    usesEuJurisdiction?: boolean | null;
  }) {
    super(options.message);
    this.name = 'R2StorageError';
    this.status = options.status;
    this.code = options.code;
    this.retryable = options.retryable;
    this.httpStatusCode = options.httpStatusCode ?? null;
    this.providerCode = options.providerCode ?? null;
    this.providerMessage = options.providerMessage ?? null;
    this.providerRequestId = options.providerRequestId ?? null;
    this.cloudflareRay = options.cloudflareRay ?? null;
    this.forcePathStyle = options.forcePathStyle ?? null;
    this.endpointHost = options.endpointHost ?? null;
    this.usesEuJurisdiction = options.usesEuJurisdiction ?? null;
  }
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
    STORAGE_PROVIDER: inspectEnvVar(process.env.STORAGE_PROVIDER),
    B2_REGION: inspectEnvVar(process.env.B2_REGION),
    B2_BUCKET_NAME: inspectEnvVar(process.env.B2_BUCKET_NAME),
    B2_ENDPOINT: inspectEnvVar(process.env.B2_ENDPOINT),
    B2_ACCESS_KEY_ID: inspectEnvVar(process.env.B2_ACCESS_KEY_ID),
    B2_SECRET_ACCESS_KEY: inspectEnvVar(process.env.B2_SECRET_ACCESS_KEY),
    B2_FORCE_PATH_STYLE: inspectEnvVar(process.env.B2_FORCE_PATH_STYLE),
    R2_ACCOUNT_ID: inspectEnvVar(process.env.R2_ACCOUNT_ID),
    R2_BUCKET_NAME: inspectEnvVar(process.env.R2_BUCKET_NAME),
    R2_ENDPOINT: inspectEnvVar(process.env.R2_ENDPOINT),
    R2_ACCESS_KEY_ID: inspectEnvVar(process.env.R2_ACCESS_KEY_ID),
    R2_SECRET_ACCESS_KEY: inspectEnvVar(process.env.R2_SECRET_ACCESS_KEY),
    R2_FORCE_PATH_STYLE: inspectEnvVar(process.env.R2_FORCE_PATH_STYLE),
  };
}

export function resolveR2EndpointInfo(endpointOverride?: string): R2EndpointInfo {
  const provider = resolveStorageProvider();
  const overrideValue = clean(endpointOverride);
  const envEndpoint = clean(
    provider === 'backblaze-b2' ? process.env.B2_ENDPOINT : process.env.R2_ENDPOINT
  );
  const accountId = provider === 'r2' ? clean(process.env.R2_ACCOUNT_ID) : '';

  let raw = '';
  let source: R2EndpointInfo['source'] = 'missing';
  if (overrideValue) {
    raw = overrideValue;
    source = 'override';
  } else if (envEndpoint) {
    raw = envEndpoint;
    source = provider === 'backblaze-b2' ? 'B2_ENDPOINT' : 'R2_ENDPOINT';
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
    return {
      isValid: true,
      endpoint: parsed.origin,
      endpointHost: parsed.host,
      endpointHadPath,
      usesEuJurisdiction:
        provider === 'r2' && parsed.hostname.toLowerCase().includes('.eu.r2.cloudflarestorage.com'),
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

function resolveBackblazeSigningRegion(endpointHost: string | null): string {
  const configuredRegion = clean(process.env.B2_REGION);
  const endpointRegion = endpointHost?.match(/^s3\.([a-z0-9-]+)\.backblazeb2\.com$/i)?.[1] || '';
  if (
    configuredRegion &&
    endpointRegion &&
    configuredRegion.toLowerCase() !== endpointRegion.toLowerCase()
  ) {
    throw new Error('B2_REGION must match the region in B2_ENDPOINT.');
  }
  return configuredRegion || endpointRegion;
}

function readForcePathStyleEnv(): 'true' | 'false' | 'unset' {
  const raw = clean(
    resolveStorageProvider() === 'backblaze-b2'
      ? process.env.B2_FORCE_PATH_STYLE
      : process.env.R2_FORCE_PATH_STYLE
  ).toLowerCase();
  if (raw === 'true' || raw === '1' || raw === 'yes') return 'true';
  if (raw === 'false' || raw === '0' || raw === 'no') return 'false';
  return 'unset';
}

/**
 * Both Cloudflare R2 and Backblaze B2 support S3 path-style addressing.
 * Keep path-style as the compatibility default, with a provider-specific environment override.
 */
export function resolveR2ForcePathStyle(explicit?: boolean): boolean {
  if (typeof explicit === 'boolean') return explicit;
  const envSetting = readForcePathStyleEnv();
  if (envSetting === 'false') return false;
  return true;
}

export function isR2Configured(): boolean {
  if (useInMemoryTestStorage) {
    return typeof activeTestHooks?.isConfiguredOverride === 'boolean'
      ? activeTestHooks.isConfiguredOverride
      : true;
  }
  const provider = resolveStorageProvider();
  const endpointInfo = resolveR2EndpointInfo();
  if (!endpointInfo.isValid) return false;

  if (provider === 'backblaze-b2') {
    return Boolean(
      clean(process.env.B2_BUCKET_NAME) &&
      clean(process.env.B2_ACCESS_KEY_ID) &&
      clean(process.env.B2_SECRET_ACCESS_KEY) &&
      resolveBackblazeSigningRegion(endpointInfo.endpointHost)
    );
  }

  return Boolean(
    clean(process.env.R2_ACCOUNT_ID) &&
    clean(process.env.R2_BUCKET_NAME) &&
    clean(process.env.R2_ACCESS_KEY_ID) &&
    clean(process.env.R2_SECRET_ACCESS_KEY)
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

export interface R2SafeSigningSnapshot {
  algorithm: string | null;
  credentialScopeDate: string | null;
  signingRegion: string | null;
  signingService: string | null;
  host: string | null;
  pathStyle: boolean;
  bucketPathPresent: boolean;
  signedHeaderNames: string[];
  contentHashMode: string | null;
}

function attachSafeSigningCaptureMiddleware(
  s3: S3Client,
  meta: { forcePathStyle: boolean; onSigningSnapshot?: (snapshot: R2SafeSigningSnapshot) => void }
) {
  if (!meta.onSigningSnapshot) return;
  s3.middlewareStack.add(
    (next) => async (args) => {
      const request: any = args.request;
      const headers = request?.headers || {};
      const authorization = String(headers.authorization || headers.Authorization || '');
      const scope = authorization.match(/Credential=[^/\s,]+\/(\d{8})\/([^/\s,]+)\/([^/\s,]+)\/aws4_request/i);
      const pathname = String(request?.path || '').split('?')[0];
      const segments = pathname.split('/').filter(Boolean);
      meta.onSigningSnapshot?.({
        algorithm: authorization.match(/^([A-Za-z0-9-]+)/)?.[1] || null,
        credentialScopeDate: scope?.[1] || null,
        signingRegion: scope?.[2] || null,
        signingService: scope?.[3] || null,
        host: String(request?.hostname || headers.host || '').slice(0, 255) || null,
        pathStyle: meta.forcePathStyle,
        bucketPathPresent: meta.forcePathStyle && segments.length > 0,
        signedHeaderNames: (scope ? (authorization.match(/SignedHeaders=([^,]+)/i)?.[1] || '') : '')
          .split(';').filter(Boolean).map((name) => name.toLowerCase()).sort(),
        contentHashMode: String(headers['x-amz-content-sha256'] || '').slice(0, 80) || null,
      });
      return next(args);
    },
    { step: 'finalizeRequest', priority: 'low', name: 'r2SafeSigningCaptureMiddleware', override: true }
  );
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
  onSigningSnapshot?: (snapshot: R2SafeSigningSnapshot) => void;
}

export function createR2Client(options: CreateR2ClientOptions = {}): S3Client {
  const provider = resolveStorageProvider();
  const endpointInfo = resolveR2EndpointInfo(options.endpointOverride);
  if (!endpointInfo.isValid || !endpointInfo.endpoint) {
    throw new Error(`${storageProviderLabel()} endpoint is not configured.`);
  }

  const accessKeyId = options.credentialsOverride
    ? clean(options.credentialsOverride.accessKeyId)
    : clean(provider === 'backblaze-b2' ? process.env.B2_ACCESS_KEY_ID : process.env.R2_ACCESS_KEY_ID);
  const secretAccessKey = options.credentialsOverride
    ? clean(options.credentialsOverride.secretAccessKey)
    : clean(provider === 'backblaze-b2' ? process.env.B2_SECRET_ACCESS_KEY : process.env.R2_SECRET_ACCESS_KEY);

  if (!accessKeyId || !secretAccessKey) {
    throw new Error(`${storageProviderLabel()} credentials are not configured.`);
  }

  const signingRegion = provider === 'backblaze-b2'
    ? resolveBackblazeSigningRegion(endpointInfo.endpointHost)
    : 'auto';
  if (!signingRegion) {
    throw new Error('B2_REGION is required or must be derivable from B2_ENDPOINT.');
  }

  const forcePathStyle = resolveR2ForcePathStyle(options.forcePathStyle);
  const s3 = new S3Client({
    region: signingRegion,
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
  attachSafeSigningCaptureMiddleware(s3, {
    forcePathStyle,
    onSigningSnapshot: options.onSigningSnapshot,
  });

  return s3;
}

function client(onErrorSnapshot?: (snapshot: R2SafeErrorSnapshot) => void): S3Client {
  if (!isR2Configured()) throw new Error(`${storageProviderLabel()} is not configured.`);
  return createR2Client({ onErrorSnapshot });
}

function bucket(bucketOverride?: string): string {
  const provider = resolveStorageProvider();
  const value = clean(
    bucketOverride ?? (provider === 'backblaze-b2' ? process.env.B2_BUCKET_NAME : process.env.R2_BUCKET_NAME)
  );
  if (!value) throw new Error(`${storageProviderLabel()} bucket is not configured.`);
  return value;
}
export interface BrowserCorsStatus {
  provider: StorageProvider;
  configured: boolean;
  verified: boolean;
  ruleCount: number;
  allowedOrigins: string[];
  /** All browser origins that must be allowed for the current app and its Sandbox. */
  requiredOrigins: string[];
  /** Backwards-compatible first required origin for existing admin clients. */
  requiredOrigin: string;
}

const DSP_BROWSER_CORS_RULE_ID = 'DSP-SMART-BROWSER-UPLOADS';

/**
 * Exact trusted browser origins for direct-to-B2 multipart uploads.
 * Keep these in sync with the canonical app and Sandbox domains. Never use
 * a wildcard origin: signed upload URLs are short-lived but still grant write access.
 */
export const DSP_BROWSER_UPLOAD_ORIGINS = [
  'https://app.dsp-smart.com.ng',
  'https://sandbox-app.dsp-smart.com.ng',
  // Retained for the former Vercel app alias during the migration window.
  'https://dsp-crm-theta.vercel.app',
  'http://localhost:5173',
] as const;

export function isMissingCorsConfiguration(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { name?: unknown; Code?: unknown; code?: unknown };
  const errorName = String(candidate.name || candidate.Code || candidate.code || '')
    .replace(/[^a-z]/gi, '')
    .toLowerCase();
  return errorName === 'nosuchcorsconfiguration';
}

export function supportsBrowserCorsConfiguration(provider: StorageProvider): boolean {
  // Both providers expose bucket-level CORS through the S3-compatible API.
  return provider === 'backblaze-b2' || provider === 'r2';
}

export async function getStorageBrowserCorsStatus(): Promise<BrowserCorsStatus> {
  const provider = resolveStorageProvider();
  if (!supportsBrowserCorsConfiguration(provider)) {
    throw new Error('The configured object-storage provider does not support S3-compatible browser-upload CORS.');
  }
  const s3 = client();
  let rules: any[] = [];
  try {
    const response = await s3.send(new GetBucketCorsCommand({ Bucket: bucket() }));
    rules = response.CORSRules || [];
  } catch (error: any) {
    if (!isMissingCorsConfiguration(error)) throw error;
  }
  const rule = rules.find((item) => item.ID === DSP_BROWSER_CORS_RULE_ID) || null;
  const allowedOrigins = Array.isArray(rule?.AllowedOrigins) ? rule.AllowedOrigins : [];
  const allowedMethods = Array.isArray(rule?.AllowedMethods) ? rule.AllowedMethods : [];
  const allowedHeaders = Array.isArray(rule?.AllowedHeaders) ? rule.AllowedHeaders : [];
  const exposedHeaders = Array.isArray(rule?.ExposeHeaders) ? rule.ExposeHeaders : [];
  const requiredOrigins = [...DSP_BROWSER_UPLOAD_ORIGINS];
  const verified = Boolean(
    rule &&
    requiredOrigins.every((origin) => allowedOrigins.includes(origin)) &&
    ['GET', 'HEAD', 'PUT'].every((method) => allowedMethods.includes(method)) &&
    allowedHeaders.includes('*') &&
    exposedHeaders.some((header: string) => header.toLowerCase() === 'etag')
  );
  return {
    provider,
    configured: Boolean(rule),
    verified,
    ruleCount: rules.length,
    allowedOrigins,
    requiredOrigins,
    requiredOrigin: DSP_BROWSER_UPLOAD_ORIGINS[0],
  };
}

export async function configureStorageBrowserCors(): Promise<BrowserCorsStatus> {
  const provider = resolveStorageProvider();
  if (!supportsBrowserCorsConfiguration(provider)) {
    throw new Error('The configured object-storage provider does not support S3-compatible browser-upload CORS.');
  }
  const s3 = client();
  let existingRules: any[] = [];
  try {
    const response = await s3.send(new GetBucketCorsCommand({ Bucket: bucket() }));
    existingRules = response.CORSRules || [];
  } catch (error: any) {
    if (!isMissingCorsConfiguration(error)) throw error;
  }

  // Preserve unrelated S3 CORS rules and replace only the rule owned by DSP SMART.
  const preserved = existingRules.filter((item) => item.ID !== DSP_BROWSER_CORS_RULE_ID);
  const desiredRule = {
    ID: DSP_BROWSER_CORS_RULE_ID,
    AllowedOrigins: [...DSP_BROWSER_UPLOAD_ORIGINS],
    AllowedMethods: ['GET', 'HEAD', 'PUT'],
    AllowedHeaders: ['*'],
    ExposeHeaders: ['ETag'],
    MaxAgeSeconds: 3600,
  };
  await s3.send(new PutBucketCorsCommand({
    Bucket: bucket(),
    CORSConfiguration: { CORSRules: [...preserved, desiredRule] },
  }));

  const verification = await getStorageBrowserCorsStatus();
  if (!verification.verified) {
    throw new Error('Browser upload CORS was updated but the read-back verification did not match the required rules.');
  }
  return verification;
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

export function classifyR2Error(
  err: any,
  context: {
    snapshot?: R2SafeErrorSnapshot | null;
    forcePathStyle?: boolean | null;
    endpointHost?: string | null;
    usesEuJurisdiction?: boolean | null;
    alternateAddressingSucceeded?: boolean;
  } = {}
): R2StorageError {
  if (err instanceof R2StorageError) return err;
  const metadata = err?.$metadata || {};
  const snapshot = context.snapshot ?? null;
  const safeHeaders = snapshot?.responseHeaders || extractSafeHeaders(err?.$response?.headers);
  const httpStatusCode =
    snapshot?.httpStatusCode ??
    (Number.isFinite(Number(metadata.httpStatusCode)) ? Number(metadata.httpStatusCode) : null);
  const providerCode =
    snapshot?.providerCode ||
    String(err?.Code || err?.code || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 100) ||
    null;
  const providerMessage = snapshot?.providerMessage
    ? snapshot.providerMessage.slice(0, 300)
    : null;
  const providerRequestId =
    snapshot?.providerRequestId ||
    String(metadata.requestId || metadata.extendedRequestId || '').slice(0, 120) ||
    null;
  const cloudflareRay = safeHeaders.cloudflareRay || null;
  const rawName = String(err?.name || '');
  const rawMessage = String(err?.message || '');

  const baseMeta = {
    httpStatusCode,
    providerCode,
    providerMessage,
    providerRequestId,
    cloudflareRay,
    forcePathStyle: context.forcePathStyle ?? null,
    endpointHost: context.endpointHost ?? null,
    usesEuJurisdiction: context.usesEuJurisdiction ?? null,
  };

  if (isTimeoutError(err)) {
    return new R2StorageError({
      ...baseMeta,
      status: 503,
      code: 'R2_TIMEOUT',
      retryable: true,
      message: `${storageProviderLabel()} media storage timed out while saving the file. Your post draft is safe — please retry shortly.`,
    });
  }

  if (providerCode === 'NoSuchBucket') {
    return new R2StorageError({
      ...baseMeta,
      status: 502,
      code: 'R2_BUCKET_NOT_FOUND',
      retryable: false,
      message: `Media storage bucket could not be found. Check the ${storageProviderLabel()} bucket name and endpoint configuration. Your post draft is safe.`,
    });
  }

  if (
    providerCode === 'SignatureDoesNotMatch' ||
    providerCode === 'InvalidAccessKeyId' ||
    providerCode === 'RequestTimeTooSkewed'
  ) {
    return new R2StorageError({
      ...baseMeta,
      status: 502,
      code: 'R2_SIGNATURE_MISMATCH',
      retryable: false,
      message: `Media storage rejected the signed upload request (${providerCode}). Ask a platform administrator to run the object storage health check. Your post draft is safe.`,
    });
  }

  if (
    providerCode === 'AccessDenied' ||
    rawName === 'AccessDenied' ||
    httpStatusCode === 403
  ) {
    const pathStyleVariable = resolveStorageProvider() === 'backblaze-b2'
      ? 'B2_FORCE_PATH_STYLE'
      : 'R2_FORCE_PATH_STYLE';
    const addressingHint = context.alternateAddressingSucceeded
      ? ` Alternate S3 addressing succeeded during diagnostics — update ${pathStyleVariable} accordingly.`
      : ` Addressing alternatives have not identified a working route; inspect the backend signing scope and ${storageProviderLabel()} bucket authorization using the provider request ID in the server logs.`;
    return new R2StorageError({
      ...baseMeta,
      status: 502,
      code: 'R2_ACCESS_DENIED',
      retryable: true,
      message: `Media storage (${storageProviderLabel()}) denied the upload request (${providerCode || 'HTTP 403'}). This is a storage access error, not your workspace permission.${addressingHint} Your post draft is safe.`,
    });
  }

  if (
    /ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|UND_ERR_|certificate|TLS/i.test(
      `${rawName} ${rawMessage}`
    )
  ) {
    return new R2StorageError({
      ...baseMeta,
      status: 503,
      code: 'R2_NETWORK_ERROR',
      retryable: true,
      message: `Unable to reach ${storageProviderLabel()} media storage. Verify the endpoint host and try again. Your post draft is safe.`,
    });
  }

  return new R2StorageError({
    ...baseMeta,
    status: 502,
    code: 'R2_STORAGE_ERROR',
    retryable: true,
    message: `Media storage failed to save the generated file${providerCode ? ` (${providerCode})` : ''}. Your post draft is safe — please retry or upload manually.`,
  });
}

export async function putR2Object(key: string, body: Buffer, contentType: string) {
  if (useInMemoryTestStorage) {
    if (activeTestHooks?.onPutObject) {
      try {
        await activeTestHooks.onPutObject(key, body, contentType);
        return;
      } catch (err: any) {
        throw classifyR2Error(err, {
          forcePathStyle: resolveR2ForcePathStyle(),
          endpointHost: resolveR2EndpointInfo().endpointHost,
          usesEuJurisdiction: resolveR2EndpointInfo().usesEuJurisdiction,
        });
      }
    }
    testObjects.set(key, { body: Buffer.from(body), contentType });
    return;
  }
  const endpointInfo = resolveR2EndpointInfo();
  const configuredBucket = bucket();
  const forcePathStyle = resolveR2ForcePathStyle();
  let putSnapshot: R2SafeErrorSnapshot | null = null;
  let signingSnapshot: R2SafeSigningSnapshot | null = null;
  try {
    await createR2Client({
      forcePathStyle,
      onErrorSnapshot: (snap) => {
        putSnapshot = snap;
      },
      onSigningSnapshot: (snap) => {
        signingSnapshot = snap;
      },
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
          forcePathStyle,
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
      '[object-storage.put-object] failed',
      JSON.stringify({
        operation: 'PutObject',
        endpointHost: endpointInfo.endpointHost,
        endpointHadPath: endpointInfo.endpointHadPath,
        usesEuJurisdiction: endpointInfo.usesEuJurisdiction,
        forcePathStyle,
        bucket: configuredBucket,
        region: resolveStorageProvider() === 'backblaze-b2'
          ? resolveBackblazeSigningRegion(endpointInfo.endpointHost)
          : 'auto',
        signing: signingSnapshot,
        listAccess,
        listErrorCode,
        listHttpStatus,
        listProviderMessage: capturedList?.providerMessage || null,
        listProviderRequestId: capturedList?.providerRequestId || null,
        hasAccessKeyId: Boolean(clean(resolveStorageProvider() === 'backblaze-b2' ? process.env.B2_ACCESS_KEY_ID : process.env.R2_ACCESS_KEY_ID)),
        hasSecretAccessKey: Boolean(clean(resolveStorageProvider() === 'backblaze-b2' ? process.env.B2_SECRET_ACCESS_KEY : process.env.R2_SECRET_ACCESS_KEY)),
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
    throw classifyR2Error(err, {
      snapshot: capturedPut,
      forcePathStyle,
      endpointHost: endpointInfo.endpointHost,
      usesEuJurisdiction: endpointInfo.usesEuJurisdiction,
    });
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
    console.log('[object-storage.diagnostics]', JSON.stringify(safeEntry));
  };

  const provider = resolveStorageProvider();
  const endpointInfo = resolveR2EndpointInfo(options.endpointOverride);
  const env = inspectR2Env();
  const forcePathStyleEnv = readForcePathStyleEnv();
  const forcePathStylePrimary = resolveR2ForcePathStyle(options.forcePathStylePrimary);
  const hasCreds = options.credentialsOverride
    ? Boolean(
        clean(options.credentialsOverride.accessKeyId) &&
          clean(options.credentialsOverride.secretAccessKey)
      )
    : provider === 'backblaze-b2'
      ? env.B2_ACCESS_KEY_ID.present && env.B2_SECRET_ACCESS_KEY.present
      : env.R2_ACCESS_KEY_ID.present && env.R2_SECRET_ACCESS_KEY.present;
  const resolvedBucket = clean(
    options.bucketOverride ?? (provider === 'backblaze-b2' ? process.env.B2_BUCKET_NAME : process.env.R2_BUCKET_NAME)
  );
  const signingRegion = provider === 'backblaze-b2'
    ? resolveBackblazeSigningRegion(endpointInfo.endpointHost)
    : 'auto';
  const configured = endpointInfo.isValid && hasCreds && Boolean(resolvedBucket) && Boolean(signingRegion);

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
    forcePathStyleEnv,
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
      provider,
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
      forcePathStyleEnv,
      env,
      results: [],
      summary: {
        healthy: false,
        primaryAddressingSucceeded: false,
        recommendedForcePathStyle: forcePathStylePrimary,
        likelyCause: 'One or more required R2 environment variables or a valid endpoint URL are missing.',
        recommendation: 'For Backblaze B2 set STORAGE_PROVIDER=backblaze-b2, B2_BUCKET_NAME, B2_ENDPOINT, B2_REGION, B2_ACCESS_KEY_ID and B2_SECRET_ACCESS_KEY. For Cloudflare R2, retain the R2_* variables.',
      },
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
  const primaryGet = results.find((r) => r.operation === 'GetObject');
  const primaryList = results.find((r) => r.operation === 'ListObjectsV2');
  const shouldProbeAlternate =
    remainingBudgetMs() > 250 &&
    ((!putSucceeded && !primaryPut?.timedOut) ||
      (putSucceeded && primaryList?.httpStatusCode === 403 && !primaryList?.timedOut));

  if (shouldProbeAlternate) {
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
    let altListOk: boolean | null = null;
    let altCleanupAttempted = false;
    let altCleanupSucceeded: boolean | null = null;
    if (altPut.result.ok) {
      if (remainingBudgetMs() > 200) {
        const altList = await runWithCapture(
          'ListObjectsV2',
          altForcePathStyle,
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
        altListOk = altList.result.ok;
      }
      altCleanupAttempted = true;
      const altDelete = await runWithCapture(
        'DeleteObject',
        altForcePathStyle,
        Math.min(cleanupTimeoutMs, Math.max(cleanupTimeoutMs, remainingBudgetMs())),
        async (s3, signal) => {
          await s3.send(
            new DeleteObjectCommand({ Bucket: resolvedBucket, Key: altKey }),
            { abortSignal: signal }
          );
        }
      );
      altCleanupSucceeded = altDelete.result.ok;
    }
    alternateAddressingProbe = {
      forcePathStyle: altForcePathStyle,
      operation: 'PutObject',
      ok: altPut.result.ok,
      listOk: altListOk,
      cleanupAttempted: altCleanupAttempted,
      cleanupSucceeded: altCleanupSucceeded,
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

  const primaryDelete = results.find((r) => r.operation === 'DeleteObject');
  const primaryAddressingSucceeded = Boolean(
    primaryPut?.ok && primaryGet?.ok && primaryList?.ok && primaryDelete?.ok
  );
  let recommendedForcePathStyle = forcePathStylePrimary;
  let likelyCause = 'All R2 diagnostic operations succeeded.';
  let recommendation = 'No configuration change required.';

  if (!primaryAddressingSucceeded) {
    if (alternateAddressingProbe?.ok) {
      recommendedForcePathStyle = alternateAddressingProbe.forcePathStyle;
      likelyCause = `Addressing mode mismatch: ${forcePathStylePrimary ? 'path-style' : 'virtual-hosted'} failed, while ${alternateAddressingProbe.forcePathStyle ? 'path-style' : 'virtual-hosted'} succeeded.`;
      recommendation = `Set ${provider === 'backblaze-b2' ? 'B2_FORCE_PATH_STYLE' : 'R2_FORCE_PATH_STYLE'}=${String(alternateAddressingProbe.forcePathStyle)} in production environment variables and redeploy.`;
    } else if (anyTimedOut) {
      likelyCause = 'One or more R2 requests timed out before receiving a complete response.';
      recommendation = `Verify outbound HTTPS connectivity to the ${storageProviderLabel()} endpoint host.`;
    } else if (
      primaryPut?.providerCode === 'SignatureDoesNotMatch' ||
      primaryPut?.providerCode === 'InvalidAccessKeyId'
    ) {
      likelyCause = `${storageProviderLabel()} rejected request signing (${primaryPut.providerCode}).`;
      recommendation = `Verify the active provider's access key and secret, the endpoint/region pairing, and container clock skew.`;
    } else if (primaryPut?.httpStatusCode === 403 || primaryList?.httpStatusCode === 403) {
      likelyCause = `${storageProviderLabel()} returned HTTP 403 (${primaryPut?.providerCode || primaryList?.providerCode || 'AccessDenied'}) for both addressing modes.`;
      recommendation =
        'Verify the application key is restricted to the selected bucket and includes file list, read, write and delete capabilities; verify the S3 endpoint matches the bucket region.';
    } else {
      likelyCause = `R2 diagnostic failed (${primaryPut?.providerCode || primaryGet?.providerCode || primaryList?.providerCode || primaryDelete?.providerCode || primaryPut?.errorName || 'unknown error'}).`;
      recommendation = 'Review the failed operation details and endpointInfo (origin-only URL, no trailing bucket path).';
    }
  }

  const totalDurationMs = Date.now() - startedAt;
  emitLog({
    event: 'diagnostics.complete',
    configured: true,
    totalDurationMs,
    timedOut: anyTimedOut,
    cleanupAttempted,
    cleanupSucceeded,
    putOk: primaryPut?.ok ?? false,
    getOk: primaryGet?.ok ?? false,
    listOk: primaryList?.ok ?? false,
    deleteOk: primaryDelete?.ok ?? false,
    recommendedForcePathStyle,
    alternateSucceeded: Boolean(alternateAddressingProbe?.ok),
  });

  return {
    requestId,
    provider,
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
    forcePathStyleEnv,
    env,
    results,
    ...(alternateAddressingProbe ? { alternateAddressingProbe } : {}),
    summary: {
      healthy: primaryAddressingSucceeded,
      primaryAddressingSucceeded,
      recommendedForcePathStyle,
      likelyCause,
      recommendation,
    },
  };
}

export async function getR2Object(key: string): Promise<Buffer> {
  if (useInMemoryTestStorage) {
    if (activeTestHooks?.onGetObject) {
      return Buffer.from(await activeTestHooks.onGetObject(key));
    }
    const stored = testObjects.get(key);
    if (!stored) throw new Error('Stored media is unavailable.');
    return Buffer.from(stored.body);
  }
  const result = await client().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  if (!result.Body) throw new Error('Stored media is unavailable.');
  return Buffer.from(await result.Body.transformToByteArray());
}
export async function getR2ObjectRange(key: string, maxBytes = 4096): Promise<Buffer> {
  const safeBytes = Math.max(16, Math.min(64 * 1024, Math.floor(maxBytes)));
  if (useInMemoryTestStorage) {
    const stored = testObjects.get(key);
    if (!stored) throw new Error('Stored media is unavailable.');
    return Buffer.from(stored.body.subarray(0, safeBytes));
  }
  const result = await client().send(new GetObjectCommand({
    Bucket: bucket(),
    Key: key,
    Range: `bytes=0-${safeBytes - 1}`,
  }));
  if (!result.Body) throw new Error('Stored media header is unavailable.');
  return Buffer.from(await result.Body.transformToByteArray()).subarray(0, safeBytes);
}
export async function deleteR2Object(key: string): Promise<void> {
  if (useInMemoryTestStorage) {
    if (activeTestHooks?.onDeleteObject) {
      await activeTestHooks.onDeleteObject(key);
      return;
    }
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
