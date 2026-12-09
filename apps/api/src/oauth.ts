// Wikimedia login. OAuth 2.0 when its consumer is set (WIKIMEDIA_OAUTH2_CLIENT_ID and _SECRET),
// else the OAuth 1.0a consumer, so nothing waits on the new consumer's approval. The way back
// (/auth/callback) takes either: ?code&state (2.0) or ?oauth_token&oauth_verifier (1.0a).
// Wikis are then called as the person through mwn, with whichever token they logged in with.
import crypto from 'crypto';
import { Mwn } from 'mwn';
import { config as coreConfig, wikiApi } from '@zury/core';
import { env, oauthVersion } from './config';
import * as oauth1 from './oauth1';
import type { SessionData } from './session';

export { WikimediaOAuthError } from './oauth1';
const { WikimediaOAuthError } = oauth1;

export interface OAuth2Token {
  v: 2;
  accessToken: string;
  refreshToken: string | null;
  /** ms since 1970; 0 when not said. */
  expiresAt: number;
}
export type WikimediaToken = oauth1.Token | OAuth2Token;
const isV2 = (t: WikimediaToken): t is OAuth2Token => (t as OAuth2Token).v === 2;

const restUrl = (path: string) => new URL(env.oauthBaseUrl.replace(/index\.php$/, 'rest.php') + path);

/** Where to send the visitor to log in; what the way back needs is put in the session. */
export async function start(session: SessionData): Promise<string> {
  if (oauthVersion() === 2) {
    const state = crypto.randomBytes(16).toString('hex');
    session.oauthState = state;
    const url = restUrl('/oauth2/authorize');
    url.search = new URLSearchParams({ response_type: 'code', client_id: env.oauth2.clientId, state, ...(env.oauth2.callbackUrl && { redirect_uri: env.oauth2.callbackUrl }) }).toString();
    return url.toString();
  }
  const requestToken = await oauth1.getRequestToken();
  session.oauthRequestToken = requestToken;
  return oauth1.getAuthorizeUrl(requestToken.key);
}

async function tokenRequest(form: Record<string, string>): Promise<OAuth2Token> {
  const res = await fetch(restUrl('/oauth2/access_token'), {
    method: 'POST',
    headers: { 'User-Agent': coreConfig.userAgent, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.oauth2.clientId, client_secret: env.oauth2.clientSecret, ...form }).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof data.access_token !== 'string') {
    throw new WikimediaOAuthError(`Wikimedia OAuth 2.0 token failed: ${String(data.message || data.error || res.status)}`);
  }
  const expiresIn = Number(data.expires_in);
  return { v: 2, accessToken: data.access_token, refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : null, expiresAt: Number.isFinite(expiresIn) ? Date.now() + expiresIn * 1000 : 0 };
}

/** Who the token belongs to (Meta's profile: sub is the central user id). */
export async function profile(accessToken: string): Promise<oauth1.Identity> {
  const res = await fetch(restUrl('/oauth2/resource/profile'), { headers: { 'User-Agent': coreConfig.userAgent, Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new WikimediaOAuthError(`Wikimedia OAuth 2.0 profile failed: HTTP ${res.status}`);
  const p = (await res.json()) as Record<string, unknown>;
  const wikimediaId = Number.parseInt(String(p.sub), 10);
  if (!Number.isInteger(wikimediaId) || typeof p.username !== 'string' || !p.username) throw new WikimediaOAuthError('Wikimedia OAuth 2.0 profile failed: missing user identity.');
  return { wikimediaId, username: p.username, registeredAt: oauth1.parseMediaWikiTimestamp(p.registered) };
}

/** Back from Meta: who logged in and their token, or null when the link is invalid or has expired. */
export async function finish(session: SessionData, query: Record<string, string | undefined>): Promise<{ identity: oauth1.Identity; token: WikimediaToken } | null> {
  if (query.code !== undefined) {
    const expected = session.oauthState;
    delete session.oauthState;
    if (!expected || !query.code || query.state !== expected) return null;
    const token = await tokenRequest({ grant_type: 'authorization_code', code: query.code, ...(env.oauth2.callbackUrl && { redirect_uri: env.oauth2.callbackUrl }) });
    return { identity: await profile(token.accessToken), token };
  }
  const requestToken = session.oauthRequestToken;
  if (!requestToken || !query.oauth_verifier || requestToken.key !== query.oauth_token) return null;
  const token = await oauth1.getAccessToken(requestToken, query.oauth_verifier);
  return { identity: await oauth1.identify(token), token };
}

/** An OAuth 2.0 token a minute from expiry is renewed; the caller keeps the new one in the session. */
export async function fresh(token: WikimediaToken): Promise<WikimediaToken> {
  if (!isV2(token) || !token.expiresAt || token.expiresAt - Date.now() > 60_000 || !token.refreshToken) return token;
  return tokenRequest({ grant_type: 'refresh_token', refresh_token: token.refreshToken });
}

/** A wiki's Action API as the logged-in person. */
export function userBot(wiki: string, token: WikimediaToken): Mwn {
  const bot = new Mwn({
    apiUrl: wikiApi.apiUrl(wiki),
    userAgent: coreConfig.userAgent,
    ...(isV2(token)
      ? { OAuth2AccessToken: token.accessToken }
      : { OAuthCredentials: { consumerToken: oauth1.consumer.key, consumerSecret: oauth1.consumer.secret, accessToken: token.key, accessSecret: token.secret } }),
  });
  bot.initOAuth();
  return bot;
}

/** The wiki's JSON answer (an API error comes back in it, not thrown). */
export async function userApi(wiki: string, token: WikimediaToken, params: Record<string, string | number | boolean>, { post = false } = {}) {
  const bot = userBot(wiki, token);
  try {
    return await bot.request({ format: 'json', formatversion: '2', ...params }, { method: post ? 'post' : 'get' });
  } catch (err) {
    const e = err as { code?: string; info?: string; response?: unknown };
    if (e.code && e.info) return { error: { code: e.code, info: e.info } };
    throw new WikimediaOAuthError(`${wiki}: ${(err as Error).message}`);
  }
}
