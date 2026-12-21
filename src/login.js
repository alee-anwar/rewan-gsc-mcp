#!/usr/bin/env node
// One-time sign-in: `npm run login`.
// 1. Starts a tiny web page on 127.0.0.1 (this computer only) to receive Google's reply.
// 2. Opens Google's sign-in page in your browser, asking only for read-only Search Console access.
// 3. Swaps the reply for a refresh token and saves it to GSC_OAUTH_TOKEN, outside this project.
// PKCE and a random state value make sure only this run can use the reply.
import crypto from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { SCOPE, checkCredentialsPath } from './auth.js';
import { toUserMessage } from './errors.js';
import { checkGrantedScope, checkTokenPath, createOAuthClient, loadOAuthClient, parseCallback, saveRefreshToken } from './oauth.js';

const WAIT_MS = 5 * 60_000;

// Opens the default browser without a shell, so the & signs in the URL are safe.
function openBrowser(url) {
  const [cmd, args] =
    process.platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {}); // no browser found: the printed link still works
    child.unref();
  } catch {
    // Same: the user can open the printed link by hand.
  }
}

function page(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

// Resolves with the code from Google's redirect, or rejects on a bad reply or after 5 minutes.
function waitForCode(server, state) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), WAIT_MS);
    server.on('request', (req, res) => {
      const { pathname } = new URL(req.url, 'http://127.0.0.1');
      if (pathname !== '/') return page(res, 404, 'Not found.'); // for example the browser asking for a favicon
      clearTimeout(timer);
      try {
        const code = parseCallback(req.url, state);
        page(res, 200, 'Signed in. You can close this tab and go back to the terminal.');
        resolve(code);
      } catch (err) {
        page(res, 400, 'Sign-in failed. Check the terminal for details.');
        reject(err);
      }
    });
  });
}

async function main() {
  const client = loadOAuthClient(checkCredentialsPath(process.env.GSC_OAUTH_CLIENT, undefined, 'GSC_OAUTH_CLIENT'));
  const tokenFile = checkTokenPath(process.env.GSC_OAUTH_TOKEN);

  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)); // port 0: any free port
  const redirectUri = `http://127.0.0.1:${server.address().port}`;

  try {
    const oauth = createOAuthClient(client, redirectUri);
    const { codeVerifier, codeChallenge } = await oauth.generateCodeVerifierAsync();
    const state = crypto.randomBytes(24).toString('hex');
    const url = oauth.generateAuthUrl({
      access_type: 'offline', // asks for a refresh token
      prompt: 'consent', // makes Google send one even if you signed in before
      scope: [SCOPE],
      state,
      code_challenge_method: 'S256',
      code_challenge: codeChallenge,
    });

    console.error('Opening Google sign-in in your browser. If it does not open, paste this link into it:\n');
    console.error(`${url}\n`);
    openBrowser(url);

    const code = await waitForCode(server, state);
    const { tokens } = await oauth.getToken({ code, codeVerifier, redirect_uri: redirectUri });
    if (!tokens.refresh_token) {
      throw new Error('no_refresh_token');
    }
    checkGrantedScope(tokens.scope);
    saveRefreshToken(tokenFile, tokens.refresh_token);
    console.error('Signed in. Token saved to the GSC_OAUTH_TOKEN file. Keep that file private.');
  } finally {
    server.close();
    server.closeAllConnections(); // the browser keeps its connection open, which would delay the exit
  }
}

main().catch((err) => {
  let message = toUserMessage(err);
  if (err?.message === 'timeout') message = 'No sign-in within 5 minutes. Fix: run npm run login again.';
  if (err?.message === 'no_refresh_token') {
    message =
      'Google did not send a refresh token. Fix: remove the app at myaccount.google.com/permissions, then run npm run login again.';
  }
  console.error(`gsc-readonly login: ${message}`);
  process.exit(1);
});
