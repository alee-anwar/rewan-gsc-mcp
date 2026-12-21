#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { checkCredentialsPath, createSearchConsole, loadServiceAccount } from './auth.js';
import { toUserMessage, withDeadline } from './errors.js';
import { formatReply } from './output.js';
import { inspectUrl } from './tools/inspectUrl.js';
import { listSitemaps } from './tools/listSitemaps.js';
import { listSites } from './tools/listSites.js';
import { searchAnalytics } from './tools/searchAnalytics.js';

const TOOLS = [listSites, searchAnalytics, inspectUrl, listSitemaps];

// Longest a tool call may take in total, as a backstop. Each request has its own 20-second timeout (auth.js).
const CALL_DEADLINE_MS = 45_000;

// stdout carries the MCP protocol, so all diagnostics go to stderr.
function fail(message) {
  console.error(`gsc-readonly: ${message}`);
  process.exit(1);
}

async function main() {
  let credentials;
  try {
    credentials = loadServiceAccount(checkCredentialsPath(process.env.GOOGLE_APPLICATION_CREDENTIALS));
  } catch (err) {
    fail(toUserMessage(err));
  }

  const context = { client: createSearchConsole(credentials), defaultSite: process.env.GSC_SITE_URL };
  const server = new McpServer({ name: 'gsc-readonly', version: '1.0.0' });

  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.shape,
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      },
      async (args) => {
        try {
          const data = await withDeadline(tool.run(args, context), CALL_DEADLINE_MS);
          // Page titles, queries and URLs come from the open web: formatReply labels them as data and caps the size.
          return { content: [{ type: 'text', text: formatReply(data) }] };
        } catch (err) {
          return { isError: true, content: [{ type: 'text', text: toUserMessage(err) }] };
        }
      },
    );
  }

  await server.connect(new StdioServerTransport());
}

// Last line of defence: a short message instead of a stack trace.
process.on('uncaughtException', () => fail('unexpected error, the server stopped.'));
process.on('unhandledRejection', () => fail('unexpected error, the server stopped.'));

main();
