/** Where this app lives, for links that leave it. Vercel sets the domain by itself. */
export function siteUrl(): string {
  const domain = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return domain ? `https://${domain}` : `http://localhost:${process.env.PORT || 3000}`;
}
