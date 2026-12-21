import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkCredentialsPath, hasAncestor } from '../src/auth.js';
import { toUserMessage, withDeadline } from '../src/errors.js';
import { inspectUrl } from '../src/tools/inspectUrl.js';
import { listSitemaps } from '../src/tools/listSitemaps.js';
import { listSites } from '../src/tools/listSites.js';
import { searchAnalytics } from '../src/tools/searchAnalytics.js';
import { googleError, mockClient } from './helpers.js';

function isLink(p) {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

async function messageFromGoogle(status) {
  try {
    await listSites.run({}, { client: mockClient({ error: googleError(status) }) });
    return null;
  } catch (err) {
    return toUserMessage(err);
  }
}

test('403 explains which account needs access', async () => {
  const msg = await messageFromGoogle(403);
  assert.match(msg, /^Error 403: Permission denied/);
  assert.match(msg, /Fix: add the service account as a user/);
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

// Shaped like the GaxiosError google-auth-library throws when the token request fails.
function tokenError(error) {
  return Object.assign(new Error(`${error}: Invalid JWT Signature.`), {
    status: 400,
    response: { status: 400, data: { error, error_description: 'robot-account@example-project.iam.gserviceaccount.com' } },
  });
}

test('a refused key (OAuth error from the token endpoint) gets the key hint, not the inputs hint', () => {
  for (const error of ['invalid_grant', 'invalid_client', 'unauthorized_client']) {
    const msg = toUserMessage(tokenError(error));
    assert.match(msg, /^Google refused the service account key\. Fix: .*new JSON key.*clock/, error);
    assert.doesNotMatch(msg, /npm run login|iam\.gserviceaccount\.com|Invalid JWT/);
  }
});

test('with your own sign-in, messages give only the sign-in fix', () => {
  const refused = toUserMessage(tokenError('invalid_grant'), 'oauth');
  assert.match(refused, /^Google refused the sign-in\. Fix: run npm run login again .*7 days.*clock/);
  assert.doesNotMatch(refused, /service account|JSON key|iam\.gserviceaccount\.com/);

  const client = toUserMessage(tokenError('invalid_client'), 'oauth');
  assert.match(client, /^Google does not recognise the OAuth client\. Fix: .*download the Desktop app client JSON again/);

  assert.match(toUserMessage({ status: 403 }, 'oauth'), /^Error 403: .*sign in with a Google account that is a user of the property/);
  assert.doesNotMatch(toUserMessage({ status: 403 }, 'oauth'), /service account/);
  assert.match(toUserMessage({ status: 401 }, 'oauth'), /^Error 401: .*npm run login/);
  assert.match(toUserMessage({ status: 404 }, 'oauth'), /^Error 404: Not found/, 'mode-free hints still apply');
});

test('an API 400 (error is an object) still gets the inputs hint', () => {
  const err = { status: 400, response: { status: 400, data: { error: { code: 400, message: 'bad' } } } };
  assert.match(toUserMessage(err), /^Error 400: Google rejected the request/);
});

test('a reply that is not a JSON object is an error in every tool, not an empty result', async () => {
  const ctx = (name, body) => ({ client: mockClient({ data: { [name]: body } }), defaultSite: 'sc-domain:example.com' });
  const runs = [
    ['sites.list', () => listSites, {}],
    ['sitemaps.list', () => listSitemaps, {}],
    ['searchanalytics.query', () => searchAnalytics, { start_date: '2026-11-01', end_date: '2026-11-30' }],
    ['urlInspection.index.inspect', () => inspectUrl, { url: 'https://example.com/a' }],
  ];
  // gaxios returns the raw text when JSON parsing fails, so a cut-off body arrives as a string.
  for (const body of ['{"rows": [ {"keys": ["x"', '', '<html>502 Bad Gateway</html>', ['x'], 42]) {
    for (const [name, tool, args] of runs) {
      await assert.rejects(tool().run(args, ctx(name, body)), (err) => {
        assert.equal(toUserMessage(err), 'Google sent a reply that could not be read. Fix: try again in a few minutes.');
        return true;
      }, `${name} with ${JSON.stringify(body)}`);
    }
  }
});

test('a timed-out request says Google did not answer in time', () => {
  // gaxios sets code TimeoutError when its per-request timeout fires.
  const err = Object.assign(new Error('The operation was aborted due to timeout'), { code: 'TimeoutError' });
  assert.match(toUserMessage(err), /^Google did not answer in time\. Fix: /);
});

test('withDeadline ends a call that never finishes', async () => {
  const started = Date.now();
  await assert.rejects(withDeadline(new Promise(() => {}), 50), (err) => {
    assert.match(toUserMessage(err), /^Google did not answer in time/);
    return true;
  });
  assert.ok(Date.now() - started < 1000);
});

test('withDeadline passes results and errors through when the call is fast', async () => {
  assert.equal(await withDeadline(Promise.resolve('ok'), 1000), 'ok');
  await assert.rejects(withDeadline(Promise.reject(googleError(403)), 1000), (err) => err.status === 403);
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

test('startup refuses a key inside the project reached through other path forms', (t) => {
  const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const inside = path.join(projectRoot, 'package.json');
  const forms = {
    'relative with ..': path.relative(process.cwd(), path.join(projectRoot, 'src', '..', 'package.json')),
    'upper case': inside.toUpperCase(),
  };
  if (process.platform === 'win32') {
    forms['\\\\?\\ prefix'] = `\\\\?\\${inside}`;
    const unc = `\\\\localhost\\${inside[0]}$${inside.slice(2)}`;
    // The admin share is off on some machines; the form is only tried where it works.
    if (fs.existsSync(unc)) forms['UNC admin share'] = unc;
    else t.diagnostic('UNC admin share not reachable here, that form was skipped');
  }
  // A junction outside the project that points back into it. Junctions need no admin rights.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-link-'));
  const link = path.join(dir, 'link');
  try {
    fs.symlinkSync(projectRoot, link, 'junction');
    forms.junction = path.join(link, 'package.json');
    for (const [name, p] of Object.entries(forms)) {
      assert.throws(() => checkCredentialsPath(p), /Refusing to start/, name);
    }
  } finally {
    // rmdir on a junction removes the link only. The temp folder is deleted only once the link
    // is confirmed gone, so a recursive delete can never follow it into the project.
    try {
      fs.rmdirSync(link);
    } catch {
      // not created, or already gone
    }
    if (!fs.existsSync(link) && !isLink(link)) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('hasAncestor matches the folder itself by identity, not by name', () => {
  const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  assert.equal(hasAncestor(path.join(projectRoot, 'src', 'auth.js'), projectRoot), true);
  assert.equal(hasAncestor(path.join(os.tmpdir(), 'key.json'), projectRoot), false);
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
