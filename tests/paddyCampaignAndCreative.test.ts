import assert from 'node:assert/strict';
import test from 'node:test';
import { createOpenAiTextClient, resolvePaddyTextModel } from '../server/paddyArchitect.ts';
import { createOpenAiImageGenerator } from '../server/paddyCreativeStudio.ts';
import {
  createStubOpenAiImageGenerator,
  createStubOpenAiTextClient,
  makePaddyTestHarness,
  ORG_VISION,
  SAMPLE_PNG_BASE64,
  USER_APPROVER,
  USER_MARKETER,
} from './paddyTestHarness.ts';

function createMetaReadFetchMock() {
  return (async (input: RequestInfo | URL) => {
    const urlStr = typeof input === 'string' ? input : input.toString();
    if (urlStr.includes('/adspixels')) {
      return new Response(
        JSON.stringify({ data: [{ id: '9988776655', name: 'Vision Planet Pixel' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (urlStr.includes('/me/accounts')) {
      return new Response(
        JSON.stringify({ data: [{ id: '5544332211', name: 'Vision Planet Page' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (urlStr.includes('/search?type=adinterest')) {
      return new Response(
        JSON.stringify({ data: [{ id: '6003139266461', name: 'Eye care' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        id: 'act_100200300400',
        account_id: '100200300400',
        name: 'Vision Planet Ad Account',
        currency: 'NGN',
        timezone_name: 'Africa/Lagos',
        account_status: 1,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;
}

test('Brief check detects missing fields, plans 10-section blueprint with Special Ad Category compliance, and adapts/edits creatives with real reference images', async () => {
  const capturedPrompts: string[] = [];
  const imageCalls: Array<{ prompt: string; aspectRatio: string; referenceIds: string[] }> = [];

  const harness = makePaddyTestHarness({
    textClient: createStubOpenAiTextClient(capturedPrompts),
    imageGenerator: createStubOpenAiImageGenerator(imageCalls),
    fetchImpl: createMetaReadFetchMock(),
  });
  const baseUrl = await harness.start();

  try {
    // 1. Brief gap detection returns follow-up questions when key details are missing
    const gapRes = await fetch(`${baseUrl}/api/paddy/campaigns/brief-check`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        brief: {
          objective: 'lead_generation',
          productOrService: '',
          offerSummary: '',
          targetAudienceSummary: '',
          targetLocation: '',
          budgetAmount: 0,
        },
      }),
    });
    assert.equal(gapRes.status, 200);
    const gapJson = await gapRes.json();
    assert.equal(gapJson.readyToPlan, false);
    assert.ok(gapJson.questions.some((q: any) => q.fieldKey === 'productOrService' && q.required));
    assert.ok(gapJson.questions.some((q: any) => q.fieldKey === 'targetLocation' && q.required));
    assert.ok(gapJson.questions.some((q: any) => q.fieldKey === 'selectedReferenceAssetIds'));

    // 2. Upload a real brand reference photo so Paddy grounds concepts & sends inlineData bytes
    const refUpload = await fetch(`${baseUrl}/api/paddy/assets/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        title: 'Vision Clinic Optometrist Portrait',
        assetRole: 'location_photo',
        fileName: 'clinic.png',
        mimeType: 'image/png',
        dataBase64: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
      }),
    });
    assert.equal(refUpload.status, 201);
    const refAsset = await refUpload.json();

    // 3. Plan campaign with HOUSING special ad category to test age/gender compliance clamp
    const planRes = await fetch(`${baseUrl}/api/paddy/campaigns/plan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        brief: {
          objective: 'lead_generation',
          productOrService: 'Comprehensive Glaucoma & Vision Screening',
          offerSummary: 'Same-day OCT retina scan and specialist review',
          targetAudienceSummary: 'Working adults in Victoria Island',
          targetLocation: 'Victoria Island, Lagos, Nigeria',
          budgetType: 'daily',
          budgetAmount: 30000,
          currency: 'NGN',
          durationDays: 14,
          destinationType: 'website',
          destinationUrl: 'https://visionplanet.clinic/book',
          ctaPreference: 'BOOK_NOW',
          targetFormats: ['1:1'],
          specialAdCategory: 'HOUSING',
        },
        followUpAnswers: {
          landingCheck: 'Booking confirmation page includes WhatsApp callback',
        },
      }),
    });
    assert.equal(planRes.status, 201);
    const blueprint = await planRes.json();

    assert.equal(blueprint.status, 'ready_for_review');
    assert.equal(capturedPrompts.length, 1);
    assert.equal(blueprint.aiBlueprint.conversion.pixelOrDatasetId, '9988776655');
    assert.equal(blueprint.aiBlueprint.conversion.pageId, '5544332211');
    // Verify Special Ad Category compliance overrides restricted ages (25-54 -> 18-65) & gender ('all')
    const plannedAdSet = blueprint.aiBlueprint.audiences.adSets[0];
    assert.equal(plannedAdSet.targeting.ageMin, 18);
    assert.equal(plannedAdSet.targeting.ageMax, 65);
    assert.deepEqual(plannedAdSet.targeting.genders, ['all']);
    assert.ok(blueprint.creatives.length >= 1);

    const creative = blueprint.creatives[0];
    assert.equal(creative.status, 'generation_pending');
    assert.ok(creative.referenceAssetIds.includes(refAsset.id));

    // 4. Generate creative visual in Pro mode -> real reference bytes sent, version 1 saved
    const genRes = await fetch(`${baseUrl}/api/paddy/creatives/${creative.id}/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        qualityMode: 'pro',
        referenceAssetIds: [refAsset.id],
      }),
    });
    assert.equal(genRes.status, 200);
    const genJson = await genRes.json();
    assert.equal(genJson.modelUsed, 'gpt-image-2.6-sunburst');
    assert.equal(genJson.creative.status, 'ready_for_review');
    assert.equal(genJson.creative.versionNumber, 1);
    assert.ok(genJson.creative.baseAssetId);
    assert.equal(genJson.asset.generationProvider, 'openai');
    assert.deepEqual(imageCalls[0].referenceIds, [refAsset.id]);

    // 5. Conversational image edit sends current asset + brand references -> increments version
    const editRes = await fetch(`${baseUrl}/api/paddy/creatives/${creative.id}/edit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        editInstruction: 'Brighten clinical daylight and move optometrist slightly higher for lower CTA safe zone.',
      }),
    });
    assert.equal(editRes.status, 200);
    const editJson = await editRes.json();
    assert.equal(editJson.creative.versionNumber, 2);
    assert.ok(imageCalls[1].prompt.includes('Brighten clinical daylight'));

    // 6. Adapt format from 1:1 -> 9:16 Stories/Reels creates sibling creative
    const adaptRes = await fetch(`${baseUrl}/api/paddy/creatives/${creative.id}/adapt-formats`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ targetRatios: ['9:16'] }),
    });
    assert.equal(adaptRes.status, 201);
    const adaptJson = await adaptRes.json();
    assert.equal(adaptJson.creatives.length, 1);
    const storyCreative = adaptJson.creatives[0];
    assert.equal(storyCreative.aspectRatio, '9:16');
    assert.equal(storyCreative.dimensions, '1080x1920');

    // 7. Save safe-zone composited PNG overlay -> sets finalAssetId
    const compRes = await fetch(`${baseUrl}/api/paddy/creatives/${creative.id}/composited`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        mimeType: 'image/png',
        dataBase64: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
        overlayConfig: {
          headlineText: 'Clear Vision Starts Here',
          subheadlineText: 'Same-day OCT retina scan in VI',
          ctaText: 'Book Now',
          logoPosition: 'top_right',
          position: 'bottom',
          scrimOpacity: 0.72,
          showSafeZones: true,
        },
      }),
    });
    assert.equal(compRes.status, 200);
    const compJson = await compRes.json();
    assert.ok(compJson.creative.finalAssetId);
    assert.equal(compJson.creative.overlayConfig.headlineText, 'Clear Vision Starts Here');

    // 8. Replace Story creative via manual upload
    const replaceRes = await fetch(`${baseUrl}/api/paddy/creatives/${storyCreative.id}/replace-upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        fileName: 'manual-story.png',
        mimeType: 'image/png',
        dataBase64: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
      }),
    });
    assert.equal(replaceRes.status, 200);
    const replaceJson = await replaceRes.json();
    assert.equal(replaceJson.creative.status, 'ready_for_review');

    // 9. Per-creative human review & approval invalidation on post-approval edit
    // Before any creative is approved, campaign approval MUST fail -> 400
    const noApprovedYet = await fetch(`${baseUrl}/api/paddy/campaigns/${blueprint.id}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({}),
    });
    assert.equal(noApprovedYet.status, 400);

    // Approve primary 1:1 creative and mark 9:16 selected-for-campaign while unapproved
    const rev1 = await fetch(`${baseUrl}/api/paddy/creatives/${creative.id}/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ decision: 'approve', selectedForCampaign: true, comment: 'Crisp safe zones' }),
    });
    assert.equal(rev1.status, 200);

    const selectStoryRes = await fetch(`${baseUrl}/api/paddy/creatives/${storyCreative.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ selectedForCampaign: true }),
    });
    assert.equal(selectStoryRes.status, 200);

    // While 9:16 is still selected & unapproved, campaign approval MUST fail -> 400
    const blockedApprove = await fetch(`${baseUrl}/api/paddy/campaigns/${blueprint.id}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({}),
    });
    assert.equal(blockedApprove.status, 400);

    // Reject 9:16 creative (automatically deselects it from launch)
    const rev2 = await fetch(`${baseUrl}/api/paddy/creatives/${storyCreative.id}/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ decision: 'reject', comment: 'Stick to 1:1 feed placement first' }),
    });
    assert.equal(rev2.status, 200);
    const rev2Json = await rev2.json();
    assert.equal(rev2Json.selectedForCampaign, false);

    // Now campaign approval succeeds with the single approved selected 1:1 creative
    const approveOk = await fetch(`${baseUrl}/api/paddy/campaigns/${blueprint.id}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ comment: 'Approved for controlled feed launch' }),
    });
    assert.equal(approveOk.status, 200);
    const approvedBp = await approveOk.json();
    assert.equal(approvedBp.status, 'approved');
    assert.ok(approvedBp.approvalHash);

    // Editing a blueprint section AFTER approval MUST invalidate approval_hash and reset status
    const postEditRes = await fetch(`${baseUrl}/api/paddy/campaigns/${blueprint.id}/sections/budget`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        sectionData: {
          ...approvedBp.aiBlueprint.budget,
          dailyBudgetAmount: 45000,
        },
        note: 'Raised daily cap slightly',
      }),
    });
    assert.equal(postEditRes.status, 200);
    const invalidatedBp = await postEditRes.json();
    assert.equal(invalidatedBp.status, 'ready_for_review');
    assert.equal(invalidatedBp.approvalHash, null);
    assert.equal(invalidatedBp.sectionReviews.budget.status, 'human_edited');
  } finally {
    await harness.stop();
  }
});

test('Honest failure handling & OpenAI provider integration: missing OPENAI_API_KEY, model priority, and /v1/images/generations vs /v1/images/edits', async () => {
  const prevKey = process.env.OPENAI_API_KEY;
  const prevPaddyModel = process.env.OPENAI_PADDY_MODEL;
  const prevModel = process.env.OPENAI_MODEL;
  const prevImgModel = process.env.OPENAI_IMAGE_MODEL;
  const prevImgProModel = process.env.OPENAI_IMAGE_PRO_MODEL;

  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_PADDY_MODEL;
  delete process.env.OPENAI_MODEL;
  try {
    assert.equal(resolvePaddyTextModel(), 'gpt-4o');
    process.env.OPENAI_MODEL = 'gpt-4o-mini';
    assert.equal(resolvePaddyTextModel(), 'gpt-4o-mini');
    process.env.OPENAI_PADDY_MODEL = 'gpt-4.1';
    assert.equal(resolvePaddyTextModel(), 'gpt-4.1');

    assert.throws(() => createOpenAiTextClient(), (err: any) => {
      assert.equal(err.status, 503);
      assert.match(err.message, /OPENAI_API_KEY/);
      return true;
    });
    assert.throws(() => createOpenAiImageGenerator(), (err: any) => {
      assert.equal(err.status, 503);
      assert.match(err.message, /OPENAI_API_KEY/);
      return true;
    });

    // Verify OpenAI Image API endpoint routing: generations (no refs) vs edits (with refs)
    const apiCalls: Array<{ url: string; contentType: string | null; body: any }> = [];
    const mockOpenAiFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers || {});
      apiCalls.push({ url, contentType: headers.get('content-type'), body: init?.body });
      if (url.includes('/v1/chat/completions')) {
        return new Response(
          JSON.stringify({
            model: 'gpt-4o',
            choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ data: [{ b64_json: SAMPLE_PNG_BASE64 }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    delete process.env.OPENAI_PADDY_MODEL;
    delete process.env.OPENAI_MODEL;
    const textClient = createOpenAiTextClient('sk-test-openai-key', mockOpenAiFetch);
    const chatRes = await textClient.generateJson({ systemInstruction: 'sys', prompt: 'hello' });
    assert.equal(chatRes.modelUsed, 'gpt-4o');
    assert.equal(apiCalls[0].url, 'https://api.openai.com/v1/chat/completions');
    const chatBody = JSON.parse(String(apiCalls[0].body));
    assert.equal(chatBody.model, 'gpt-4o');
    assert.deepEqual(chatBody.response_format, { type: 'json_object' });

    const imgGen = createOpenAiImageGenerator('sk-test-openai-key', mockOpenAiFetch);
    const stdRes = await imgGen.generateImage({
      prompt: 'Clean daylight clinic reception',
      aspectRatio: '1:1',
      qualityMode: 'standard',
    });
    assert.equal(stdRes.modelUsed, 'gpt-image-2.6-flare');
    assert.equal(apiCalls[1].url, 'https://api.openai.com/v1/images/generations');
    const stdBody = JSON.parse(String(apiCalls[1].body));
    assert.equal(stdBody.model, 'gpt-image-2.6-flare');
    assert.equal(stdBody.size, '1024x1024');
    assert.equal(stdBody.quality, 'medium');

    const editRes = await imgGen.generateImage({
      prompt: 'Preserve clinic signage and brighten background',
      aspectRatio: '9:16',
      qualityMode: 'standard',
      referenceImages: [
        {
          id: 'ref-1',
          mimeType: 'image/png',
          buffer: Buffer.from(SAMPLE_PNG_BASE64, 'base64'),
        },
      ],
    });
    assert.equal(editRes.modelUsed, 'gpt-image-2.6-sunburst');
    assert.deepEqual(editRes.referenceAssetsUsed, ['ref-1']);
    assert.equal(apiCalls[2].url, 'https://api.openai.com/v1/images/edits');
    assert.ok(apiCalls[2].body instanceof FormData);
    assert.equal((apiCalls[2].body as FormData).get('model'), 'gpt-image-2.6-sunburst');
    assert.equal((apiCalls[2].body as FormData).get('size'), '1024x1536');
    assert.equal((apiCalls[2].body as FormData).get('input_fidelity'), 'high');
    assert.equal((apiCalls[2].body as FormData).getAll('image[]').length, 1);
  } finally {
    if (prevKey !== undefined) process.env.OPENAI_API_KEY = prevKey;
    else delete process.env.OPENAI_API_KEY;
    if (prevPaddyModel !== undefined) process.env.OPENAI_PADDY_MODEL = prevPaddyModel;
    else delete process.env.OPENAI_PADDY_MODEL;
    if (prevModel !== undefined) process.env.OPENAI_MODEL = prevModel;
    else delete process.env.OPENAI_MODEL;
    if (prevImgModel !== undefined) process.env.OPENAI_IMAGE_MODEL = prevImgModel;
    else delete process.env.OPENAI_IMAGE_MODEL;
    if (prevImgProModel !== undefined) process.env.OPENAI_IMAGE_PRO_MODEL = prevImgProModel;
    else delete process.env.OPENAI_IMAGE_PRO_MODEL;
  }

  const failingImageGen = {
    async generateImage() {
      const err: any = new Error('Safety filter rejected prompt');
      err.status = 422;
      throw err;
    },
  };

  const harness = makePaddyTestHarness({
    textClient: createStubOpenAiTextClient(),
    imageGenerator: failingImageGen,
    fetchImpl: createMetaReadFetchMock(),
  });
  const baseUrl = await harness.start();

  try {
    const planRes = await fetch(`${baseUrl}/api/paddy/campaigns/plan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({
        brief: {
          productOrService: 'Contact Lens Fitting',
          offerSummary: 'Free consultation',
          targetAudienceSummary: 'Adults 21-45',
          targetLocation: 'Lagos, Nigeria',
          budgetAmount: 15000,
          targetFormats: ['1:1'],
        },
      }),
    });
    assert.equal(planRes.status, 201);
    const bp = await planRes.json();

    const failGen = await fetch(`${baseUrl}/api/paddy/creatives/${bp.creatives[0].id}/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({}),
    });
    assert.equal(failGen.status, 422);
    const failBody = await failGen.json();
    assert.match(failBody.error, /Safety filter rejected/);

    // Verify no asset was fabricated on the creative
    const bpAfter = await (
      await fetch(`${baseUrl}/api/paddy/campaigns/${bp.id}`, {
        headers: {
          Authorization: `Bearer test-user-${USER_MARKETER}`,
          'X-Organization-Id': ORG_VISION,
        },
      })
    ).json();
    assert.equal(bpAfter.creatives[0].baseAssetId, null);
    assert.equal(bpAfter.creatives[0].status, 'generation_pending');
  } finally {
    await harness.stop();
  }
});
