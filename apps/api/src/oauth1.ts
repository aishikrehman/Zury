// Wikimedia login with the OAuth 1.0a consumer.
import crypto from 'crypto';
import OAuth from 'oauth-1.0a';
import jwt from 'jsonwebtoken';
import { env } from './config';
import { config as coreConfig } from '@zury/core';

export interface Token { key: string; secret: string }
export interface Identity { wikimediaId: number; username: string; registeredAt: Date | null }

const { key: consumerKey, secret: consumerSecret, callbackUrl } = env.oauth1;
const { oauthBaseUrl } = env;

const oauth = new OAuth({
  consumer: { key: consumerKey || '', secret: consumerSecret || '' },
  signature_method: 'HMAC-SHA1',
  hash_function(baseString: string, key: string) {
    return crypto.createHmac('sha1', key).update(baseString).digest('base64');
  },
});

export class WikimediaOAuthError extends Error {}

function assertConfigured() {
  const placeholder = (v: string) => !v || v.startsWith('your_');
  if (placeholder(consumerKey) || placeholder(consumerSecret) || !callbackUrl) {
    throw new WikimediaOAuthError(
      'Wikimedia OAuth is not configured. Set WIKIMEDIA_CONSUMER_KEY, WIKIMEDIA_CONSUMER_SECRET and WIKIMEDIA_CALLBACK_URL in .env.',
    );
  }
}

// "oob" tells MediaWiki to send the user back to the consumer's registered
// callback URL (WIKIMEDIA_CALLBACK_URL). This works whether or not the
// consumer allows callback overrides; Zury handles the return on that URL.
const OAUTH_CALLBACK = 'oob';

function specialPageUrl(page: string, params: Record<string, string> = {}): string {
  const url = new URL(oauthBaseUrl);
  url.searchParams.set('title', `Special:OAuth/${page}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

// Parameters are carried in the URL query so oauth-1.0a includes them in the
// signature base string and MediaWiki receives them as request parameters.
async function signedPost(url: string, token?: Token): Promise<{ text: string; nonce: string }> {
  const oauthData = oauth.authorize({ url, method: 'POST' }, token);
  const response = await fetch(url, {
    method: 'POST',
    headers: { ...oauth.toHeader(oauthData), 'User-Agent': coreConfig.userAgent },
    signal: AbortSignal.timeout(15000),
  });
  return { text: (await response.text()).trim(), nonce: oauthData.oauth_nonce };
}

// Meta-Wiki answers in JSON when format=json is sent; plain OAuth servers use form encoding.
function parseCredentials(text: string, step: string): Token & { params: URLSearchParams } {
  let params: URLSearchParams;
  try {
    const json = JSON.parse(text);
    if (json.error) throw new WikimediaOAuthError(`Wikimedia OAuth ${step} failed: ${json.message || json.error}`);
    params = new URLSearchParams(Object.entries(json as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
  } catch (err) {
    if (err instanceof WikimediaOAuthError) throw err;
    params = new URLSearchParams(text);
  }
  const key = params.get('oauth_token');
  const secret = params.get('oauth_token_secret');
  if (!key || !secret) {
    throw new WikimediaOAuthError(`Wikimedia OAuth ${step} failed: ${text.slice(0, 300)}`);
  }
  return { key, secret, params };
}

export async function getRequestToken(): Promise<Token> {
  assertConfigured();
  const url = specialPageUrl('initiate', { format: 'json', oauth_callback: OAUTH_CALLBACK });
  const { text } = await signedPost(url);
  const { key, secret, params } = parseCredentials(text, 'initiate');
  if (params.get('oauth_callback_confirmed') !== 'true') {
    throw new WikimediaOAuthError('Wikimedia OAuth initiate failed: callback was not confirmed.');
  }
  return { key, secret };
}

// Special:OAuth/authorize is reached via /wiki/ rather than index.php, which
// avoids a known redirect problem on mobile domains.
export function getAuthorizeUrl(requestTokenKey: string): string {
  const url = new URL(oauthBaseUrl);
  url.pathname = '/wiki/Special:OAuth/authorize';
  url.search = '';
  url.searchParams.set('oauth_token', requestTokenKey);
  url.searchParams.set('oauth_consumer_key', consumerKey);
  return url.toString();
}

export async function getAccessToken(requestToken: Token, verifier: string): Promise<Token> {
  assertConfigured();
  const url = specialPageUrl('token', { format: 'json', oauth_verifier: verifier });
  const { text } = await signedPost(url, requestToken);
  const { key, secret } = parseCredentials(text, 'token');
  return { key, secret };
}

// MediaWiki timestamps look like 20130503042305.
export function parseMediaWikiTimestamp(ts: unknown): Date | null {
  if (typeof ts !== 'string' || !/^\d{14}$/.test(ts)) return null;
  const date = new Date(
    `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}T${ts.slice(8, 10)}:${ts.slice(10, 12)}:${ts.slice(12, 14)}Z`,
  );
  return Number.isNaN(date.getTime()) ? null : date;
}

export function verifyIdentityToken(token: string, expectedNonce: string): Identity {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let claims: any;
  try {
    claims = jwt.verify(token, consumerSecret, {
      algorithms: ['HS256'],
      audience: consumerKey,
      clockTolerance: 60,
    });
  } catch (err) {
    throw new WikimediaOAuthError(`Wikimedia OAuth identify failed: ${(err as Error).message}`);
  }

  if (new URL(claims.iss).host !== new URL(oauthBaseUrl).host) {
    throw new WikimediaOAuthError('Wikimedia OAuth identify failed: unexpected issuer.');
  }
  if (claims.nonce !== expectedNonce) {
    throw new WikimediaOAuthError('Wikimedia OAuth identify failed: nonce mismatch.');
  }

  const wikimediaId = Number.parseInt(claims.sub, 10);
  if (!Number.isInteger(wikimediaId) || !claims.username) {
    throw new WikimediaOAuthError('Wikimedia OAuth identify failed: missing user identity.');
  }

  return {
    wikimediaId,
    username: claims.username,
    registeredAt: parseMediaWikiTimestamp(claims.registered),
  };
}

export async function identify(accessToken: Token): Promise<Identity> {
  assertConfigured();
  const { text, nonce } = await signedPost(specialPageUrl('identify'), accessToken);
  return verifyIdentityToken(text, nonce);
}

export const consumer = { key: consumerKey, secret: consumerSecret };
