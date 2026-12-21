import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SCOPE, checkCredentialsPath } from '../src/auth.js';
import {
  checkGrantedScope,
  checkTokenPath,
  createOAuthSearchConsole,
  loadOAuthClient,
  loadRefreshToken,
  parseCallback,
  saveRefreshToken,
} from '../src/oauth.js';

// Fake values only. Nothing here is a real client or token, and nothing touches the network.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-oauth-test-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SECRET = 'fake-client-secret-value';
const desktopClient = { installed: { client_id: 'fake-id.apps.googleusercontent.com', client_secret: SECRET } };

function file(name, content) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content));
  return p;
}

test('accepts a Desktop app client file, with or without a byte order mark', () => {
  const expected = { clientId: 'fake-id.apps.googleusercontent.com', clientSecret: SECRET };
  assert.deepEqual(loadOAuthClient(file('client.json', desktopClient)), expected);
  assert.deepEqual(loadOAuthClient(file('client-bom.json', '\uFEFF' + JSON.stringify(desktopClient))), expected);
});

test('refuses a Web client, a service account key or broken JSON, without echoing the secret', () => {
  const bad = {
    'web.json': { web: desktopClient.installed },
    'sa.json': { type: 'service_account', client_email: 'x', private_key: 'y' },
    'no-secret.json': { installed: { client_id: 'x' } },
  };
  for (const [name, content] of Object.entries(bad)) {
    assert.throws(
      () => loadOAuthClient(file(name, content)),
      (err) => /Desktop app/.test(err.message) && !err.message.includes(SECRET),
      name,
    );
  }
  assert.throws(() => loadOAuthClient(file('broken.json', '{"installed":')), /not valid JSON/);
});

test('saves a token file and reads it back', () => {
  const p = path.join(dir, 'token.json');
  saveRefreshToken(p, 'fake-refresh-token');
  assert.equal(loadRefreshToken(p), 'fake-refresh-token');
  assert.equal(JSON.parse(fs.readFileSync(p, 'utf8')).scope, SCOPE);
});

test('refuses a token file that is not ours or has a wider scope', () => {
  const base = { type: 'gsc_oauth_refresh_token', scope: SCOPE, refresh_token: 'fake' };
  assert.throws(() => loadRefreshToken(file('t1.json', { ...base, type: 'other' })), /not a sign-in token/);
  assert.throws(() => loadRefreshToken(file('t2.json', { ...base, refresh_token: '' })), /not a sign-in token/);
  const wider = `${SCOPE} https://www.googleapis.com/auth/webmasters`;
  assert.throws(() => loadRefreshToken(file('t3.json', { ...base, scope: wider })), /different permissions/);
});

test('the granted scope must be exactly the read-only scope', () => {
  assert.doesNotThrow(() => checkGrantedScope(SCOPE));
  for (const scope of [undefined, '', 'https://www.googleapis.com/auth/webmasters', `${SCOPE} openid`]) {
    assert.throws(() => checkGrantedScope(scope), /different permissions/, String(scope));
  }
});

test('token path: refused inside the project, accepted outside, missing folder named without the path', () => {
  assert.throws(() => checkTokenPath(path.join(projectRoot, 'token.json')), /inside the project folder/);
  assert.throws(() => checkTokenPath(path.join(projectRoot, 'src', 'new-token.json')), /inside the project folder/);
  const outside = path.join(dir, 'new-token.json'); // does not exist yet, which is fine
  assert.equal(checkTokenPath(outside), path.join(fs.realpathSync.native(dir), 'new-token.json'));
  assert.throws(
    () => checkTokenPath(path.join(dir, 'no-such-folder', 'secret-token-name.json')),
    (err) => /does not exist/.test(err.message) && !err.message.includes('secret-token-name'),
  );
  assert.throws(() => checkTokenPath(undefined), /GSC_OAUTH_TOKEN is not set/);
});

test('startup messages name the OAuth setting that is wrong', () => {
  assert.throws(() => checkCredentialsPath(undefined, undefined, 'GSC_OAUTH_CLIENT'), /GSC_OAUTH_CLIENT is not set/);
  assert.throws(() => checkCredentialsPath(path.join(dir, 'missing.json'), undefined, 'GSC_OAUTH_TOKEN'), /check GSC_OAUTH_TOKEN/);
  assert.throws(
    () => checkCredentialsPath(path.join(projectRoot, 'package.json'), undefined, 'GSC_OAUTH_CLIENT'),
    /Refusing to start: the file in GSC_OAUTH_CLIENT is inside the project folder/,
  );
});

test('parseCallback returns the code only when the state matches', () => {
  assert.equal(parseCallback('/?state=abc123&code=the-code', 'abc123'), 'the-code');
  assert.throws(() => parseCallback('/?state=wrong1&code=x', 'abc123'), /did not match/);
  assert.throws(() => parseCallback('/?code=x', 'abc123'), /did not match/);
  assert.throws(() => parseCallback('/?state=abc123&error=access_denied', 'abc123'), /cancelled/);
  assert.throws(() => parseCallback('/?state=abc123', 'abc123'), /did not complete/);
});

test('builds a Search Console client from a refresh token without any network call', () => {
  const client = createOAuthSearchConsole({ clientId: 'fake-id', clientSecret: SECRET }, 'fake-refresh-token');
  assert.equal(typeof client.sites.list, 'function');
  assert.equal(typeof client.urlInspection.index.inspect, 'function');
});
