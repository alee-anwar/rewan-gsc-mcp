import { z } from 'zod';
import { UserError } from './errors.js';

const MAX_MONTHS = 16; // Search Console keeps about 16 months of data, so longer ranges are always partly empty.

export function isHttpUrl(value) {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

// Rejects strings like 2026-02-30 that match the pattern but are not real days.
function isRealDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'use the format YYYY-MM-DD')
  .refine(isRealDate, 'not a real calendar date');

export const httpUrl = z.string().trim().max(2048).refine(isHttpUrl, 'must be an http:// or https:// URL');

// Domain properties (sc-domain:) are not URLs, so they need their own rule.
export const siteUrl = z
  .string()
  .trim()
  .max(2048)
  .refine(
    (v) => /^sc-domain:[a-z0-9.-]+\.[a-z]{2,}$/i.test(v) || isHttpUrl(v),
    'must be sc-domain:example.com or an http(s) URL such as https://example.com/',
  );

// Used inside superRefine, so both date errors are reported together with the field errors.
export function checkDateRange(start, end, ctx) {
  // A bad date already has its own error, and comparing it here would only add noise.
  if (!dateString.safeParse(start).success || !dateString.safeParse(end).success) return;
  if (start > end) {
    ctx.addIssue({ code: 'custom', path: ['end_date'], message: 'end_date must be on or after start_date' });
    return;
  }
  const limit = new Date(`${start}T00:00:00Z`);
  limit.setUTCMonth(limit.getUTCMonth() + MAX_MONTHS);
  if (end > limit.toISOString().slice(0, 10)) {
    ctx.addIssue({ code: 'custom', path: ['end_date'], message: `the range can be at most ${MAX_MONTHS} months` });
  }
}

// The tool argument wins over the env default. The env value is checked too, but never echoed back.
export function resolveSite(inputSite, defaultSite) {
  const site = inputSite ?? defaultSite;
  if (!site) throw new UserError('No property given. Fix: pass site_url or set GSC_SITE_URL.');
  const result = siteUrl.safeParse(site);
  if (!result.success) {
    throw new UserError('The property is not valid. Fix: use sc-domain:example.com or https://example.com/.');
  }
  return result.data;
}
