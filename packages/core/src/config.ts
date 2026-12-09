// Settings the core reads from the environment.
export const config = {
  userAgent: 'Zury/2.0 (https://github.com/aishikrehman/Zury)',
  /** Testing only: e.g. "http://127.0.0.1:8080/{wiki}/api.php" to point every wiki at a mock. */
  apiUrlTemplate: process.env.WIKIMEDIA_API_URL_TEMPLATE || null,
  /** Meta's index.php (OAuth and global account lookups). */
  oauthBaseUrl: process.env.WIKIMEDIA_OAUTH_BASE_URL || 'https://meta.wikimedia.org/w/index.php',
};
