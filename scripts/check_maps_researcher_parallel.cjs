const test = require('node:test');
const assert = require('node:assert/strict');
const { checkWebsiteStatus, finalizePlaceItem } = require('../electron/agent/maps-researcher.cjs');

test('checkWebsiteStatus identifies social-only websites and missing URLs instantly without network request', async () => {
  const noneRes = await checkWebsiteStatus(null);
  assert.equal(noneRes.status, 'none');

  const fbRes = await checkWebsiteStatus('https://www.facebook.com/cafe-delight');
  assert.equal(fbRes.status, 'facebook_only');

  const instaRes = await checkWebsiteStatus('https://instagram.com/pizzabox');
  assert.equal(instaRes.status, 'instagram_only');

  const ytRes = await checkWebsiteStatus('https://youtu.be/channel');
  assert.equal(ytRes.status, 'youtube_only');
});

test('checkWebsiteStatus handles malformed URLs gracefully', async () => {
  const badRes = await checkWebsiteStatus('not-a-valid-url:::');
  assert.equal(badRes.status, 'invalid_url');
});

test('finalizePlaceItem computes lead score and tiers accurately from site check', () => {
  const details = {
    name: 'Bella Italia',
    category: 'Italian Restaurant',
    rating: '4.8',
    reviewCount: 150,
    phone: '+1 555-0199',
    website: 'https://bellaitalia.example.com',
    rawHours: 'Mon-Sun: 9:00 AM - 10:00 PM'
  };

  const processedLive = finalizePlaceItem(details, {}, 'https://maps.google.com/test', 'Italian restaurant', 1, 1, {
    alive: true,
    status: 'active',
    detail: 'Website is live'
  });
  assert.equal(processedLive.name, 'Bella Italia');
  assert.equal(processedLive.websiteStatus, 'active');
  assert.ok(processedLive.leadScore > 0);

  const processedBroken = finalizePlaceItem(details, {}, 'https://maps.google.com/test', 'Italian restaurant', 1, 1, {
    alive: false,
    status: 'broken',
    detail: 'HTTP 404'
  });
  assert.equal(processedBroken.websiteStatus, 'broken');
  // Broken website gives extra opportunity score for web agencies (score += 25)
  assert.ok(processedBroken.leadScore > processedLive.leadScore, 'Broken site must yield higher outreach opportunity score than active site');
});

test('parallel website reachability handles concurrent checks without collision', async () => {
  const venues = [
    { details: { name: 'A', website: null } },
    { details: { name: 'B', website: 'https://facebook.com/b' } },
    { details: { name: 'C', website: 'https://instagram.com/c' } },
    { details: { name: 'D', website: 'https://youtu.be/d' } }
  ];

  const tStart = Date.now();
  const checks = await Promise.all(venues.map(v => checkWebsiteStatus(v.details.website)));
  const elapsed = Date.now() - tStart;

  assert.equal(checks.length, 4);
  assert.equal(checks[0].status, 'none');
  assert.equal(checks[1].status, 'facebook_only');
  assert.equal(checks[2].status, 'instagram_only');
  assert.equal(checks[3].status, 'youtube_only');
  assert.ok(elapsed < 1000, 'Instant URL classification must finish in under 1 second');
});
