import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApiApp } from '../server.ts';
import {
  classifyR2Error,
  isMissingCorsConfiguration,
  DSP_BROWSER_UPLOAD_ORIGINS,
  supportsBrowserCorsConfiguration,
  createR2Client,
  resolveR2EndpointInfo,
  resolveR2ForcePathStyle,
  runR2Diagnostics,
  type R2SafeErrorSnapshot,
} from '../server/r2Storage.ts';
import { GetObjectCommand, PutObjectCommand, ListObjectsV2Command, DeleteObjectCommand } from '@aws-sdk/client-s3';

test('missing bucket CORS is recognized across Backblaze and AWS SDK error-name casing', () => {
  assert.equal(isMissingCorsConfiguration({ name: 'NoSuchCorsConfiguration' }), true);
  assert.equal(isMissingCorsConfiguration({ Code: 'NoSuchCORSConfiguration' }), true);
  assert.equal(isMissingCorsConfiguration({ code: 'NoSuchCorsConfiguration' }), true);
  assert.equal(isMissingCorsConfiguration({ name: 'AccessDenied' }), false);
  assert.equal(isMissingCorsConfiguration(null), false);
});

test('browser multipart CORS configuration supports both Backblaze B2 and Cloudflare R2', () => {
  assert.equal(supportsBrowserCorsConfiguration('backblaze-b2'), true);
  assert.equal(supportsBrowserCorsConfiguration('r2'), true);
});

test('Backblaze browser multipart CORS allowlist includes canonical DSP SMART production and sandbox origins', () => {
  assert.ok(DSP_BROWSER_UPLOAD_ORIGINS.includes('https://app.dsp-smart.com.ng'));
  assert.ok(DSP_BROWSER_UPLOAD_ORIGINS.includes('https://sandbox-app.dsp-smart.com.ng'));
  assert.ok(DSP_BROWSER_UPLOAD_ORIGINS.includes('https://dsp-crm-theta.vercel.app'));
  assert.ok(DSP_BROWSER_UPLOAD_ORIGINS.includes('http://localhost:5173'));
});

const TEST_ACCESS_KEY = 'R2_TEST_ACCESS_KEY_NEVER_LOG_ME';
const TEST_SECRET_KEY = 'R2_TEST_SECRET_KEY_NEVER_LOG_ME_12345';

