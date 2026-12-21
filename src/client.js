// Picks how the server signs in to Google and builds the Search Console client.
// Two ways in: your own Google sign-in (when GSC_OAUTH_TOKEN is set, see login.js),
// or a service account key (GOOGLE_APPLICATION_CREDENTIALS). Both files must live outside the project.
import { checkCredentialsPath, createSearchConsole, loadServiceAccount } from './auth.js';
import { createOAuthSearchConsole, loadOAuthClient, loadRefreshToken } from './oauth.js';

// Returns the client and the mode ('oauth' or 'service_account'), which error messages use
// to give the fix that applies. Throws a UserError when a setting or file is wrong.
export function createClient(env = process.env) {
  if (env.GSC_OAUTH_TOKEN) {
    const oauthClient = loadOAuthClient(checkCredentialsPath(env.GSC_OAUTH_CLIENT, undefined, 'GSC_OAUTH_CLIENT'));
    const tokenFile = checkCredentialsPath(env.GSC_OAUTH_TOKEN, undefined, 'GSC_OAUTH_TOKEN');
    return { mode: 'oauth', client: createOAuthSearchConsole(oauthClient, loadRefreshToken(tokenFile)) };
  }
  const keyFile = checkCredentialsPath(env.GOOGLE_APPLICATION_CREDENTIALS);
  return { mode: 'service_account', client: createSearchConsole(loadServiceAccount(keyFile)) };
}
