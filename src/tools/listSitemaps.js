import { z } from 'zod';
import { readData } from '../errors.js';
import { resolveSite, siteUrl } from '../validate.js';

const shape = {
  site_url: siteUrl.optional().describe('Overrides GSC_SITE_URL'),
};
const schema = z.object(shape);

export const listSitemaps = {
  name: 'list_sitemaps',
  description: 'Sitemaps submitted for the property, with last submitted and downloaded times, errors and warnings.',
  shape,
  async run(args, { client, defaultSite }) {
    const input = schema.parse(args ?? {});
    const site = resolveSite(input.site_url, defaultSite);
    const data = readData(await client.sitemaps.list({ siteUrl: site }));
    return (data.sitemap ?? []).map((map) => ({
      path: map.path ?? null,
      type: map.type ?? null,
      is_index: map.isSitemapsIndex ?? false,
      is_pending: map.isPending ?? false,
      last_submitted: map.lastSubmitted ?? null,
      last_downloaded: map.lastDownloaded ?? null,
      // The API sends counts as strings (int64), so they are turned into numbers here.
      errors: Number(map.errors ?? 0),
      warnings: Number(map.warnings ?? 0),
    }));
  },
};
