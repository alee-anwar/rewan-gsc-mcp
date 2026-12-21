import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { google } from 'googleapis';
import { UserError } from './errors.js';

// Read only. This scope cannot submit sitemaps, add users or change anything.
export const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';

// gaxios has no timeout by default, so a stalled connection would never end.
export const REQUEST_TIMEOUT_MS = 20_000;

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function isInside(child, parent) {
  // Windows paths are case insensitive, so C:\Keys and c:\keys are the same folder.
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const rel = path.relative(norm(parent), norm(child));
  return rel === '' || (rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel));
}

// Compares folders by identity (device and inode), not by name, so the project folder is found
// even through a path form realpath leaves alone, such as a \\localhost\D$\ admin share.
export function hasAncestor(file, folder) {
  const target = fs.statSync(folder, { bigint: true });
  if (target.ino === 0n) return false; // some file systems report no inode; the path check still applies
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    try {
      const s = fs.statSync(dir, { bigint: true });
      if (s.dev === target.dev && s.ino === target.ino) return true;
    } catch {
      // A parent we cannot read is not the project folder, which we can read.
    }
    if (path.dirname(dir) === dir) return false;
  }
}

// True when the file (real path) sits anywhere under the project folder.
export function isInProject(realFile, projectRoot = PROJECT_ROOT) {
  const realRoot = fs.realpathSync.native(projectRoot);
  return isInside(realFile, realRoot) || hasAncestor(realFile, realRoot);
}

const IN_PROJECT =
  'Refusing to start: the key file is inside the project folder, where it could be committed. Fix: move it to a folder outside any git repo.';

const FILE_FOR = {
  GOOGLE_APPLICATION_CREDENTIALS: 'the service account key file',
  GSC_OAUTH_CLIENT: 'the Desktop app OAuth client JSON downloaded from Google Cloud',
  GSC_OAUTH_TOKEN: 'the token file saved by npm run login',
};

// Runs before the server starts. Messages never include the path itself.
// `setting` is the environment variable name, so the message names whichever one is wrong.
export function checkCredentialsPath(keyPath, projectRoot = PROJECT_ROOT, setting = 'GOOGLE_APPLICATION_CREDENTIALS') {
  if (!keyPath) {
    throw new UserError(`${setting} is not set. Fix: point it at ${FILE_FOR[setting] ?? 'the right file'}.`);
  }
  let realKey;
  try {
    // The native realpath follows links and junctions, and on Windows also resolves subst drives
    // and \\?\ prefixes, so none of them can hide a key that lives in the project.
    realKey = fs.realpathSync.native(path.resolve(keyPath));
  } catch {
    const extra = setting === 'GSC_OAUTH_TOKEN' ? ', or run npm run login first' : '';
    throw new UserError(`The credentials file was not found. Fix: check ${setting}${extra}.`);
  }
  if (isInProject(realKey, projectRoot)) throw new UserError(IN_PROJECT);
  return realKey;
}

// Runs before the server starts, so a broken key fails here with a clear message instead of
// on every call later. Messages never include the path, the email or any part of the key.
export function loadServiceAccount(keyFile) {
  let text;
  try {
    text = fs.readFileSync(keyFile, 'utf8');
  } catch {
    throw new UserError(
      'The credentials file could not be read. Fix: point GOOGLE_APPLICATION_CREDENTIALS at the JSON key file itself, not a folder, and check you can open it.',
    );
  }
  let json;
  try {
    // Notepad and some editors save a byte order mark, which JSON.parse rejects.
    json = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new UserError('The credentials file is not valid JSON. Fix: download a new JSON key for the service account.');
  }
  const looksRight =
    json?.type === 'service_account' &&
    typeof json.client_email === 'string' &&
    json.client_email.length > 0 &&
    typeof json.private_key === 'string';
  if (!looksRight) {
    throw new UserError(
      'The credentials file is not a service account key. Fix: in Google Cloud, open the service account > Keys > Add key > JSON, and use that file.',
    );
  }
  try {
    crypto.createPrivateKey(json.private_key);
  } catch {
    throw new UserError('The private key in the credentials file is damaged. Fix: download a new JSON key for the service account.');
  }
  return { email: json.client_email, key: json.private_key };
}

// JWT with the key talks only to Google's token endpoint. Unlike the automatic
// credential lookup, it never probes the cloud metadata server.
// These settings apply to every request this client makes, the token request included.
// A request that got no answer at all is not retried: the token and data requests then take at
// most 20 seconds each, which fits inside the 45-second limit on a tool call (index.js). Otherwise
// an abandoned token request would keep retrying in the background and fail the next call too.
// Replies such as 429 and 5xx are still retried, waiting at most 5 seconds between tries.
export const TRANSPORT = {
  timeout: REQUEST_TIMEOUT_MS,
  retryConfig: { noResponseRetries: 0, maxRetryDelay: 5_000 },
};

export function createSearchConsole({ email, key }) {
  const auth = new google.auth.JWT({ email, key, scopes: [SCOPE], transporterOptions: TRANSPORT });
  return google.searchconsole({ version: 'v1', auth });
}
