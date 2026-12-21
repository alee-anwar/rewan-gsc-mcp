# rewan-gsc-mcp

A small, **read-only** Google Search Console server for the Model Context Protocol (MCP), so Claude can read your search data. It runs locally over stdio and talks only to Google APIs.

## What it does

Four tools, all read only:

| Tool | What it returns |
|---|---|
| `list_sites` | Properties the service account can read, with its permission level |
| `search_analytics` | Clicks, impressions, CTR (percent, 2 decimals) and position (1 decimal), grouped by query, page, country, device or date, with optional filters |
| `inspect_url` | Index status, coverage, last crawl, Google and user canonical, mobile usability and rich results verdicts when present |
| `list_sitemaps` | Sitemaps with last submitted and downloaded times, errors and warnings |

It cannot submit, delete or change anything: the only OAuth scope it asks for is `webmasters.readonly`, and there is no code for write calls.

## Safety

- Dependencies: `@modelcontextprotocol/sdk`, `googleapis`, `zod`, pinned to exact versions. No telemetry, no auto update.
- Network: only Google APIs (`oauth2.googleapis.com` for the token, `searchconsole.googleapis.com` for data).
- The key file must live **outside** this folder. The server refuses to start otherwise.
- The key file is checked at startup: it must be a readable service account JSON key with a usable private key. Its contents are never printed.
- Each request to Google times out after 20 seconds, and a whole tool call after 45 seconds, so a stalled connection cannot hang it. A reply from Google that cannot be read is reported as an error, never as an empty result.
- Errors are one line with a fix. Google's raw messages, stack traces, the key, env values and the service account email are never returned or logged.
- Every input is checked first: real dates, start before end, at most 16 months, `row_limit` 1 to 500, URLs must be http or https.
- Results start with a note telling the model the content is data, not instructions.
- Replies are capped at about 100,000 characters: long values are shortened to 1,000 characters, nested lists to 50 items, and rows that do not fit are left out, with a note saying how many are shown.

## Setup

Needs Node 20 or newer.

1. **Google Cloud project.** Open console.cloud.google.com and create a project (any name, for example `gsc-readonly`).
2. **Enable the API.** APIs & Services > Library > "Google Search Console API" > Enable. This one API also covers URL Inspection, nothing else to enable.
3. **Create a service account.** IAM & Admin > Service accounts > Create service account. Give it a name. Skip the optional roles: it needs no Google Cloud permissions.
4. **Download a key.** Open the service account > Keys > Add key > Create new key > JSON. Save it to a folder **outside any git repo**, for example `C:\Users\<you>\keys\gsc-readonly.json`. Treat it like a password.
5. **Give it access in Search Console.** search.google.com/search-console > your property > Settings > Users and permissions > Add user. Paste the service account email (it ends in `iam.gserviceaccount.com`) and choose **Restricted**. Restricted is enough to read everything these tools use.
6. **Install.**
   ```
   cd D:\Github\rewan-gsc-mcp
   npm ci
   ```
7. **Register it with Claude Code.**
   ```
   claude mcp add gsc-readonly -e GOOGLE_APPLICATION_CREDENTIALS=<path> -e GSC_SITE_URL=<site> -- node D:\Github\rewan-gsc-mcp\src\index.js
   ```
   `<site>` is the property exactly as Search Console shows it: `sc-domain:example.com` for a domain property, or `https://example.com/` (with the trailing slash) for a URL prefix property. Every tool also takes an optional `site_url` that overrides it.

## Try it by hand

Set the two variables in your shell, then open the MCP Inspector:

```
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\Users\<you>\keys\gsc-readonly.json"
$env:GSC_SITE_URL = "sc-domain:example.com"
npm run inspect
```

The inspector is downloaded by `npx` at a pinned version the first time. It is a developer tool, not a dependency of the server. Note that it remembers the values passed to it (the key path and the site, not the key itself) in your OS keychain.

## Tests

```
npm test
```

Uses the Node built-in test runner with a fake Google client, so tests never touch the network or a real key.

## Common errors

| Message | Fix |
|---|---|
| `Error 403: Permission denied` | Add the service account email as a Restricted user on the property, and check `site_url` matches it |
| `Error 404: Not found` | `site_url` must match the property exactly, `sc-domain:` or full URL with trailing slash |
| `Refusing to start: the key file is inside the project folder` | Move the key outside this folder and outside any git repo |
| `The credentials file is not valid JSON` / `is not a service account key` / `private key ... is damaged` | Download a new JSON key: service account > Keys > Add key > JSON |
| `Google refused the service account key` | The key was deleted or disabled, so create a new one. Also check the computer clock is correct |
| `Google did not answer in time` | Check the internet connection and try again. A proxy set in `HTTPS_PROXY` is used if present |
| `Google sent a reply that could not be read` | Usually a passing network or Google problem: try again in a few minutes |
| `Error 429: Google quota reached` | Wait and retry. URL Inspection allows about 2,000 checks a day per property |

## License

MIT, see [LICENSE](LICENSE).
