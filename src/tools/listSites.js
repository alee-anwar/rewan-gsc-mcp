import { z } from 'zod';
import { readData } from '../errors.js';

const shape = {};
const schema = z.object(shape);

export const listSites = {
  name: 'list_sites',
  description: 'List the Search Console properties this server can read (as the service account or the signed-in Google account), with the permission level on each.',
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
