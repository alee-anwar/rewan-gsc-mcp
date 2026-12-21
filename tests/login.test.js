import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { SCOPE } from '../src/auth.js';
import { createClient } from '../src/client.js';
import { completeSignIn, page, saveRefreshToken, waitForCode } from '../src/oauth.js';

// Fake values only. The sign-in page runs on 127.0.0.1 (this computer), and Google is faked,
// so nothing here reaches the network.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-login-test-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const STATE = 'a'.repeat(48);

// Starts the local sign-in page and returns a helper that plays the browser.
async function signInPage(waitMs = 5_000) {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const visit = (p) =>
    new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path: p, agent: false }, (res) => {
          let body = '';
          res.on('data', (d) => (body += d)).on('end', () => resolve({ status: res.statusCode, body }));
        })
        .on('error', reject);
    });
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  return { waiting: waitForCode(server, STATE, waitMs), visit, close };
}

test('the browser only hears the result once the sign-in has finished', async () => {
  const { waiting, visit, close } = await signInPage();
  try {
    const browser = visit(`/?state=${STATE}&code=the-code`);
    const { code, res } = await waiting;
    assert.equal(code, 'the-code');
    // The tab is still waiting here, so a failure later can still be shown in it.
    let answered = false;
    browser.then(() => (answered = true));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(answered, false, 'no early "Signed in"');
    await page(res, 400, 'Sign-in failed. Check the terminal for details.');
    assert.deepEqual(await browser, { status: 400, body: 'Sign-in failed. Check the terminal for details.' });
  } finally {
    close();
  }
});

test('stray requests are turned away and the wait goes on', async () => {
  const { waiting, visit, close } = await signInPage();
  try {
    assert.equal((await visit('/favicon.ico')).status, 404);
    for (const stray of ['/', '/?code=x', `/?state=${'b'.repeat(48)}&code=evil`, '/?state=short&code=x']) {
      const reply = await visit(stray);
      assert.equal(reply.status, 400, stray);
      assert.match(reply.body, /does not belong to the current sign-in/);
    }
    const browser = visit(`/?state=${STATE}&code=real-code`);
    const { code, res } = await waiting;
    assert.equal(code, 'real-code');
    await page(res, 200, 'Signed in.');
    assert.equal((await browser).status, 200);
    assert.match((await visit(`/?state=${STATE}&code=again`)).body, /already finished/);
  } finally {
    close();
  }
});

test('Cancel in Google ends the wait with a clear message', async () => {
  const { waiting, visit, close } = await signInPage();
  try {
    const reply = visit(`/?state=${STATE}&error=access_denied`);
    await assert.rejects(waiting, /Sign-in was cancelled/);
    assert.equal((await reply).status, 400);
  } finally {
    close();
  }
});

test('no reply in time ends the wait', async () => {
  const { waiting, close } = await signInPage(50);
  try {
    await assert.rejects(waiting, /No sign-in arrived in time/);
  } finally {
    close();
  }
});

// A stand-in for Google's token exchange that returns the given tokens.
const fakeOAuth = (tokens) => ({
  calls: [],
  async getToken(options) {
    this.calls.push(options);
    return { tokens };
  },
});

test('completeSignIn saves a read-only refresh token, sending the PKCE verifier', async () => {
  const tokenFile = path.join(dir, 'signin-ok.json');
  const oauth = fakeOAuth({ refresh_token: 'fake-refresh', scope: SCOPE });
  await completeSignIn({ oauth, code: 'c', codeVerifier: 'v', redirectUri: 'http://127.0.0.1:1', tokenFile });
  assert.deepEqual(oauth.calls[0], { code: 'c', codeVerifier: 'v', redirect_uri: 'http://127.0.0.1:1' });
  const saved = JSON.parse(fs.readFileSync(tokenFile, 'utf8'));
  assert.equal(saved.refresh_token, 'fake-refresh');
  assert.equal(saved.scope, SCOPE);
});

test('completeSignIn saves nothing when the scope is wrong or there is no refresh token', async () => {
  const cases = {
    'wider scope': { refresh_token: 'r', scope: `${SCOPE} https://www.googleapis.com/auth/webmasters` },
    'no scope': { refresh_token: 'r', scope: '' },
    'no refresh token': { scope: SCOPE },
  };
  for (const [name, tokens] of Object.entries(cases)) {
    const tokenFile = path.join(dir, `signin-${name.replaceAll(' ', '-')}.json`);
    await assert.rejects(
      completeSignIn({ oauth: fakeOAuth(tokens), code: 'c', codeVerifier: 'v', redirectUri: 'x', tokenFile }),
      /different permissions|did not send a refresh token/,
      name,
    );
    assert.equal(fs.existsSync(tokenFile), false, name);
  }
});

test('saveRefreshToken replaces an old token file but never writes through a folder or link', (t) => {
  const tokenFile = path.join(dir, 'replace.json');
  saveRefreshToken(tokenFile, 'old');
  saveRefreshToken(tokenFile, 'new');
  assert.equal(JSON.parse(fs.readFileSync(tokenFile, 'utf8')).refresh_token, 'new');

  const folder = path.join(dir, 'a-folder.json');
  fs.mkdirSync(folder);
  assert.throws(() => saveRefreshToken(folder, 'x'), /link or a folder/);

  // A link pointing at another file, which writing would otherwise follow.
  const target = path.join(dir, 'elsewhere.json');
  fs.writeFileSync(target, 'untouched');
  const link = path.join(dir, 'link.json');
  try {
    fs.symlinkSync(target, link, 'file');
  } catch {
    t.diagnostic('file links need admin rights on this machine, that part was skipped');
    return;
  }
  assert.throws(() => saveRefreshToken(link, 'x'), /link or a folder/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'untouched');
});

test('createClient picks the sign-in when GSC_OAUTH_TOKEN is set, otherwise the service account', () => {
  const clientFile = path.join(dir, 'client.json');
  fs.writeFileSync(clientFile, JSON.stringify({ installed: { client_id: 'fake-id', client_secret: 'fake-secret' } }));
  const tokenFile = path.join(dir, 'mode-token.json');
  saveRefreshToken(tokenFile, 'fake-refresh');

  const oauth = createClient({ GSC_OAUTH_CLIENT: clientFile, GSC_OAUTH_TOKEN: tokenFile, GOOGLE_APPLICATION_CREDENTIALS: 'ignored' });
  assert.equal(oauth.mode, 'oauth');
  assert.equal(typeof oauth.client.sites.list, 'function');

  assert.throws(() => createClient({ GSC_OAUTH_TOKEN: tokenFile }), /GSC_OAUTH_CLIENT is not set/);
  assert.throws(() => createClient({}), /GOOGLE_APPLICATION_CREDENTIALS is not set/);
});
