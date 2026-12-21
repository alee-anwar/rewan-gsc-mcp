// Sign in with your own Google account instead of a service account.
// Used when Search Console will not accept the service account email.
// `npm run login` (login.js) creates the token file once; the server then reads it on every start.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { google } from 'googleapis';
import { PROJECT_ROOT, SCOPE, TRANSPORT, isInProject } from './auth.js';
import { UserError } from './errors.js';

const TOKEN_TYPE = 'gsc_oauth_refresh_token';

// Reads a JSON file and strips a byte order mark. Messages name the setting, never the path.
function readJson(file, setting) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    throw new UserError(`The file in ${setting} could not be read. Fix: point ${setting} at the file itself, not a folder.`);
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new UserError(`The file in ${setting} is not valid JSON.`);
  }
}

// The OAuth client file downloaded from Google Cloud. Only the "Desktop app" type works here,
// because it is the type that allows the 127.0.0.1 sign-in page used by login.js.
export function loadOAuthClient(file) {
  const json = readJson(file, 'GSC_OAUTH_CLIENT');
  const c = json?.installed;
  if (!c || typeof c.client_id !== 'string' || typeof c.client_secret !== 'string') {
    throw new UserError(
      'GSC_OAUTH_CLIENT is not a Desktop app OAuth client. Fix: in Google Cloud > Google Auth Platform > Clients, create a client of type Desktop app and download its JSON.',
    );
  }
  return { clientId: c.client_id, clientSecret: c.client_secret };
}

// Google returns the granted scopes as one space separated string.
// Anything other than exactly the read-only scope is refused.
export function checkGrantedScope(scope) {
  const granted = String(scope ?? '').split(' ').filter(Boolean);
  if (granted.length !== 1 || granted[0] !== SCOPE) {
    throw new UserError('Google granted different permissions than the read-only Search Console scope. Fix: run npm run login again.');
  }
}

export function loadRefreshToken(file) {
  const json = readJson(file, 'GSC_OAUTH_TOKEN');
  if (json?.type !== TOKEN_TYPE || typeof json.refresh_token !== 'string' || !json.refresh_token) {
    throw new UserError('GSC_OAUTH_TOKEN is not a sign-in token from this tool. Fix: run npm run login.');
  }
  checkGrantedScope(json.scope);
  return json.refresh_token;
}

// The token file may not exist yet (before the first login), so the folder is checked instead.
// Returns the real path the token will be written to.
export function checkTokenPath(tokenPath, projectRoot = PROJECT_ROOT) {
  if (!tokenPath) {
    throw new UserError('GSC_OAUTH_TOKEN is not set. Fix: set it to a file path outside this project, for example in your keys folder.');
  }
  const full = path.resolve(tokenPath);
  let folder;
  try {
    folder = fs.realpathSync.native(path.dirname(full));
  } catch {
    throw new UserError('The folder in GSC_OAUTH_TOKEN does not exist. Fix: create the folder first.');
  }
  const target = path.join(folder, path.basename(full));
  if (isInProject(target, projectRoot)) {
    throw new UserError(
      'Refusing to start: GSC_OAUTH_TOKEN points inside the project folder, where it could be committed. Fix: use a folder outside any git repo.',
    );
  }
  return target;
}

export function saveRefreshToken(file, refreshToken) {
  // A link at this path could point into a git repo, and writing would follow it. So only a plain
  // file is replaced, and it is removed first: the new file is then always created fresh.
  let existing;
  try {
    existing = fs.lstatSync(file);
  } catch {
    // Nothing there yet, which is the usual case.
  }
  if (existing && !existing.isFile()) {
    throw new UserError('GSC_OAUTH_TOKEN points at a link or a folder, not a file. Fix: set it to a plain file path in your keys folder.');
  }
  if (existing) fs.rmSync(file);
  const data = { type: TOKEN_TYPE, scope: SCOPE, refresh_token: refreshToken, created: new Date().toISOString() };
  // 0o600: only your user can read it (on Windows the folder permissions do this job).
  // 'wx' refuses to write if something appeared at the path in the meantime.
  fs.writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600, flag: 'wx' });
}

