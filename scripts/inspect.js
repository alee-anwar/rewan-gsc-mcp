// Opens the MCP Inspector (a local web page) with this server, so the tools can be tried by hand.
// The inspector starts the server with a minimal environment, so the two settings are passed
// explicitly. The inspector is fetched by npx at a pinned version and is not a dependency.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const INSPECTOR = '@modelcontextprotocol/inspector@2.20.0';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = path.join(root, 'src', 'index.js');

const envArgs = ['GOOGLE_APPLICATION_CREDENTIALS', 'GSC_OAUTH_CLIENT', 'GSC_OAUTH_TOKEN', 'GSC_SITE_URL']
  .filter((key) => process.env[key])
  .flatMap((key) => ['-e', `${key}=${process.env[key]}`]);

const args = ['-y', INSPECTOR, ...envArgs, 'node', server];

// npx is a .cmd file on Windows, which Node only runs through a shell. Quoting keeps paths with spaces intact.
const quoted = args.map((arg) => `"${arg.replaceAll('"', '')}"`);
const child = spawn('npx', quoted, { stdio: 'inherit', shell: true });
child.on('exit', (code) => process.exit(code ?? 0));
