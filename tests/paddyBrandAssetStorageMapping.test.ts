import assert from 'node:assert/strict';
import test from 'node:test';
import { mapBrandAssetRow } from '../server/paddyBrandRepo.ts';

const BASE_ASSET_ROW = {
  id: '11111111-1111-4111-8111-111111111111',
  organization_id: '22222222-2222-4222-8222-222222222222',
  asset_role: 'ai_generated',
  title: 'Carousel slide 1',
  file_name: 'slide-1.webp',
  mime_type: 'image/webp',
  file_size_bytes: 1024,
  storage_path: 'org-assets/slide-1.webp',
  created_at: '2026-12-24T00:00:00.000Z',
};

test('brand asset mapping preserves the R2 storage marker for Instagram signed URLs', () => {
  const asset = mapBrandAssetRow({
    ...BASE_ASSET_ROW,
    storage_bucket: 'r2-primary',
  });

  assert.equal(asset.storageBucket, 'r2-primary');
  assert.equal(asset.storagePath, BASE_ASSET_ROW.storage_path);
});

test('brand asset mapping preserves legacy Supabase Storage bucket names', () => {
  const asset = mapBrandAssetRow({
    ...BASE_ASSET_ROW,
    storage_bucket: 'paddy-brand-assets',
  });

  assert.equal(asset.storageBucket, 'paddy-brand-assets');
});