test('R2 signing diagnostics expose safe SigV4 scope without credentials or object keys', async () => {
  let snapshot: any = null;
  let requestPath = '';
  const server = http.createServer((req, res) => {
    requestPath = req.url || '';
    req.resume();
    req.on('end', () => { res.writeHead(200, { ETag: '"signed-ok"' }); res.end(); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const s3 = createR2Client({
      endpointOverride: endpoint,
      credentialsOverride: { accessKeyId: TEST_ACCESS_KEY, secretAccessKey: TEST_SECRET_KEY },
      onSigningSnapshot: (value) => { snapshot = value; },
    });
    await s3.send(new PutObjectCommand({
      Bucket: 'dsp-smart-media',
      Key: 'private-org/ai_generated/private-file.webp',
      Body: Buffer.from('x'),
      ContentType: 'image/webp',
      ContentLength: 1,
    }));
    s3.destroy();
    assert.equal(snapshot.algorithm, 'AWS4-HMAC-SHA256');
    assert.equal(snapshot.signingRegion, 'auto');
    assert.equal(snapshot.signingService, 's3');
    assert.equal(snapshot.host, '127.0.0.1');
    assert.equal(snapshot.pathStyle, true);
    assert.equal(snapshot.bucketPathPresent, true);
    assert.ok(snapshot.signedHeaderNames.includes('host'));
    assert.equal(JSON.stringify(snapshot).includes(TEST_ACCESS_KEY), false);
    assert.equal(JSON.stringify(snapshot).includes(TEST_SECRET_KEY), false);
    assert.equal(JSON.stringify(snapshot).includes('private-file'), false);
    assert.ok(requestPath.startsWith('/dsp-smart-media/'));
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('resolveR2EndpointInfo normalizes origin and flags accidental bucket path', () => {
  const prev = process.env.R2_ENDPOINT;
  try {
    process.env.R2_ENDPOINT = 'https://549837b9308b67baf1931d6a3b7fcb1a.eu.r2.cloudflarestorage.com/dsp-smart-media/';
    const info = resolveR2EndpointInfo();
    assert.equal(info.isValid, true);
    assert.equal(info.endpoint, 'https://549837b9308b67baf1931d6a3b7fcb1a.eu.r2.cloudflarestorage.com');
    assert.equal(info.endpointHost, '549837b9308b67baf1931d6a3b7fcb1a.eu.r2.cloudflarestorage.com');
    assert.equal(info.endpointHadPath, true);
    assert.equal(info.usesEuJurisdiction, true);
  } finally {
    if (prev === undefined) delete process.env.R2_ENDPOINT;
    else process.env.R2_ENDPOINT = prev;
  }
});

test('Backblaze B2 client signs requests with the configured B2 region and path-style addressing', async () => {
  const envKeys = ['STORAGE_PROVIDER', 'B2_REGION', 'B2_FORCE_PATH_STYLE'] as const;
  const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  let snapshot: any = null;
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => { res.writeHead(200, { ETag: '"b2-signed-ok"' }); res.end(); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    process.env.STORAGE_PROVIDER = 'backblaze-b2';
    process.env.B2_REGION = 'eu-central-003';
    delete process.env.B2_FORCE_PATH_STYLE;

    const s3 = createR2Client({
      endpointOverride: endpoint,
      credentialsOverride: { accessKeyId: TEST_ACCESS_KEY, secretAccessKey: TEST_SECRET_KEY },
      onSigningSnapshot: (value) => { snapshot = value; },
    });
    await s3.send(new PutObjectCommand({
      Bucket: 'dsp-smart-media',
      Key: 'tenant-a/private/creative.webp',
      Body: Buffer.from('x'),
      ContentType: 'image/webp',
      ContentLength: 1,
    }));
    s3.destroy();

    assert.equal(snapshot.signingRegion, 'eu-central-003');
    assert.equal(snapshot.signingService, 's3');
    assert.equal(snapshot.pathStyle, true);
    assert.equal(snapshot.bucketPathPresent, true);
    assert.equal(snapshot.host, '127.0.0.1');
    assert.equal(JSON.stringify(snapshot).includes(TEST_ACCESS_KEY), false);
    assert.equal(JSON.stringify(snapshot).includes(TEST_SECRET_KEY), false);
  } finally {
    for (const key of envKeys) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('R2 client captures Cloudflare XML error fields before SDK consumes body and omits default CRC32 headers', async () => {
  let receivedHeaders: Record<string, any> = {};
  const server = http.createServer((req, res) => {
    receivedHeaders = { ...req.headers };
    req.resume();
    req.on('end', () => {
      res.writeHead(403, {
        'Content-Type': 'application/xml',
        'cf-ray': '9f8e7d6c5b4a-AMS',
        'x-amz-request-id': 'hdr-req-42',
        'x-amz-bucket-region': 'WEUR',
        server: 'cloudflare',
      });
      res.end(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<Error>' +
          '<Code>SignatureDoesNotMatch</Code>' +
          '<Message>The request signature we calculated does not match the signature you provided.</Message>' +
          '<Region>WEUR</Region>' +
          '<RequestId>xml-req-99</RequestId>' +
          '<HostId>xml-host-77</HostId>' +
          '<SecretLeak>SHOULD_NOT_APPEAR</SecretLeak>' +
          '</Error>'
      );
    });
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    let captured: R2SafeErrorSnapshot | null = null;
    const s3 = createR2Client({
      endpointOverride: endpoint,
      forcePathStyle: true,
      credentialsOverride: { accessKeyId: TEST_ACCESS_KEY, secretAccessKey: TEST_SECRET_KEY },
      onErrorSnapshot: (snap) => {
        captured = snap;
      },
    });

    await assert.rejects(
      () =>
        s3.send(
          new PutObjectCommand({
            Bucket: 'dsp-smart-media',
            Key: '_r2-diagnostics/test.txt',
            Body: Buffer.from('hello'),
            ContentType: 'text/plain',
            ContentLength: 5,
          })
        ),
      (err: any) => err?.$metadata?.httpStatusCode === 403 && err?.Code === 'SignatureDoesNotMatch'
    );

    // Extra AWS SDK v3 default CRC32 headers must be absent on PutObject
    assert.equal(receivedHeaders['x-amz-checksum-crc32'], undefined);
    assert.equal(receivedHeaders['x-amz-sdk-checksum-algorithm'], undefined);

    // Allow-listed XML fields must all be captured before stream consumption
    const snap = captured as R2SafeErrorSnapshot | null;
    assert.ok(snap);
    assert.equal(snap.httpStatusCode, 403);
    assert.equal(snap.providerCode, 'SignatureDoesNotMatch');
    assert.equal(
      snap.providerMessage,
      'The request signature we calculated does not match the signature you provided.'
    );
    assert.equal(snap.providerRegion, 'WEUR');
    assert.equal(snap.providerRequestId, 'xml-req-99');
    assert.equal(snap.providerHostId, 'xml-host-77');
    assert.equal(snap.responseHeaders.cloudflareRay, '9f8e7d6c5b4a-AMS');
    assert.equal(snap.responseHeaders.bucketRegion, 'WEUR');

    const serialized = JSON.stringify(captured);
    assert.equal(serialized.includes('SHOULD_NOT_APPEAR'), false);
    assert.equal(serialized.includes(TEST_ACCESS_KEY), false);
    assert.equal(serialized.includes(TEST_SECRET_KEY), false);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('runR2Diagnostics runs Put/Get/List/Delete, always cleans up on Get failure, and never leaks secrets', async () => {
  const objects = new Map<string, Buffer>();
  const opsSeen: Array<{ method: string; url: string }> = [];

  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    opsSeen.push({ method: req.method || '', url });
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      if (req.method === 'PUT') {
        objects.set(url.split('?')[0], body);
        res.writeHead(200, { ETag: '"diag-etag"' });
        res.end();
        return;
      }
      if (req.method === 'GET' && url.includes('list-type=2')) {
        assert.ok(url.includes('prefix=_r2-diagnostics%2F'), 'ListObjectsV2 must stay scoped to _r2-diagnostics/');
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(
          `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>dsp-smart-media</Name><KeyCount>${objects.size}</KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>`
        );
        return;
      }
      if (req.method === 'GET') {
        // Force GetObject failure to prove DeleteObject still runs!
        res.writeHead(403, { 'Content-Type': 'application/xml' });
        res.end(
          '<?xml version="1.0" encoding="UTF-8"?><Error><Code>AccessDenied</Code><Message>Get blocked for test</Message><RequestId>get-req-1</RequestId></Error>'
        );
        return;
      }
      if (req.method === 'DELETE') {
        objects.delete(url.split('?')[0]);
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const diag = await runR2Diagnostics({
      endpointOverride: endpoint,
      bucketOverride: 'dsp-smart-media',
      credentialsOverride: { accessKeyId: TEST_ACCESS_KEY, secretAccessKey: TEST_SECRET_KEY },
      forcePathStylePrimary: true,
    });

    assert.equal(diag.configured, true);
    assert.deepEqual(
      diag.results.map((r) => [r.operation, r.ok]),
      [
        ['PutObject', true],
        ['GetObject', false],
        ['ListObjectsV2', true],
        ['DeleteObject', true],
      ]
    );
    const getResult = diag.results.find((r) => r.operation === 'GetObject')!;
    assert.equal(getResult.providerCode, 'AccessDenied');
    assert.equal(getResult.providerMessage, 'Get blocked for test');
    assert.equal(getResult.providerRequestId, 'get-req-1');
    assert.equal(objects.size, 0, 'Diagnostic object must be deleted even after GetObject failed');

    const serialized = JSON.stringify(diag);
    assert.equal(serialized.includes(TEST_ACCESS_KEY), false);
    assert.equal(serialized.includes(TEST_SECRET_KEY), false);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('POST /api/platform-admin/r2-diagnostics requires authentication', async () => {
  const app = createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/platform-admin/r2-diagnostics`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Organization-Id': 'f8fee13b-46b9-4f7f-8ab9-e978595579ee',
      },
    });
    assert.equal(res.status, 401);
    assert.ok(res.headers.get('x-diagnostic-request-id'));
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('runR2Diagnostics times out promptly on hanging PutObject and never leaks secrets in logs', async () => {
  const server = http.createServer((req, _res) => {
    // Deliberately never respond to simulate stalled R2/network connection
    req.resume();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const logs: Array<Record<string, unknown>> = [];

  try {
    const started = Date.now();
    const diag = await runR2Diagnostics({
      endpointOverride: endpoint,
      bucketOverride: 'dsp-smart-media',
      credentialsOverride: { accessKeyId: TEST_ACCESS_KEY, secretAccessKey: TEST_SECRET_KEY },
      forcePathStylePrimary: true,
      operationTimeoutMs: 250,
      totalTimeoutMs: 450,
      onLog: (entry) => logs.push(entry),
    });
    const elapsed = Date.now() - started;

    assert.ok(elapsed < 2000, `Expected fast timeout, got ${elapsed}ms`);
    assert.equal(diag.timedOut, true);
    assert.equal(diag.cleanupAttempted, false);
    const putResult = diag.results.find((r) => r.operation === 'PutObject')!;
    assert.equal(putResult.ok, false);
    assert.equal(putResult.timedOut, true);
    assert.equal(putResult.errorName, 'TimeoutError');

    const logBlob = JSON.stringify(logs);
    assert.ok(logs.some((l) => l.event === 'diagnostics.start'));
    assert.ok(logs.some((l) => l.event === 'op.start' && l.operation === 'PutObject'));
    assert.ok(logs.some((l) => l.event === 'op.end' && l.operation === 'PutObject' && l.timedOut === true));
    assert.ok(logs.some((l) => l.event === 'diagnostics.complete'));
    assert.equal(logBlob.includes(TEST_ACCESS_KEY), false);
    assert.equal(logBlob.includes(TEST_SECRET_KEY), false);
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('runR2Diagnostics aborts stalled GetObject body and always runs DeleteObject cleanup', async () => {
  const objects = new Map<string, Buffer>();
  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.method === 'PUT') {
        objects.set(url.split('?')[0], Buffer.concat(chunks));
        res.writeHead(200, { ETag: '"ok"' });
        res.end();
        return;
      }
      if (req.method === 'GET' && url.includes('list-type=2')) {
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(
          `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>dsp-smart-media</Name><KeyCount>${objects.size}</KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>`
        );
        return;
      }
      if (req.method === 'GET') {
        // Send headers then stall body indefinitely
        res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': '500' });
        res.write('partial-data');
        return;
      }
      if (req.method === 'DELETE') {
        objects.delete(url.split('?')[0]);
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const diag = await runR2Diagnostics({
      endpointOverride: endpoint,
      bucketOverride: 'dsp-smart-media',
      credentialsOverride: { accessKeyId: TEST_ACCESS_KEY, secretAccessKey: TEST_SECRET_KEY },
      forcePathStylePrimary: true,
      operationTimeoutMs: 250,
      totalTimeoutMs: 2000,
      cleanupTimeoutMs: 1000,
      onLog: () => {},
    });

    assert.equal(diag.timedOut, true);
    assert.equal(diag.cleanupAttempted, true);
    assert.equal(diag.cleanupSucceeded, true);
    assert.equal(diag.results.find((r) => r.operation === 'PutObject')?.ok, true);
    assert.equal(diag.results.find((r) => r.operation === 'GetObject')?.timedOut, true);
    assert.equal(diag.results.find((r) => r.operation === 'DeleteObject')?.ok, true);
    assert.equal(objects.size, 0, 'Diagnostic object must be cleaned up after stalled GetObject');
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('POST /api/platform-admin/r2-diagnostics handles timeout (504), unexpected failure (502), rejected creds (401), and success (200)', async () => {
  const INTERNAL_ORG_ID = 'f8fee13b-46b9-4f7f-8ab9-e978595579ee';
  const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  const makeMockSupabase = () => {
    const tableRows = (t: string): Record<string, any>[] => {
      if (t === 'user_profiles') {
        return [{ id: ADMIN_ID, full_name: 'Admin', email: 'admin@dsp.test', status: 'active', is_platform_super_admin: true, platform_role: 'super_admin' }];
      }
      if (t === 'organizations') {
        return [{ id: INTERNAL_ORG_ID, name: 'DSP CRM', slug: 'dsp-crm-agency', organization_type: 'internal', status: 'active', owner_user_id: ADMIN_ID, deleted_at: null, settings: {} }];
      }
      if (t === 'organization_members') {
        return [{ organization_id: INTERNAL_ORG_ID, user_id: ADMIN_ID, membership_status: 'active' }];
      }
      return [];
    };
    const qb = (rows: Record<string, any>[]) => {
      let filtered = [...rows];
      const b: any = {
        select: () => b,
        eq: (k: string, v: any) => { filtered = filtered.filter((r) => r[k] === v); return b; },
        neq: (k: string, v: any) => { filtered = filtered.filter((r) => r[k] !== v); return b; },
        is: (k: string, v: any) => { filtered = filtered.filter((r) => (v === null ? r[k] == null : r[k] === v)); return b; },
        in: (k: string, vs: any[]) => { const s = new Set(vs); filtered = filtered.filter((r) => s.has(r[k])); return b; },
        order: () => b,
        maybeSingle: () => Promise.resolve({ data: filtered[0] ?? null, error: null }),
        then: (res: any, rej: any) => Promise.resolve({ data: filtered, error: null }).then(res, rej),
      };
      return b;
    };
    const serviceClient = {
      auth: {
        getUser: async (tok: string) =>
          tok === 'valid-admin'
            ? { data: { user: { id: ADMIN_ID, email: 'admin@dsp.test', user_metadata: {} } }, error: null }
            : { data: { user: null }, error: { message: 'Invalid token' } },
        mfa: {
          getAuthenticatorAssuranceLevel: async (tok: string) => ({
            data: { currentLevel: tok === 'valid-admin' ? 'aal2' : 'aal1', nextLevel: 'aal2' },
            error: null,
          }),
        },
      },
      from: (t: string) => qb(tableRows(t)),
      rpc: async () => ({ data: true, error: null }),
    } as any;
    const userClientFactory = () => ({
      from: (t: string) => qb(tableRows(t)),
      rpc: async () => ({ data: true, error: null }),
    }) as any;
    return { supabaseClient: serviceClient, userClientFactory };
  };

  const runScenario = async (
    runner: (opts: { requestId: string }) => Promise<any>,
    token: string
  ) => {
    const app = createApiApp({
      platformAuth: makeMockSupabase(),
      r2Diagnostics: { runner, routeTimeoutMs: 250 },
    });
    const srv = http.createServer(app);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    try {
      const res = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/platform-admin/r2-diagnostics`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Organization-Id': INTERNAL_ORG_ID,
          'Content-Type': 'application/json',
        },
      });
      return { status: res.status, body: await res.json() };
    } finally {
      srv.closeAllConnections?.();
      await new Promise<void>((r) => srv.close(() => r()));
    }
  };

  // Rejected credentials -> 401
  const rejected = await runScenario(async () => ({ ok: true }), 'bad-token');
  assert.equal(rejected.status, 401);

  // Hanging runner -> 504 JSON with lastPhase
  const timedOut = await runScenario(() => new Promise(() => {}), 'valid-admin');
  assert.equal(timedOut.status, 504);
  assert.equal(timedOut.body.timedOut, true);
  assert.equal(timedOut.body.lastPhase, 'r2_diagnostics');
  assert.ok(timedOut.body.requestId);

  // Unexpected throw -> 502 JSON
  const failed = await runScenario(async () => { throw new Error('boom'); }, 'valid-admin');
  assert.equal(failed.status, 502);
  assert.ok(failed.body.requestId);

  // Successful completion -> 200 JSON
  const ok = await runScenario(async ({ requestId }) => ({ requestId, configured: true, results: [] }), 'valid-admin');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.configured, true);
  assert.ok(ok.body.requestId);
});

test('resolveR2ForcePathStyle defaults to true for R2 and honors R2_FORCE_PATH_STYLE env override', () => {
  const prev = process.env.R2_FORCE_PATH_STYLE;
  try {
    delete process.env.R2_FORCE_PATH_STYLE;
    assert.equal(resolveR2ForcePathStyle(), true);

    process.env.R2_FORCE_PATH_STYLE = 'false';
    assert.equal(resolveR2ForcePathStyle(), false);
    assert.equal(resolveR2ForcePathStyle(true), true);

    process.env.R2_FORCE_PATH_STYLE = 'true';
    assert.equal(resolveR2ForcePathStyle(), true);
    assert.equal(resolveR2ForcePathStyle(false), false);
  } finally {
    if (prev === undefined) delete process.env.R2_FORCE_PATH_STYLE;
    else process.env.R2_FORCE_PATH_STYLE = prev;
  }
});

test('R2 client performs full Put/Get/List/Delete round-trip using path-style addressing', async () => {
  const objects = new Map<string, Buffer>();
  const requests: Array<{ method: string; path: string; host: string }> = [];

  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    const cleanPath = url.split('?')[0];
    requests.push({ method: req.method || '', path: cleanPath, host: String(req.headers.host || '') });
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.method === 'PUT') {
        objects.set(cleanPath, Buffer.concat(chunks));
        res.writeHead(200, { ETag: '"roundtrip-etag"' });
        res.end();
        return;
      }
      if (req.method === 'GET' && url.includes('list-type=2')) {
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(
          `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>dsp-smart-media</Name><KeyCount>${objects.size}</KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>`
        );
        return;
      }
      if (req.method === 'GET') {
        const data = objects.get(cleanPath);
        if (!data) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': String(data.length) });
        res.end(data);
        return;
      }
      if (req.method === 'DELETE') {
        objects.delete(cleanPath);
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const endpoint = `http://127.0.0.1:${port}`;

  try {
    const s3 = createR2Client({
      endpointOverride: endpoint,
      credentialsOverride: { accessKeyId: TEST_ACCESS_KEY, secretAccessKey: TEST_SECRET_KEY },
    });
    const key = 'org-1/ai_generated/sample.webp';
    const payload = Buffer.from('webp-bytes-test');

    await s3.send(new PutObjectCommand({ Bucket: 'dsp-smart-media', Key: key, Body: payload, ContentType: 'image/webp', ContentLength: payload.length }));
    const fetched = await s3.send(new GetObjectCommand({ Bucket: 'dsp-smart-media', Key: key }));
    assert.deepEqual(Buffer.from(await fetched.Body!.transformToByteArray()), payload);

    const listed = await s3.send(new ListObjectsV2Command({ Bucket: 'dsp-smart-media', Prefix: 'org-1/' }));
    assert.equal(listed.KeyCount, 1);

    await s3.send(new DeleteObjectCommand({ Bucket: 'dsp-smart-media', Key: key }));
    assert.equal(objects.size, 0);

    // Every single request must use path-style (/dsp-smart-media/...) on the configured host (no bucket subdomain).
    for (const r of requests) {
      assert.equal(r.host, `127.0.0.1:${port}`);
      assert.ok(r.path.startsWith('/dsp-smart-media'), `Expected path-style URL, got ${r.path}`);
    }
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('runR2Diagnostics probes alternate addressing on AccessDenied and recommends the working mode', async () => {
  const objects = new Map<string, Buffer>();
  let putCount = 0;
  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    const cleanPath = url.split('?')[0];
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.method === 'PUT') {
        putCount += 1;
        if (putCount === 1) {
          // Simulate primary addressing failing with 403 AccessDenied
          res.writeHead(403, { 'Content-Type': 'application/xml', 'cf-ray': 'ray-vh-403' });
          res.end(
            '<?xml version="1.0" encoding="UTF-8"?><Error><Code>AccessDenied</Code><Message>Access Denied</Message><RequestId>vh-req-1</RequestId></Error>'
          );
          return;
        }
        objects.set(cleanPath, Buffer.concat(chunks));
        res.writeHead(200, { ETag: '"alt-ok"' });
        res.end();
        return;
      }
      if (req.method === 'GET' && url.includes('list-type=2')) {
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(
          `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>dsp-smart-media</Name><KeyCount>${objects.size}</KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>`
        );
        return;
      }
      if (req.method === 'DELETE') {
        objects.delete(cleanPath);
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const diag = await runR2Diagnostics({
      endpointOverride: endpoint,
      bucketOverride: 'dsp-smart-media',
      credentialsOverride: { accessKeyId: TEST_ACCESS_KEY, secretAccessKey: TEST_SECRET_KEY },
      forcePathStylePrimary: false,
      onLog: () => {},
    });

    assert.equal(diag.forcePathStylePrimary, false);
    assert.equal(diag.results.find((r) => r.operation === 'PutObject')?.ok, false);
    assert.equal(diag.alternateAddressingProbe?.forcePathStyle, true);
    assert.equal(diag.alternateAddressingProbe?.ok, true);
    assert.equal(diag.alternateAddressingProbe?.listOk, true);
    assert.equal(diag.alternateAddressingProbe?.cleanupSucceeded, true);
    assert.equal(diag.summary?.recommendedForcePathStyle, true);
    assert.match(diag.summary?.recommendation || '', /R2_FORCE_PATH_STYLE=true/);
    assert.equal(objects.size, 0, 'Alternate diagnostic object must be deleted');

    const serialized = JSON.stringify(diag);
    assert.equal(serialized.includes(TEST_ACCESS_KEY), false);
    assert.equal(serialized.includes(TEST_SECRET_KEY), false);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('createR2Client builds path-style EU jurisdiction URLs by default vs virtual-hosted when disabled', async () => {
  const captureRequestTarget = async (forcePathStyle?: boolean) => {
    const s3 = createR2Client({
      endpointOverride: 'https://549837b9308b67baf1931d6a3b7fcb1a.eu.r2.cloudflarestorage.com',
      ...(forcePathStyle !== undefined ? { forcePathStyle } : {}),
      credentialsOverride: { accessKeyId: TEST_ACCESS_KEY, secretAccessKey: TEST_SECRET_KEY },
    });
    let captured: { hostname: string; path: string } | null = null;
    s3.middlewareStack.add(
      () => async (args: any) => {
        captured = { hostname: args.request.hostname, path: args.request.path };
        throw new Error('STOP_BEFORE_NETWORK');
      },
      { step: 'finalizeRequest', priority: 'low', name: 'captureTarget' }
    );
    await assert.rejects(
      () =>
        s3.send(
          new PutObjectCommand({
            Bucket: 'dsp-smart-media',
            Key: 'org-1/ai_generated/visual.webp',
            Body: Buffer.from('x'),
            ContentType: 'image/webp',
            ContentLength: 1,
          })
        ),
      /STOP_BEFORE_NETWORK/
    );
    return captured!;
  };

  const defaultTarget = await captureRequestTarget();
  assert.equal(defaultTarget.hostname, '549837b9308b67baf1931d6a3b7fcb1a.eu.r2.cloudflarestorage.com');
  assert.equal(defaultTarget.path, '/dsp-smart-media/org-1/ai_generated/visual.webp');

  const virtualTarget = await captureRequestTarget(false);
  assert.equal(virtualTarget.hostname, 'dsp-smart-media.549837b9308b67baf1931d6a3b7fcb1a.eu.r2.cloudflarestorage.com');
  assert.equal(virtualTarget.path, '/org-1/ai_generated/visual.webp');
});

test('classifyR2Error maps provider failures to safe non-500 R2StorageError metadata', () => {
  const denied = classifyR2Error(
    {
      name: 'AccessDenied',
      message: 'Access Denied',
      $metadata: { httpStatusCode: 403, requestId: 'req-403' },
    },
    {
      forcePathStyle: true,
      endpointHost: 'acct.eu.r2.cloudflarestorage.com',
      usesEuJurisdiction: true,
      snapshot: {
        operation: 'PutObject',
        endpointHost: 'acct.eu.r2.cloudflarestorage.com',
        forcePathStyle: true,
        httpStatusCode: 403,
        errorName: null,
        errorMessage: null,
        providerCode: 'AccessDenied',
        providerMessage: 'Access Denied',
        providerRegion: 'WEUR',
        providerRequestId: 'xml-403',
        providerHostId: null,
        responseHeaders: {
          requestId: 'req-403',
          extendedRequestId: null,
          cloudflareRay: 'ray-eu-123',
          bucketRegion: 'WEUR',
          server: 'cloudflare',
          contentType: 'application/xml',
          date: null,
        },
        requestId: 'req-403',
        extendedRequestId: null,
      },
    }
  );
  assert.equal(denied.status, 502);
  assert.equal(denied.code, 'R2_ACCESS_DENIED');
  assert.equal(denied.errorCategory, 'storage');
  assert.equal(denied.cloudflareRay, 'ray-eu-123');
  assert.equal(denied.providerRequestId, 'xml-403');
  assert.match(denied.message, /storage access error/i);

  const sig = classifyR2Error({
    name: 'SignatureDoesNotMatch',
    Code: 'SignatureDoesNotMatch',
    $metadata: { httpStatusCode: 403 },
  });
  assert.equal(sig.status, 502);
  assert.equal(sig.code, 'R2_SIGNATURE_MISMATCH');
  assert.equal(sig.retryable, false);

  const timeout = classifyR2Error({ name: 'TimeoutError', message: 'timed out' });
  assert.equal(timeout.status, 503);
  assert.equal(timeout.code, 'R2_TIMEOUT');
  assert.equal(timeout.retryable, true);
});


