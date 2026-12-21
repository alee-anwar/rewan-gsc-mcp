import { z } from 'zod';
import { readData } from '../errors.js';

const shape = {};
const schema = z.object(shape);

export const listSites = {
  name: 'list_sites',
  description: 'List the Search Console properties the service account can read, with its permission level on each.',
  shape,
  async run(args, { client }) {
    schema.parse(args ?? {});
    const data = readData(await client.sites.list());
    return (data.siteEntry ?? []).map((site) => ({
      site_url: site.siteUrl ?? null,
      permission: site.permissionLevel ?? null,
    }));
  },
};
