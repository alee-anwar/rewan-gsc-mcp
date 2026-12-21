import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REQUEST_TIMEOUT_MS } from '../src/auth.js';
import { INSPECT_TIMEOUT_MS, inspectUrl } from '../src/tools/inspectUrl.js';
import { listSitemaps } from '../src/tools/listSitemaps.js';
import { listSites } from '../src/tools/listSites.js';
import { formatRow, searchAnalytics } from '../src/tools/searchAnalytics.js';
import { mockClient } from './helpers.js';

test('formatRow maps keys to dimension names and rounds ctr and position', () => {
  const row = { keys: ['shopify audit', 'https://example.com/a'], clicks: 12, impressions: 340, ctr: 0.0352941, position: 7.4567 };
  assert.deepEqual(formatRow(row, ['query', 'page']), {
    query: 'shopify audit',
    page: 'https://example.com/a',
    clicks: 12,
    impressions: 340,
    ctr: 3.53,
    position: 7.5,
  });
});

test('formatRow fills missing numbers with 0', () => {
  assert.deepEqual(formatRow({}, []), { clicks: 0, impressions: 0, ctr: 0, position: 0 });
});

test('search_analytics sends the right request and formats every row', async () => {
  const client = mockClient({
    data: { 'searchanalytics.query': { rows: [{ keys: ['mobile'], clicks: 1, impressions: 3, ctr: 1 / 3, position: 2.04 }] } },
  });
  const rows = await searchAnalytics.run(
    {
      start_date: '2026-11-01',
      end_date: '2026-11-30',
      dimensions: ['device'],
      filters: [{ dimension: 'page', operator: 'contains', expression: '/blog/' }],
    },
    { client, defaultSite: 'sc-domain:example.com' },
  );
  assert.deepEqual(rows, [{ device: 'mobile', clicks: 1, impressions: 3, ctr: 33.33, position: 2 }]);
  assert.deepEqual(client.calls[0].params, {
    siteUrl: 'sc-domain:example.com',
    requestBody: {
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      dimensions: ['device'],
      rowLimit: 25,
      dimensionFilterGroups: [{ groupType: 'and', filters: [{ dimension: 'page', operator: 'contains', expression: '/blog/' }] }],
    },
  });
});

test('site_url argument overrides the default', async () => {
  const client = mockClient();
  await listSitemaps.run({ site_url: 'https://other.com/' }, { client, defaultSite: 'sc-domain:example.com' });
  assert.equal(client.calls[0].params.siteUrl, 'https://other.com/');
});

test('list_sites returns url and permission only', async () => {
  const client = mockClient({ data: { 'sites.list': { siteEntry: [{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteRestrictedUser' }] } } });
  assert.deepEqual(await listSites.run({}, { client }), [{ site_url: 'sc-domain:example.com', permission: 'siteRestrictedUser' }]);
});

test('list_sitemaps turns string counts into numbers', async () => {
  const client = mockClient({
    data: {
      'sitemaps.list': {
        sitemap: [{ path: 'https://example.com/sitemap.xml', lastSubmitted: '2026-12-01T00:00:00Z', lastDownloaded: '2026-12-02T00:00:00Z', errors: '0', warnings: '2', isPending: false }],
      },
    },
  });
  const [map] = await listSitemaps.run({}, { client, defaultSite: 'sc-domain:example.com' });
  assert.equal(map.errors, 0);
  assert.equal(map.warnings, 2);
  assert.equal(map.last_downloaded, '2026-12-02T00:00:00Z');
});

test('inspect_url keeps the key fields and adds optional verdicts only when present', async () => {
  const inspectionResult = {
    indexStatusResult: {
      verdict: 'PASS',
      coverageState: 'Submitted and indexed',
      lastCrawlTime: '2026-12-10T08:00:00Z',
      googleCanonical: 'https://example.com/a',
      userCanonical: 'https://example.com/a',
      referringUrls: ['https://elsewhere.com'],
    },
    richResultsResult: { verdict: 'PASS', detectedItems: [{ richResultType: 'FAQ' }] },
    // What Google sends now that its mobile usability report is retired.
    mobileUsabilityResult: { verdict: 'VERDICT_UNSPECIFIED' },
  };
  const client = mockClient({ data: { 'urlInspection.index.inspect': { inspectionResult } } });
  const out = await inspectUrl.run({ url: 'https://example.com/a' }, { client, defaultSite: 'sc-domain:example.com' });

  assert.equal(out.coverage_state, 'Submitted and indexed');
  assert.equal(out.google_canonical, 'https://example.com/a');
  assert.deepEqual(out.rich_results, { verdict: 'PASS', detected: ['FAQ'] });
  assert.equal('mobile_usability' in out, false, 'the retired mobile usability field is left out');
  assert.equal('referringUrls' in out, false);
  assert.deepEqual(client.calls[0].params, {
    requestBody: { inspectionUrl: 'https://example.com/a', siteUrl: 'sc-domain:example.com' },
  });
});

test('inspect_url gets a longer timeout than the other calls, still inside the call limit', async () => {
  const client = mockClient();
  await inspectUrl.run({ url: 'https://example.com/a' }, { client, defaultSite: 'sc-domain:example.com' });
  assert.deepEqual(client.calls[0].options, { timeout: INSPECT_TIMEOUT_MS });
  assert.ok(INSPECT_TIMEOUT_MS > REQUEST_TIMEOUT_MS && INSPECT_TIMEOUT_MS < 45_000);
});
