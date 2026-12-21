import { ZodError } from 'zod';

// Errors we raise ourselves. Their messages are written for the user and are safe to show.
export class UserError extends Error {}

// One line per status, each ending in a fix the user can act on.
const HINTS = {
  401: 'Google could not authenticate the service account. Fix: check the key file is valid and the key has not been deleted.',
  403: 'Permission denied for this property. Fix: add the service account as a Restricted user in Search Console > Settings > Users and permissions, and check site_url matches the property.',
  404: 'Not found. Fix: check site_url matches the property exactly, for example sc-domain:example.com or https://example.com/.',
  429: 'Google quota reached. Fix: wait a minute and try again (URL Inspection allows about 2,000 checks a day per property).',
};

const NETWORK_CODES = new Set(['ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN']);

// Turns any error into one safe line. Google's own messages are never passed through,
// because they can contain the service account email or other account details.
export function toUserMessage(err) {
  if (err instanceof ZodError) {
    const issues = err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`);
    return `Invalid input. ${issues.join('; ')}`;
  }
  if (err instanceof UserError) return err.message;

  const status = Number(err?.status ?? err?.response?.status ?? err?.code);
  if (HINTS[status]) return `Error ${status}: ${HINTS[status]}`;
  if (status >= 400 && status < 500) {
    return `Error ${status}: Google rejected the request. Fix: check the inputs and that the URL belongs to the property.`;
  }
  if (NETWORK_CODES.has(err?.code)) return 'Could not reach Google. Fix: check the internet connection and try again.';
  return 'The Search Console request failed. Fix: try again in a few minutes.';
}
