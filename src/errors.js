import { ZodError } from 'zod';

// Errors we raise ourselves. Their messages are written for the user and are safe to show.
export class UserError extends Error {}

// One line per status, each ending in a fix the user can act on.
const HINTS = {
  401: 'Google could not authenticate. Fix: with a service account, check the key has not been deleted; with your own sign-in, run npm run login again.',
  403: 'Permission denied for this property. Fix: make sure the service account, or the Google account you signed in with, is a user in Search Console > Settings > Users and permissions, and check site_url matches the property.',
  404: 'Not found. Fix: check site_url matches the property exactly, for example sc-domain:example.com or https://example.com/.',
  429: 'Google quota reached. Fix: wait a minute and try again (URL Inspection allows about 2,000 checks a day per property).',
};

// Usually a deleted or disabled key, or a sign-in that expired or was removed.
// A wrong computer clock makes the signed token look invalid too.
const KEY_REFUSED =
  'Google refused the service account key or sign-in. Fix: with a service account, create a new JSON key for it; with your own sign-in, run npm run login again (sign-ins expire after 7 days while the app is in Testing). Also check the computer clock is set correctly.';

const NETWORK_CODES = new Set(['ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN']);

const TOO_SLOW = 'Google did not answer in time. Fix: try again in a minute, and check the internet connection if it keeps happening.';

// Google always answers with a JSON object. When the body cannot be parsed, gaxios hands back
// the raw text instead of throwing, which would otherwise look like an empty result.
export function readData(response) {
  const data = response?.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new UserError('Google sent a reply that could not be read. Fix: try again in a few minutes.');
  }
  return data;
}

// Caps the whole tool call, including the token request and gaxios retries, so a stalled
// connection cannot leave the call waiting forever.
export async function withDeadline(promise, ms) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new UserError(TOO_SLOW)), ms);
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

// Turns any error into one safe line. Google's own messages are never passed through,
// because they can contain the service account email or other account details.
export function toUserMessage(err) {
  if (err instanceof ZodError) {
    const issues = err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`);
    return `Invalid input. ${issues.join('; ')}`;
  }
  if (err instanceof UserError) return err.message;

  // Google's token endpoint answers with an OAuth error, where `error` is a string such as
  // invalid_grant. API errors use an object there, so this only matches a refused key.
  if (typeof err?.response?.data?.error === 'string') return KEY_REFUSED;

  const status = Number(err?.status ?? err?.response?.status ?? err?.code);
  if (HINTS[status]) return `Error ${status}: ${HINTS[status]}`;
  if (status >= 400 && status < 500) {
    return `Error ${status}: Google rejected the request. Fix: check the inputs and that the URL belongs to the property.`;
  }
  if (err?.code === 'TimeoutError') return TOO_SLOW;
  if (NETWORK_CODES.has(err?.code)) return 'Could not reach Google. Fix: check the internet connection and try again.';
  return 'The Search Console request failed. Fix: try again in a few minutes.';
}
