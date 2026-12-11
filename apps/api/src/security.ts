// Security headers. Self-contained: Toolforge allows
// no third-party assets, so the policy only trusts this site and the Wikimedia hosts pages use.
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { env } from './config';

export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // ApexCharts and Zury's base script set inline styles.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://maps.wikimedia.org https://upload.wikimedia.org https://commons.wikimedia.org https://thumb.wikimedia.org",
  "font-src 'self' data:",
  // Audio entries are played from Commons.
  "media-src 'self' https://upload.wikimedia.org",
  "connect-src 'self' https://*.wikipedia.org https://*.wiktionary.org https://*.wikibooks.org https://*.wikinews.org https://*.wikiquote.org https://*.wikisource.org https://*.wikiversity.org https://*.wikivoyage.org https://*.wikimedia.org https://www.wikidata.org https://query.wikidata.org https://*.wikidata.org https://outreachdashboard.wmflabs.org https://wikimedia.org https://copyvios.toolforge.org",
  // The review window shows the entry's page from its wiki.
  "frame-src 'self' https://*.wikipedia.org https://*.wiktionary.org https://*.wikibooks.org https://*.wikinews.org https://*.wikiquote.org https://*.wikisource.org https://wikisource.org https://*.wikiversity.org https://*.wikivoyage.org https://*.wikimedia.org https://www.wikidata.org https://www.mediawiki.org",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self' https://meta.wikimedia.org",
  "object-src 'none'",
].join('; ');

async function headers(app: FastifyInstance) {
  app.addHook('onSend', async (_req, reply, payload) => {
    // A page with its own policy (the review window's article preview) keeps it (the route overrides helmet's).
    if (!reply.hasHeader('Content-Security-Policy')) reply.header('Content-Security-Policy', CSP);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'SAMEORIGIN');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    if (env.production) reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    return payload;
  });
}

export default fp(headers, { name: 'zury-security' });

/** A path inside this site, safe to redirect to. */
export function isLocalPath(value: unknown): value is string {
  return typeof value === 'string' && /^\/(?![\/\\])/.test(value) && !/[\u0000-\u001f\\]/.test(value);
}
export const localOr = (value: unknown, fallback: string): string => (isLocalPath(value) ? value : fallback);
