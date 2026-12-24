import assert from 'node:assert/strict';
import test from 'node:test';
import {
  makePaddyTestHarness,
  ORG_OTHER,
  ORG_VISION,
  SAMPLE_PNG_BASE64,
  USER_APPROVER,
  USER_CONTENT_MANAGER,
  USER_MARKETER,
  USER_OTHER_ORG,
  USER_VIEWER,
} from './paddyTestHarness.ts';
import { detectMagicMimeType, validateUploadedAssetBuffer } from '../server/paddyBrandRepo.ts';

test('Brand Profile & Asset Library enforce multi-tenant isolation, permissions, and workspace rules', async () => {
  const harness = makePaddyTestHarness();
  const baseUrl = await harness.start();

  try {
    // 1. Reject body-supplied organizationId or missing trusted workspace
    const bodyOrgRes = await fetch(`${baseUrl}/api/paddy/brand-profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ organizationId: ORG_VISION, businessName: 'Vision Clinic' }),
    });
    assert.equal(bodyOrgRes.status, 400);

    // 2. Viewer lacking write permission cannot edit brand profile -> 403
    const viewerPut = await fetch(`${baseUrl}/api/paddy/brand-profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_VIEWER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ businessName: 'Attempted Overwrite' }),
    });
    assert.equal(viewerPut.status, 403);

    // 3. Authorized marketer updates brand profile & creative memory
    const updateRes = await fetch(`${baseUrl}/api/paddy/brand-profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        businessName: 'Vision Planet Eye Clinic',
        industry: 'Ophthalmology',
        usps: ['Consultant ophthalmologists', 'Same-day diagnostic imaging'],
        locationsServiceAreas: ['Victoria Island, Lagos'],
        prohibitedStyles: ['neon cyberpunk'],
      }),
    });
    assert.equal(updateRes.status, 200);
    const savedProfile = await updateRes.json();
    assert.equal(savedProfile.usps.length, 2);

    const memRes = await fetch(`${baseUrl}/api/paddy/brand-profile/memory`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ approvedNotes: ['Prefer bright clinical daylight portraits'] }),
    });
    assert.equal(memRes.status, 200);
    const memProfile = await memRes.json();
    assert.ok(memProfile.creativeMemory.approvedNotes.includes('Prefer bright clinical daylight portraits'));

    // 4. Upload real PNG product photo & logo for ORG_VISION
    const uploadRes = await fetch(`${baseUrl}/api/paddy/assets/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        title: 'Clinic Primary Logo',
        assetRole: 'logo_primary',
        fileName: 'logo.png',
        mimeType: 'image/png',
        dataBase64: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
      }),
    });
    assert.equal(uploadRes.status, 201);
    const asset = await uploadRes.json();
    assert.equal(asset.mimeType, 'image/webp');
    assert.equal(asset.width, 1);
    assert.equal(asset.height, 1);

    // 5. Same org member can fetch binary file
    const fileOk = await fetch(`${baseUrl}/api/paddy/assets/${asset.id}/file`, {
      headers: {
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(fileOk.status, 200);
    assert.equal(fileOk.headers.get('content-type'), 'image/webp');

    // 6. Cross-organization user CANNOT read, list, or fetch ORG_VISION's asset binary
    const crossList = await fetch(`${baseUrl}/api/paddy/assets`, {
      headers: {
        Authorization: `Bearer test-user-${USER_OTHER_ORG}`,
        'X-Organization-Id': ORG_OTHER,
      },
    });
    assert.equal(crossList.status, 200);
    const crossData = await crossList.json();
    assert.equal(crossData.assets.length, 0);

    // Even when requesting Vision's asset ID with ORG_OTHER active context -> 404 (not in org)
    const crossFileViaOtherOrg = await fetch(`${baseUrl}/api/paddy/assets/${asset.id}/file`, {
      headers: {
        Authorization: `Bearer test-user-${USER_OTHER_ORG}`,
        'X-Organization-Id': ORG_OTHER,
      },
    });
    assert.equal(crossFileViaOtherOrg.status, 404);

    // And requesting Vision's org directly -> 403
    const crossFileViaVisionOrg = await fetch(`${baseUrl}/api/paddy/assets/${asset.id}/file`, {
      headers: {
        Authorization: `Bearer test-user-${USER_OTHER_ORG}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(crossFileViaVisionOrg.status, 403);

    // 7. A content-only manager (no ads.write / org.manage) can delete a Content Studio creative.
    const contentManagerDelete = await fetch(`${baseUrl}/api/paddy/assets/${asset.id}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer test-user-${USER_CONTENT_MANAGER}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(contentManagerDelete.status, 200);
    assert.deepEqual(await contentManagerDelete.json(), { deleted: true });

    const deletedAssetFile = await fetch(`${baseUrl}/api/paddy/assets/${asset.id}/file`, {
      headers: {
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(deletedAssetFile.status, 404);
  } finally {
    await harness.stop();
  }
});

test('media file signature detection rejects unknown MP4 brands and non-WebM EBML payloads', () => {
  const validMp4 = Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32,
    0x00, 0x00, 0x00, 0x00, 0x6d, 0x70, 0x34, 0x32, 0x69, 0x73, 0x6f, 0x6d,
  ]);
  const unknownBrand = Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x65, 0x76, 0x69, 0x6c,
    0x00, 0x00, 0x00, 0x00, 0x65, 0x76, 0x69, 0x6c, 0x65, 0x76, 0x69, 0x6c,
  ]);
  const genericMatroska = Buffer.from([
    0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01,
  ]);
  const webm = Buffer.from([
    0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84,
    0x77, 0x65, 0x62, 0x6d,
  ]);
  assert.equal(detectMagicMimeType(validMp4), 'video/mp4');
  assert.equal(detectMagicMimeType(unknownBrand), null);
  assert.equal(detectMagicMimeType(genericMatroska), null);
  assert.equal(detectMagicMimeType(webm), 'video/webm');
});

test('Asset upload validation blocks SVG/HTML spoofing, mismatched MIME headers, and oversized payloads', async () => {
  // SVG payload rejected
  const svgBase64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
  assert.throws(() => validateUploadedAssetBuffer(`data:image/svg+xml;base64,${svgBase64}`), /Unsupported or unsafe/);

  // Spoofed PNG header on plain text rejected
  const textBase64 = Buffer.from('not really a png').toString('base64');
  assert.throws(() => validateUploadedAssetBuffer(textBase64, 'image/png'), /Unsupported or unsafe/);

  // PNG bytes claiming to be image/jpeg rejected
  assert.throws(() => validateUploadedAssetBuffer(SAMPLE_PNG_BASE64, 'image/jpeg'), /does not match/);

  // Oversized > 10MB image rejected
  const pngHeader = Buffer.from(SAMPLE_PNG_BASE64, 'base64');
  const hugePng = Buffer.concat([pngHeader, Buffer.alloc(10 * 1024 * 1024 + 128)]);
  assert.throws(() => validateUploadedAssetBuffer(hugePng.toString('base64'), 'image/png'), /exceeds maximum size limit/);
});
