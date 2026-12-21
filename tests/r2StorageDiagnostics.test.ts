import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApiApp } from '../server.ts';
import {
  createR2Client,
  resolveR2EndpointInfo,
  runR2Diagnostics,
  type R2SafeErrorSnapshot,
} from '../server/r2Storage.ts';
import { PutObjectCommand } from '@aws-sdk/client-s3';

const TEST_ACCESS_KEY = 'R2_TEST_ACCESS_KEY_NEVER_LOG_ME';
const TEST_SECRET_KEY = 'R2_TEST_SECRET_KEY_NEVER_LOG_ME_12345';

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
    });
    assert.equal(res.status, 401);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