// True when the reply carries the random state we sent, which proves it belongs to this login.
export function stateMatches(url, expectedState) {
  const state = Buffer.from(new URL(url, 'http://127.0.0.1').searchParams.get('state') ?? '');
  const expected = Buffer.from(expectedState);
  return state.length === expected.length && crypto.timingSafeEqual(state, expected);
}

// Reads the code from Google's redirect, for example /?state=...&code=...
export function parseCallback(url, expectedState) {
  const params = new URL(url, 'http://127.0.0.1').searchParams;
  if (!stateMatches(url, expectedState)) {
    throw new UserError('The sign-in reply did not match this login. Fix: run npm run login again.');
  }
  if (params.get('error') === 'access_denied') {
    throw new UserError('Sign-in was cancelled. Fix: run npm run login again and click Allow.');
  }
  const code = params.get('code');
  if (params.get('error') || !code) {
    throw new UserError('Google did not complete the sign-in. Fix: run npm run login again.');
  }
  return code;
}

// Plain text page for the browser tab that Google sends back to us. Resolves once it is sent,
// so the login can wait for that before closing the connection.
export function page(res, status, text) {
  return new Promise((resolve) => {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(text, resolve);
  });
}

// Waits on the local sign-in page for Google's reply. Resolves with the code and the browser's
// open response (`res`), so the browser is only told "Signed in" once the sign-in has really
// finished. A reply without our state, such as a reload or a request from another program, is
// turned away and the wait goes on. Rejects when the user cancels or after `waitMs`.
export function waitForCode(server, state, waitMs) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = () => {
      done = true;
      clearTimeout(timer);
    };
    const timer = setTimeout(() => {
      done = true;
      reject(new UserError('No sign-in arrived in time. Fix: run npm run login again and finish signing in within a few minutes.'));
    }, waitMs);

    server.on('request', (req, res) => {
      const { pathname } = new URL(req.url, 'http://127.0.0.1');
      if (pathname !== '/') return page(res, 404, 'Not found.'); // for example the browser asking for a favicon
      if (done) return page(res, 400, 'This sign-in has already finished. Check the terminal.');
      if (!stateMatches(req.url, state)) {
        return page(res, 400, 'This page does not belong to the current sign-in. Use the link printed in the terminal.');
      }
      finish();
      try {
        resolve({ code: parseCallback(req.url, state), res });
      } catch (err) {
        page(res, 400, 'Sign-in failed. Check the terminal for details.');
        reject(err);
      }
    });
  });
}

// Swaps the code for tokens and keeps only a refresh token with exactly the read-only scope.
export async function completeSignIn({ oauth, code, codeVerifier, redirectUri, tokenFile }) {
  const { tokens } = await oauth.getToken({ code, codeVerifier, redirect_uri: redirectUri });
  if (!tokens.refresh_token) {
    throw new UserError(
      'Google did not send a refresh token. Fix: remove the app at myaccount.google.com/permissions, then run npm run login again.',
    );
  }
  checkGrantedScope(tokens.scope);
  saveRefreshToken(tokenFile, tokens.refresh_token);
}

// Same request settings as the service account client (timeouts, no endless retries).
export function createOAuthClient({ clientId, clientSecret }, redirectUri) {
  return new google.auth.OAuth2({ clientId, clientSecret, redirectUri, transporterOptions: TRANSPORT });
}

// No network call here: the first tool call swaps the refresh token for a short-lived access token.
export function createOAuthSearchConsole(client, refreshToken) {
  const auth = createOAuthClient(client);
  auth.setCredentials({ refresh_token: refreshToken, scope: SCOPE });
  return google.searchconsole({ version: 'v1', auth });
}
