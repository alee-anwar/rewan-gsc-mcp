import { ZodError } from 'zod';

// Errors we raise ourselves. Their messages are written for the user and are safe to show.
export class UserError extends Error {}

// One line per status, each ending in a fix the user can act on.
const HINTS = {
  404: 'Not found. Fix: check site_url matches the property exactly, for example sc-domain:example.com or https://example.com/.',
  429: 'Google quota reached. Fix: wait a minute and try again (URL Inspection allows about 2,000 checks a day per property).',
};

// Hints that depend on how the server signs in, so each message gives only the fix that applies.
// `refused` is a refused key or sign-in: usually deleted, disabled, expired or removed. A wrong
// computer clock makes the signed token look invalid too.
const BY_MODE = {
  service_account: {
    401: 'Google could not authenticate the service account. Fix: check the key has not been deleted.',
    403: 'Permission denied for this property. Fix: add the service account as a user in Search Console > Settings > Users and permissions, and check site_url matches the property.',
    refused:
      'Google refused the service account key. Fix: the key may have been deleted or disabled, so create a new JSON key for the service account, and check the computer clock is set correctly.',
  },
  oauth: {
    401: 'Google could not authenticate the sign-in. Fix: run npm run login again.',
    403: 'Permission denied for this property. Fix: sign in with a Google account that is a user of the property (npm run login), and check site_url matches the property.',
    refused:
      'Google refused the sign-in. Fix: run npm run login again (a sign-in ends after 7 days while the app is in Testing, or when it is removed at myaccount.google.com/permissions), and check the computer clock is set correctly.',
  },
};

// invalid_client: Google does not know the OAuth client, so signing in again cannot help.
const CLIENT_REFUSED =
  'Google does not recognise the OAuth client. Fix: in Google Cloud > Google Auth Platform > Clients, download the Desktop app client JSON again (or create a new one), save it as the GSC_OAUTH_CLIENT file, then run npm run login.';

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
// `mode` is how the server signs in: 'service_account' or 'oauth'.
export function toUserMessage(err, mode = 'service_account') {
  const hints = BY_MODE[mode] ?? BY_MODE.service_account;
  if (err instanceof ZodError) {
    const issues = err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`);
    return `Invalid input. ${issues.join('; ')}`;
  }
  if (err instanceof UserError) return err.message;

  // Google's token endpoint answers with an OAuth error, where `error` is a string such as
  // invalid_grant. API errors use an object there, so this only matches a refused key or sign-in.
  const oauthError = err?.response?.data?.error;
  if (typeof oauthError === 'string') {
    return mode === 'oauth' && oauthError === 'invalid_client' ? CLIENT_REFUSED : hints.refused;
  }

  const status = Number(err?.status ?? err?.response?.status ?? err?.code);
  const hint = hints[status] ?? HINTS[status];
  if (hint) return `Error ${status}: ${hint}`;
  if (status >= 400 && status < 500) {
    return `Error ${status}: Google rejected the request. Fix: check the inputs and that the URL belongs to the property.`;
  }
  if (err?.code === 'TimeoutError') return TOO_SLOW;
  if (NETWORK_CODES.has(err?.code)) return 'Could not reach Google. Fix: check the internet connection and try again.';
  return 'The Search Console request failed. Fix: try again in a few minutes.';
}
