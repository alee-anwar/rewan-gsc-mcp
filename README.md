# rewan-gsc-mcp

A small, **read-only** Google Search Console server for the Model Context Protocol (MCP), so Claude can read your search data. It runs locally over stdio and talks only to Google APIs.

## What it does

Four tools, all read only:

| Tool | What it returns |
|---|---|
| `list_sites` | Properties the server can read, with the permission level |
| `search_analytics` | Clicks, impressions, CTR (percent, 2 decimals) and position (1 decimal), grouped by query, page, country, device or date, with optional filters |
| `inspect_url` | Index status, coverage, last crawl, Google and user canonical, mobile usability and rich results verdicts when present |
| `list_sitemaps` | Sitemaps with last submitted and downloaded times, errors and warnings |

It cannot submit, delete or change anything: the only OAuth scope it asks for is `webmasters.readonly`, and there is no code for write calls.

## Safety

- Dependencies: `@modelcontextprotocol/sdk`, `googleapis`, `zod`, pinned to exact versions. No telemetry, no auto update.
- Network: only Google APIs (`oauth2.googleapis.com` for the token, `searchconsole.googleapis.com` for data). With option B, `npm run login` also opens Google's sign-in page in your browser and, for those few minutes, a small page on `127.0.0.1` (this computer only) that receives Google's reply. The server itself opens no page.
- The key file (or the OAuth client and token files, option B) must live **outside** this folder. The server refuses to start otherwise.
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

## Option B: sign in with your own Google account

Use this when Search Console will not add the service account ("Failed to add user: email not found", a known Google bug for newer service accounts). The server then reads Search Console as you, still with the read-only scope only.

1. **Branding.** In the same Google Cloud project: Google Auth Platform > Branding. Set an app name (for example `gsc-readonly`) and your email. Nothing else is needed.
2. **Audience.** Choose **External**, then click **Publish app** so the status is **In production**. In Testing, Google ends the sign-in after 7 days. The app stays unverified, which is fine for your own use: during sign-in Google shows a warning, click Advanced > Go to gsc-readonly.
3. **Data access.** Add scopes > `https://www.googleapis.com/auth/webmasters.readonly`. Add nothing else.
4. **Client.** Clients > Create client > Application type **Desktop app**. Download the JSON to the keys folder, for example `C:\Users\<you>\keys\gsc-oauth-client.json`. Treat it like a password.
5. **Sign in once.** The token file must also be outside this folder:
   ```
   $env:GSC_OAUTH_CLIENT = "C:\Users\<you>\keys\gsc-oauth-client.json"
   $env:GSC_OAUTH_TOKEN = "C:\Users\<you>\keys\gsc-oauth-token.json"
   npm run login
   ```
   Your browser opens Google's sign-in. Pick the account that owns the Search Console property and click Allow. The terminal says "Signed in" and the token is saved. The link is also printed, in case the browser does not open.
6. **Register it with Claude Code.**
   ```
   claude mcp add gsc-readonly -e GSC_OAUTH_CLIENT=<client path> -e GSC_OAUTH_TOKEN=<token path> -e GSC_SITE_URL=<site> -- node D:\Github\rewan-gsc-mcp\src\index.js
   ```

When `GSC_OAUTH_TOKEN` is set, the server uses the sign-in and ignores `GOOGLE_APPLICATION_CREDENTIALS`. To revoke access at any time, remove the app at myaccount.google.com/permissions and delete the token file.

How the sign-in stays safe: Google's reply goes to a temporary page on `127.0.0.1` (this computer only), checked with a random state value and PKCE. Only a refresh token is saved, and the server refuses a token with any scope other than `webmasters.readonly`.

## Try it by hand

Set the two variables in your shell, then open the MCP Inspector:

```
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\Users\<you>\keys\gsc-readonly.json"
$env:GSC_SITE_URL = "sc-domain:example.com"
npm run inspect
```

The inspector is downloaded by `npx` at a pinned version the first time. It is a developer tool, not a dependency of the server. Note that it remembers the values passed to it in your OS keychain: the file paths (key, OAuth client and token) and the site, not the contents of those files.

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
| `Refusing to start: the file in ... is inside the project folder` | Move that file (key, OAuth client or token) outside this folder and outside any git repo |
| `The credentials file is not valid JSON` / `is not a service account key` / `private key ... is damaged` | Download a new JSON key: service account > Keys > Add key > JSON |
| `Google refused the service account key` | The key was deleted or disabled, so create a new one. Also check the computer clock is correct |
| `Google refused the sign-in` | Run `npm run login` again. While the app is in Testing, a sign-in ends after 7 days. Also check the computer clock is correct |
| `Google does not recognise the OAuth client` | Download the Desktop app client JSON again (or create a new client), save it as the `GSC_OAUTH_CLIENT` file, then run `npm run login` |
| Browser says `Sign-in failed` | The reason is in the terminal. If the browser says `does not belong to the current sign-in`, use the link printed in the terminal |
| `is not a Desktop app OAuth client` | Create the client as type Desktop app, not Web application |
| `Google did not send a refresh token` | Remove the app at myaccount.google.com/permissions, then run `npm run login` again |
| `Google did not answer in time` | Check the internet connection and try again. A proxy set in `HTTPS_PROXY` is used if present |
| `Google sent a reply that could not be read` | Usually a passing network or Google problem: try again in a few minutes |
| `Error 429: Google quota reached` | Wait and retry. URL Inspection allows about 2,000 checks a day per property |

## License

MIT, see [LICENSE](LICENSE).
