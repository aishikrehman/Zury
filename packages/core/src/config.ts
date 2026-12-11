export const config = {
  userAgent: 'Zury/2.0 (https://github.com/aishikrehman/Zury)',
  apiUrlTemplate: process.env.WIKIMEDIA_API_URL_TEMPLATE || null,
  oauthBaseUrl: process.env.WIKIMEDIA_OAUTH_BASE_URL || 'https://meta.wikimedia.org/w/index.php',
};
