import { z } from 'zod';
import { readData } from '../errors.js';
import { httpUrl, resolveSite, siteUrl } from '../validate.js';

const shape = {
  url: httpUrl.describe('Full page URL to inspect, inside the property'),
  site_url: siteUrl.optional().describe('Overrides GSC_SITE_URL'),
};
const schema = z.object(shape);

// URL Inspection is slower than the other calls: a real check took over 20 seconds once, and
// 8 seconds on retry. So it gets 40 seconds instead of the usual 20 (auth.js), which still fits
// inside the 45-second limit on a whole tool call (index.js).
export const INSPECT_TIMEOUT_MS = 40_000;

// Picks the useful fields and leaves out the rest, such as referring URLs.
export function formatInspection(result = {}) {
  const index = result.indexStatusResult ?? {};
  const out = {
    verdict: index.verdict ?? null,
    coverage_state: index.coverageState ?? null,
    indexing_state: index.indexingState ?? null,
    page_fetch_state: index.pageFetchState ?? null,
    robots_txt_state: index.robotsTxtState ?? null,
    last_crawl_time: index.lastCrawlTime ?? null,
    crawled_as: index.crawledAs ?? null,
    google_canonical: index.googleCanonical ?? null,
    user_canonical: index.userCanonical ?? null,
  };
  // Only present when Google has data for it, so it is added only then. Mobile usability is left
  // out: Google retired that report, and the API now always sends an empty VERDICT_UNSPECIFIED.
  if (result.richResultsResult) {
    out.rich_results = {
      verdict: result.richResultsResult.verdict ?? null,
      detected: (result.richResultsResult.detectedItems ?? []).map((item) => item.richResultType),
    };
  }
  return out;
}

export const inspectUrl = {
  name: 'inspect_url',
  description:
    'Google index status for one URL: coverage, last crawl, Google and user canonical, plus the rich results verdict when present.',
  shape,
  async run(args, { client, defaultSite }) {
    const input = schema.parse(args ?? {});
    const site = resolveSite(input.site_url, defaultSite);
    const data = readData(
      await client.urlInspection.index.inspect(
        { requestBody: { inspectionUrl: input.url, siteUrl: site } },
        { timeout: INSPECT_TIMEOUT_MS },
      ),
    );
    return formatInspection(data.inspectionResult);
  },
};
