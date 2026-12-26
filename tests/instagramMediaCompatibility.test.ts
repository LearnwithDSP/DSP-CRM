import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeInstagramImageForPublishing } from '../server/contentStudio.ts';
import { SAMPLE_PNG_BASE64 } from './paddyTestHarness.ts';

test('Instagram image delivery converts supported source images into JPEG', async () => {
  const source = Buffer.from(SAMPLE_PNG_BASE64, 'base64');
  const jpeg = await normalizeInstagramImageForPublishing(source);

  assert.ok(jpeg.length > 3);
  assert.equal(jpeg.subarray(0, 3).toString('hex'), 'ffd8ff');
});
