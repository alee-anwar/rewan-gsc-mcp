import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { google } from 'googleapis';
import { UserError } from './errors.js';

// Read only. This scope cannot submit sitemaps, add users or change anything.
export const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function isInside(child, parent) {
  // Windows paths are case insensitive, so C:\Keys and c:\keys are the same folder.
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const rel = path.relative(norm(parent), norm(child));
  return rel === '' || (rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel));
}

// Runs before the server starts. Messages never include the path itself.
export function checkCredentialsPath(keyPath, projectRoot = PROJECT_ROOT) {
  if (!keyPath) {
    throw new UserError('GOOGLE_APPLICATION_CREDENTIALS is not set. Fix: point it at the service account key file.');
  }
  let realKey;
  try {
    // realpath follows links, so a link inside the project cannot hide a key that lives there.
    realKey = fs.realpathSync(path.resolve(keyPath));
  } catch {
    throw new UserError('The credentials file was not found. Fix: check GOOGLE_APPLICATION_CREDENTIALS.');
  }
  if (isInside(realKey, fs.realpathSync(projectRoot))) {
    throw new UserError(
      'Refusing to start: the key file is inside the project folder, where it could be committed. Fix: move it to a folder outside any git repo.',
    );
  }
  return realKey;
}

// JWT with a key file talks only to Google's token endpoint. Unlike the automatic
// credential lookup, it never probes the cloud metadata server.
export function createSearchConsole(keyFile) {
  const auth = new google.auth.JWT({ keyFile, scopes: [SCOPE] });
  return google.searchconsole({ version: 'v1', auth });
}
