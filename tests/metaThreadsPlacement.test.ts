import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMetaTargetingJson, normalizeMetaDestinationUrl } from '../server/metaExecution.ts';
import type { PaddyAdSetPlan } from '../src/types/dspSmart.ts';

const baseAdSet: PaddyAdSetPlan = {
  key: 'adset_test',
  name: 'Test Ad Set',
  funnelRole: 'Prospecting',
  budgetSharePercent: 100,
  dailyBudgetAmount: 10000,
  optimizationGoal: 'LINK_CLICKS',
  billingEvent: 'IMPRESSIONS',
  bidStrategy: 'LOWEST_COST_WITHOUT_CAP',
  conversionEvent: 'LEAD',
  placementsMode: 'manual',
  targetingAutomationMode: 'advantage_plus_audience',
  publisherPlatforms: ['facebook', 'instagram'],
  facebookPositions: ['feed'],
  instagramPositions: [],
  targeting: {
    geoLocations: [],
    ageMin: 18,
    ageMax: 65,
    genders: ['all'],
    languages: [],
    interests: [],
    behaviors: [],
    demographics: [],
    customAudiencesNote: '',
    lookalikeNote: '',
    exclusions: [],
    broadVsDetailedRationale: '',
    specialAdCategoryComplianceNote: '',
  },
};

test('manual Meta placement includes Threads Feed and retains Instagram Feed', () => {
  const targeting = buildMetaTargetingJson(baseAdSet, ['NONE'], { includeThreadsFeed: true });

  assert.deepEqual(targeting.publisher_platforms, ['facebook', 'instagram', 'threads']);
  assert.deepEqual(targeting.instagram_positions, ['stream']);
  assert.deepEqual(targeting.threads_positions, ['threads_stream']);
  assert.deepEqual(targeting.facebook_positions, ['feed']);
});

test('manual Meta placement can explicitly exclude Threads Feed', () => {
  const adSetWithThreads: PaddyAdSetPlan = {
    ...baseAdSet,
    publisherPlatforms: ['facebook', 'instagram', 'threads'],
  };
  const targeting = buildMetaTargetingJson(adSetWithThreads, ['NONE'], { includeThreadsFeed: false });

  assert.deepEqual(targeting.publisher_platforms, ['facebook', 'instagram']);
  assert.equal('threads_positions' in targeting, false);
  assert.equal('instagram_positions' in targeting, false);
});

test('Advantage+ leaves placement selection to Meta instead of forcing manual placements', () => {
  const adSet: PaddyAdSetPlan = { ...baseAdSet, placementsMode: 'advantage_plus' };
  const targeting = buildMetaTargetingJson(adSet, ['NONE'], { includeThreadsFeed: true });

  assert.equal('publisher_platforms' in targeting, false);
  assert.equal('instagram_positions' in targeting, false);
  assert.equal('threads_positions' in targeting, false);
});

test('Advantage+ audience sends selected age and gender as suggestions', () => {
  const adSet: PaddyAdSetPlan = {
    ...baseAdSet,
    targetingAutomationMode: 'advantage_plus_audience',
    targeting: {
      ...baseAdSet.targeting,
      ageMin: 22,
      ageMax: 55,
      genders: ['female'],
    },
  };
  const targeting = buildMetaTargetingJson(adSet, ['NONE']);
  assert.deepEqual(targeting.targeting_automation, {
    advantage_audience: 1,
    individual_setting: { age: 1, gender: 1 },
  });
  // Keep the desired range and gender values; the individual_setting flags
  // tell Meta these are audience suggestions rather than hard restrictions.
  assert.equal(targeting.age_min, 22);
  assert.equal(targeting.age_max, 55);
  assert.deepEqual(targeting.genders, [2]);
});

test('Original manual audience explicitly disables Advantage+ expansion', () => {
  const adSet: PaddyAdSetPlan = {
    ...baseAdSet,
    targetingAutomationMode: 'original_manual_audience',
    targeting: {
      ...baseAdSet.targeting,
      ageMin: 22,
      ageMax: 55,
      genders: ['male'],
    },
  };
  const targeting = buildMetaTargetingJson(adSet, ['NONE']);
  assert.deepEqual(targeting.targeting_automation, { advantage_audience: 0 });
  assert.equal(targeting.age_min, 22);
  assert.equal(targeting.age_max, 55);
  assert.deepEqual(targeting.genders, [1]);
});

test('Special-ad-category targeting does not enable Advantage+ suggestions', () => {
  const targeting = buildMetaTargetingJson(baseAdSet, ['CREDIT']);
  assert.deepEqual(targeting.targeting_automation, { advantage_audience: 0 });
  assert.equal(targeting.age_min, 18);
  assert.equal(targeting.age_max, 65);
  assert.equal('genders' in targeting, false);
});

test('Meta destination URLs must be valid HTTPS advertiser-owned destinations', () => {
  assert.equal(normalizeMetaDestinationUrl('https://example.com/book'), 'https://example.com/book');
  assert.throws(() => normalizeMetaDestinationUrl(''), /valid HTTPS destination URL/);
  assert.throws(() => normalizeMetaDestinationUrl('http://example.com/book'), /valid HTTPS destination URL/);
  assert.throws(() => normalizeMetaDestinationUrl('javascript:alert(1)'), /valid HTTPS destination URL/);
  assert.throws(() => normalizeMetaDestinationUrl('https://user:password@example.com/book'), /without embedded credentials/);
});
