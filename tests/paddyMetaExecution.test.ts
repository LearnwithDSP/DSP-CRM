import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createStubOpenAiImageGenerator,
  createStubOpenAiTextClient,
  makePaddyTestHarness,
  ORG_VISION,
  SAMPLE_PNG_BASE64,
  USER_APPROVER,
  USER_MARKETER,
} from './paddyTestHarness.ts';

interface MetaWriteCall {
  url: string;
  method: string;
  bodyText: string;
}

function createMetaLifecycleFetchMock(options: {
  writeCalls: MetaWriteCall[];
  failOnAdSet?: boolean;
  failOnExpiredToken?: boolean;
}) {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input.toString();
    const method = (init?.method || 'GET').toUpperCase();

    if (options.failOnExpiredToken) {
      return new Response(
        JSON.stringify({ error: { message: 'Session has expired', code: 190 } }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (method === 'GET') {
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
    }

    const bodyText =
      init?.body instanceof URLSearchParams
        ? init.body.toString()
        : init?.body instanceof FormData
        ? '[FormData binary adimage]'
        : String(init?.body || '');
    options.writeCalls.push({ url: urlStr, method, bodyText });

    if (urlStr.endsWith('/campaigns')) {
      return new Response(JSON.stringify({ id: 'meta_camp_7001' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (urlStr.endsWith('/adimages')) {
      return new Response(
        JSON.stringify({ images: { 'creative.png': { hash: 'meta_img_hash_abc123' } } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (urlStr.endsWith('/adsets')) {
      if (options.failOnAdSet) {
        return new Response(
          JSON.stringify({
            error: { message: 'Invalid targeting parameter', code: 100 },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ id: 'meta_adset_8001' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (urlStr.endsWith('/adcreatives')) {
      return new Response(JSON.stringify({ id: 'meta_cr_9001' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (urlStr.endsWith('/ads')) {
      return new Response(JSON.stringify({ id: 'meta_ad_9901' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (urlStr.includes('/meta_camp_7001') || urlStr.includes('/meta_adset_8001') || urlStr.includes('/meta_ad_9901')) {
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ error: { message: 'Unexpected URL' } }), { status: 404 });
  }) as typeof fetch;
}

async function prepareApprovedCampaign(baseUrl: string) {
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
        productOrService: 'LASIK Consultation',
        offerSummary: 'Pre-LASIK screening package',
        targetAudienceSummary: 'Adults 24-48 in Lagos',
        targetLocation: 'Lagos, Nigeria',
        budgetAmount: 25000,
        targetFormats: ['1:1'],
      },
    }),
  });
  assert.equal(planRes.status, 201);
  const bp = await planRes.json();
  const creativeId = bp.creatives[0].id;

  const genRes = await fetch(`${baseUrl}/api/paddy/creatives/${creativeId}/generate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer test-user-${USER_MARKETER}`,
      'X-Organization-Id': ORG_VISION,
    },
    body: JSON.stringify({}),
  });
  assert.equal(genRes.status, 200);

  const revRes = await fetch(`${baseUrl}/api/paddy/creatives/${creativeId}/review`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer test-user-${USER_APPROVER}`,
      'X-Organization-Id': ORG_VISION,
    },
    body: JSON.stringify({ decision: 'approve', selectedForCampaign: true }),
  });
  assert.equal(revRes.status, 200);

  const appRes = await fetch(`${baseUrl}/api/paddy/campaigns/${bp.id}/approve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer test-user-${USER_APPROVER}`,
      'X-Organization-Id': ORG_VISION,
    },
    body: JSON.stringify({ comment: 'Ready pending final launch sign-off' }),
  });
  assert.equal(appRes.status, 200);
  return (await appRes.json()) as any;
}

test('Meta execution enforces separate Launch Authorization, publishes PAUSED safely, activates only on explicit flag, and blocks duplicates & missing permissions', async () => {
  const writeCalls: MetaWriteCall[] = [];
  const harness = makePaddyTestHarness({
    textClient: createStubOpenAiTextClient(),
    imageGenerator: createStubOpenAiImageGenerator(),
    fetchImpl: createMetaLifecycleFetchMock({ writeCalls }),
  });
  const baseUrl = await harness.start();

  try {
    // 1. Capabilities endpoint returns live Pixels and Pages
    const capsRes = await fetch(`${baseUrl}/api/integrations/meta/capabilities`, {
      headers: {
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
    });
    assert.equal(capsRes.status, 200);
    const caps = await capsRes.json();
    assert.equal(caps.connected, true);
    assert.equal(caps.pixels[0].id, '9988776655');
    assert.equal(caps.pages[0].id, '5544332211');

    // 2. Plan, generate, approve campaign -> verify NO Meta write calls happened during approval
    const approvedBp = await prepareApprovedCampaign(baseUrl);
    assert.equal(approvedBp.status, 'approved');
    assert.equal(writeCalls.length, 0);

    // 3. Direct publish BEFORE separate Launch Authorization MUST fail -> 409
    const earlyPublish = await fetch(`${baseUrl}/api/paddy/campaigns/${approvedBp.id}/publish-meta`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ activateImmediately: false }),
    });
    assert.equal(earlyPublish.status, 409);
    assert.equal(writeCalls.length, 0);

    // 4. Launch authorization without explicit checkbox (confirmedLaunchIntent=false) -> 400
    const badAuth = await fetch(`${baseUrl}/api/paddy/campaigns/${approvedBp.id}/authorize-launch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ confirmedLaunchIntent: false }),
    });
    assert.equal(badAuth.status, 400);

    // 5. Explicit human Launch Authorization succeeds
    const okAuth = await fetch(`${baseUrl}/api/paddy/campaigns/${approvedBp.id}/authorize-launch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ confirmedLaunchIntent: true }),
    });
    assert.equal(okAuth.status, 200);
    const authBp = await okAuth.json();
    assert.equal(authBp.status, 'ready_for_launch');

    // 6. Marketer lacking approvals.review CANNOT execute Meta publish -> 403
    const marketerPublish = await fetch(`${baseUrl}/api/paddy/campaigns/${approvedBp.id}/publish-meta`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_MARKETER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ activateImmediately: false }),
    });
    assert.equal(marketerPublish.status, 403);

    // 7. Approver with ads.write + approvals.review executes Meta launch with activateImmediately=true
    const pubRes = await fetch(`${baseUrl}/api/paddy/campaigns/${approvedBp.id}/publish-meta`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ activateImmediately: true }),
    });
    assert.equal(pubRes.status, 200);
    const liveBp = await pubRes.json();
    assert.equal(liveBp.status, 'live');
    assert.equal(liveBp.metaIds.campaignId, 'meta_camp_7001');
    assert.deepEqual(liveBp.metaIds.adSetIds, ['meta_adset_8001']);
    assert.deepEqual(liveBp.metaIds.adIds, ['meta_ad_9901']);

    // Verify exact order: create all objects PAUSED, activate ad sets and ads, then activate campaign.
    assert.equal(writeCalls.length, 8);
    assert.ok(writeCalls[0].url.endsWith('/campaigns'));
    assert.ok(writeCalls[0].bodyText.includes('status=PAUSED'));
    assert.ok(writeCalls[1].url.endsWith('/adimages'));
    assert.ok(writeCalls[2].url.endsWith('/adsets'));
    assert.ok(writeCalls[2].bodyText.includes('status=PAUSED'));
    assert.ok(writeCalls[3].url.endsWith('/adcreatives'));
    assert.ok(writeCalls[4].url.endsWith('/ads'));
    assert.ok(writeCalls[4].bodyText.includes('status=PAUSED'));
    assert.ok(writeCalls[5].url.endsWith('/meta_adset_8001'));
    assert.ok(writeCalls[5].bodyText.includes('status=ACTIVE'));
    assert.ok(writeCalls[6].url.endsWith('/meta_ad_9901'));
    assert.ok(writeCalls[6].bodyText.includes('status=ACTIVE'));
    assert.ok(writeCalls[7].url.endsWith('/meta_camp_7001'));
    assert.ok(writeCalls[7].bodyText.includes('status=ACTIVE'));

    // Verify ad_campaigns table & approval events recorded
    assert.equal(harness.serviceDb.__state.tables.ad_campaigns.length, 1);
    assert.equal(harness.serviceDb.__state.tables.ad_campaigns[0].status, 'active');

    // 8. Duplicate execution of live campaign MUST be blocked -> 409
    const dupPub = await fetch(`${baseUrl}/api/paddy/campaigns/${approvedBp.id}/publish-meta`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ activateImmediately: false }),
    });
    assert.equal(dupPub.status, 409);
  } finally {
    await harness.stop();
  }
});

test('Partial Meta execution failure keeps partially created Meta campaign PAUSED and records failed state cleanly', async () => {
  const writeCalls: MetaWriteCall[] = [];
  const harness = makePaddyTestHarness({
    textClient: createStubOpenAiTextClient(),
    imageGenerator: createStubOpenAiImageGenerator(),
    fetchImpl: createMetaLifecycleFetchMock({ writeCalls, failOnAdSet: true }),
  });
  const baseUrl = await harness.start();

  try {
    const approvedBp = await prepareApprovedCampaign(baseUrl);
    await fetch(`${baseUrl}/api/paddy/campaigns/${approvedBp.id}/authorize-launch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ confirmedLaunchIntent: true }),
    });

    const failPub = await fetch(`${baseUrl}/api/paddy/campaigns/${approvedBp.id}/publish-meta`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer test-user-${USER_APPROVER}`,
        'X-Organization-Id': ORG_VISION,
      },
      body: JSON.stringify({ activateImmediately: true }),
    });
    assert.equal(failPub.status, 502);

    // Check that safety_pause_rollback fired against /meta_camp_7001 with status=PAUSED
    const lastCall = writeCalls[writeCalls.length - 1];
    assert.ok(lastCall.url.endsWith('/meta_camp_7001'));
    assert.ok(lastCall.bodyText.includes('status=PAUSED'));

    const bpAfter = await (
      await fetch(`${baseUrl}/api/paddy/campaigns/${approvedBp.id}`, {
        headers: {
          Authorization: `Bearer test-user-${USER_MARKETER}`,
          'X-Organization-Id': ORG_VISION,
        },
      })
    ).json();
    assert.equal(bpAfter.status, 'failed');
    assert.equal(bpAfter.metaIds.campaignId, 'meta_camp_7001');
    assert.ok(bpAfter.launchResult.steps.some((s: any) => s.step === 'safety_pause_rollback'));
  } finally {
    await harness.stop();
  }
});
