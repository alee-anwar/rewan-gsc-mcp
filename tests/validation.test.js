import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toUserMessage } from '../src/errors.js';
import { inspectUrl } from '../src/tools/inspectUrl.js';
import { listSitemaps } from '../src/tools/listSitemaps.js';
import { searchAnalytics } from '../src/tools/searchAnalytics.js';
import { mockClient } from './helpers.js';

const ctx = () => ({ client: mockClient(), defaultSite: 'sc-domain:example.com' });
const base = { start_date: '2026-11-01', end_date: '2026-11-30' };

// Runs the tool and returns the safe message it would show, or null if it succeeded.
async function messageFor(tool, args, context = ctx()) {
  try {
    await tool.run(args, context);
    return null;
  } catch (err) {
    return toUserMessage(err);
  }
}

test('accepts a valid search_analytics request', async () => {
  assert.equal(await messageFor(searchAnalytics, { ...base, dimensions: ['query'] }), null);
});

test('rejects a wrong date format', async () => {
  const msg = await messageFor(searchAnalytics, { ...base, start_date: '01/11/2026' });
  assert.match(msg, /start_date: use the format YYYY-MM-DD/);
});

test('rejects a date that does not exist', async () => {
  const msg = await messageFor(searchAnalytics, { ...base, start_date: '2026-02-30' });
  assert.match(msg, /not a real calendar date/);
});

test('rejects start after end', async () => {
  const msg = await messageFor(searchAnalytics, { start_date: '2026-12-01', end_date: '2026-11-01' });
  assert.match(msg, /end_date must be on or after start_date/);
});

test('rejects a range longer than 16 months, allows exactly 16', async () => {
  const tooLong = await messageFor(searchAnalytics, { start_date: '2025-01-01', end_date: '2026-05-02' });
  assert.match(tooLong, /at most 16 months/);
  assert.equal(await messageFor(searchAnalytics, { start_date: '2025-01-01', end_date: '2026-05-01' }), null);
});

test('enforces row_limit bounds', async () => {
  assert.match(await messageFor(searchAnalytics, { ...base, row_limit: 0 }), /row_limit/);
  assert.match(await messageFor(searchAnalytics, { ...base, row_limit: 501 }), /row_limit/);
  assert.match(await messageFor(searchAnalytics, { ...base, row_limit: 2.5 }), /row_limit/);
  assert.equal(await messageFor(searchAnalytics, { ...base, row_limit: 500 }), null);
});

test('rejects unknown or repeated dimensions and date filters', async () => {
  assert.match(await messageFor(searchAnalytics, { ...base, dimensions: ['browser'] }), /dimensions/);
  assert.match(await messageFor(searchAnalytics, { ...base, dimensions: ['page', 'page'] }), /only once|once/);
  const dateFilter = { ...base, filters: [{ dimension: 'date', operator: 'equals', expression: 'x' }] };
  assert.match(await messageFor(searchAnalytics, dateFilter), /filters/);
});

test('inspect_url only accepts http and https URLs', async () => {
  for (const url of ['ftp://example.com/a', 'javascript:alert(1)', 'example.com/page', 'file:///C:/keys.json']) {
    assert.match(await messageFor(inspectUrl, { url }), /url: must be an http/, url);
  }
  assert.equal(await messageFor(inspectUrl, { url: 'https://example.com/a' }), null);
});

test('site_url override must be a property, and the default must exist', async () => {
  assert.match(await messageFor(listSitemaps, { site_url: 'not a site' }), /site_url/);
  const noDefault = { client: mockClient(), defaultSite: undefined };
  assert.match(await messageFor(listSitemaps, {}, noDefault), /pass site_url or set GSC_SITE_URL/);
});

test('a bad GSC_SITE_URL is rejected without echoing its value', async () => {
  const msg = await messageFor(listSitemaps, {}, { client: mockClient(), defaultSite: 'secret-value-123' });
  assert.match(msg, /property is not valid/);
  assert.doesNotMatch(msg, /secret-value-123/);
});

test('invalid input never reaches Google', async () => {
  const context = ctx();
  await messageFor(searchAnalytics, { ...base, row_limit: 9999 }, context);
  assert.equal(context.client.calls.length, 0);
});
