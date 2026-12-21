import { getSiteGlobals } from "../lib/payload";
import { i18n } from "astro:config/client";

// Allowed for every crawler, unless the whole site is hidden (Site Globals → Search).
export async function GET({ site }: { site: URL | undefined }) {
  if (!site) {
    throw new Error("Astro's configured site origin is missing; cannot generate robots.txt without it.");
  }
  if (!i18n) throw new Error("astro:config/client has no i18n config.");
  const hidden = Boolean((await getSiteGlobals(i18n.defaultLocale)).search?.noindex);
  const sitemapURL = new URL("sitemap-index.xml", site);
  const robots = `User-agent: *
${hidden ? "Disallow: /" : "Allow: /"}

Sitemap: ${sitemapURL}
`;

  return new Response(robots, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
