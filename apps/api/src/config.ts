// The API's settings, from the root .env (loaded by @zury/db). Same names, plus the
// OAuth 2.0 consumer's when there is one.
import '@zury/db';

// On Toolforge the tool may already keep its secrets under other names.
for (const [ours, theirs] of [['SESSION_SECRET', 'SECRET_KEY'], ['WIKIMEDIA_CONSUMER_KEY', 'WIKI_CONSUMER_KEY'], ['WIKIMEDIA_CONSUMER_SECRET', 'WIKI_CONSUMER_SECRET']]) {
  if (!process.env[ours] && process.env[theirs]) process.env[ours] = process.env[theirs];
}

const nodeEnv = process.env.NODE_ENV || 'development';
const placeholder = (v: string | undefined) => !v || /^(your_|change|replace)/.test(v);

export const env = {
  port: Number.parseInt(process.env.PORT || '', 10) || 5100,
  nodeEnv,
  production: nodeEnv === 'production',
  sessionSecret: process.env.SESSION_SECRET || '',
  siteUrl: process.env.SITE_URL || '',
  oauthBaseUrl: process.env.WIKIMEDIA_OAUTH_BASE_URL || 'https://meta.wikimedia.org/w/index.php',
  /** The OAuth 1.0a consumer. */
  oauth1: {
    key: process.env.WIKIMEDIA_CONSUMER_KEY || '',
    secret: process.env.WIKIMEDIA_CONSUMER_SECRET || '',
    callbackUrl: process.env.WIKIMEDIA_CALLBACK_URL || '',
  },
  /** An OAuth 2.0 consumer: used instead of 1.0a when its id and secret are set. */
  oauth2: {
    clientId: process.env.WIKIMEDIA_OAUTH2_CLIENT_ID || '',
    clientSecret: process.env.WIKIMEDIA_OAUTH2_CLIENT_SECRET || '',
    callbackUrl: process.env.WIKIMEDIA_OAUTH2_CALLBACK_URL || process.env.WIKIMEDIA_CALLBACK_URL || '',
  },
};

export const oauthVersion = (): 1 | 2 | 0 => (!placeholder(env.oauth2.clientId) && !placeholder(env.oauth2.clientSecret) ? 2 : !placeholder(env.oauth1.key) && !placeholder(env.oauth1.secret) ? 1 : 0);

if (!env.sessionSecret) throw new Error('SESSION_SECRET is not set. Copy .env.example to .env and fill it in.');

// Settings that must be right before real people use the site.
export function productionProblems(vars: NodeJS.ProcessEnv = process.env): string[] {
  const problems: string[] = [];
  if ((vars.SESSION_SECRET || '').length < 32 || placeholder(vars.SESSION_SECRET)) problems.push('SESSION_SECRET must be a random string of at least 32 characters.');
  if (!oauthVersion()) problems.push('Set WIKIMEDIA_OAUTH2_CLIENT_ID and WIKIMEDIA_OAUTH2_CLIENT_SECRET, or WIKIMEDIA_CONSUMER_KEY and WIKIMEDIA_CONSUMER_SECRET.');
  if (!/^https:\/\//.test(vars.WIKIMEDIA_OAUTH2_CALLBACK_URL || vars.WIKIMEDIA_CALLBACK_URL || '')) problems.push('WIKIMEDIA_CALLBACK_URL must be an https:// address.');
  if (vars.WIKIMEDIA_API_URL_TEMPLATE) problems.push('WIKIMEDIA_API_URL_TEMPLATE is for tests only; remove it.');
  return problems;
}

if (env.production) {
  const problems = productionProblems();
  if (problems.length) throw new Error(`Zury can't start in production:\n- ${problems.join('\n- ')}`);
}
