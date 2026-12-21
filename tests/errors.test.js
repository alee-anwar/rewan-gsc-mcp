import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkCredentialsPath } from '../src/auth.js';
import { toUserMessage } from '../src/errors.js';
import { listSites } from '../src/tools/listSites.js';
import { googleError, mockClient } from './helpers.js';

async function messageFromGoogle(status) {
  try {
    await listSites.run({}, { client: mockClient({ error: googleError(status) }) });
    return null;
  } catch (err) {
    return toUserMessage(err);
  }
}

test('403 explains how to add the service account', async () => {
  const msg = await messageFromGoogle(403);
  assert.match(msg, /^Error 403: Permission denied/);
  assert.match(msg, /Fix: add the service account as a Restricted user/);
});

test('404 explains how to fix site_url', async () => {
  const msg = await messageFromGoogle(404);
  assert.match(msg, /^Error 404: Not found\. Fix: check site_url/);
});

test('status is also read from err.response.status', () => {
  assert.match(toUserMessage({ response: { status: 403 } }), /^Error 403/);
});

test('Google text, emails and stack traces never leak', async () => {
  for (const status of [400, 403, 404, 500]) {
    const msg = await messageFromGoogle(status);
    assert.doesNotMatch(msg, /iam\.gserviceaccount\.com|Raw Google text|at .*\.js:\d+/, `status ${status}`);
    assert.equal(msg.includes('\n'), false, 'one line only');
  }
});

test('unknown and network errors get a generic message', () => {
  assert.match(toUserMessage(new Error('boom')), /^The Search Console request failed/);
  const offline = Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
  assert.match(toUserMessage(offline), /^Could not reach Google/);
});

test('startup refuses a key file inside the project folder', () => {
  const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const inside = path.join(projectRoot, 'package.json'); // any existing file inside the project
  assert.throws(() => checkCredentialsPath(inside), /Refusing to start/);
});

test('startup accepts a key file outside the project, without reading it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-test-'));
  const key = path.join(dir, 'key.json');
  fs.writeFileSync(key, '{}');
  try {
    assert.equal(checkCredentialsPath(key), fs.realpathSync(key));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('startup errors for a missing variable or file do not include the path', () => {
  assert.throws(() => checkCredentialsPath(undefined), /is not set/);
  const missing = path.join(os.tmpdir(), 'no-such-dir-xyz', 'secret-key-name.json');
  assert.throws(
    () => checkCredentialsPath(missing),
    (err) => /was not found/.test(err.message) && !err.message.includes('secret-key-name'),
  );
});
