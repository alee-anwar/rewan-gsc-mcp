import { z } from 'zod';
import { readData } from '../errors.js';
import { checkDateRange, dateString, resolveSite, siteUrl } from '../validate.js';

const DIMENSIONS = ['query', 'page', 'country', 'device', 'date'];
const FILTER_DIMENSIONS = ['query', 'page', 'country', 'device']; // the API cannot filter by date
const OPERATORS = ['contains', 'equals', 'notContains', 'notEquals', 'includingRegex', 'excludingRegex'];

const shape = {
  start_date: dateString.describe('First day, YYYY-MM-DD'),
  end_date: dateString.describe('Last day, YYYY-MM-DD'),
  dimensions: z
    .array(z.enum(DIMENSIONS))
    .max(DIMENSIONS.length)
    .refine((list) => new Set(list).size === list.length, 'each dimension can appear once')
    .default([])
    .describe('Group rows by these, in this order'),
  filters: z
    .array(
      z.object({
        dimension: z.enum(FILTER_DIMENSIONS),
        operator: z.enum(OPERATORS).default('contains'),
        expression: z.string().min(1).max(1000),
      }),
    )
    .max(10)
    .optional()
    .describe('All filters must match (AND)'),
  row_limit: z.number().int().min(1).max(500).default(25),
  site_url: siteUrl.optional().describe('Overrides GSC_SITE_URL'),
};

const schema = z.object(shape).superRefine((v, ctx) => checkDateRange(v.start_date, v.end_date, ctx));

const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places;

// Google returns ctr as 0 to 1 and long decimals for position; people read percentages and one decimal.
export function formatRow(row, dimensions) {
  const out = {};
  dimensions.forEach((dimension, i) => {
    out[dimension] = row.keys?.[i] ?? null;
  });
  out.clicks = row.clicks ?? 0;
  out.impressions = row.impressions ?? 0;
  out.ctr = round((row.ctr ?? 0) * 100, 2);
  out.position = round(row.position ?? 0, 1);
  return out;
}

export const searchAnalytics = {
  name: 'search_analytics',
  description:
    'Clicks, impressions, CTR (percent) and average position from Google Search, grouped by query, page, country, device or date.',
  shape,
  async run(args, { client, defaultSite }) {
    const input = schema.parse(args ?? {});
    const site = resolveSite(input.site_url, defaultSite);
    const requestBody = {
      startDate: input.start_date,
      endDate: input.end_date,
      dimensions: input.dimensions,
      rowLimit: input.row_limit,
    };
    if (input.filters?.length) {
      requestBody.dimensionFilterGroups = [{ groupType: 'and', filters: input.filters }];
    }
    const data = readData(await client.searchanalytics.query({ siteUrl: site, requestBody }));
    // Never pass on more rows than were asked for, whatever comes back.
    return (data.rows ?? []).slice(0, input.row_limit).map((row) => formatRow(row, input.dimensions));
  },
};
