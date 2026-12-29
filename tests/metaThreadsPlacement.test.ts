import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMetaTargetingJson } from '../server/metaExecution.ts';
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
