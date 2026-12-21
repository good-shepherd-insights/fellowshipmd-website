import type { Media, SiteGlobals, Seo } from "./payload";

// Title, description and share image of a page type, from its SEO fields,
// with the site's defaults (Site Globals → Search) where a field is empty.

/** The page's own search title, else "<title><separator><site name>", or the title alone when that would pass 60 characters (search results cut it). */
export function pageTitle(doc: Seo & { title: string }, site: SiteGlobals): string {
  const own = doc.meta?.title?.trim();
  if (own) return own;
  const name = site.search?.siteName?.trim();
  const full = `${doc.title}${site.search?.titleSeparator ?? " — "}${name}`;
  return name && name !== doc.title && full.length <= 60 ? full : doc.title;
}

export function pageDescription(doc: Seo & { title: string }, fallback?: string | null): string {
  return doc.meta?.description?.trim() || fallback?.trim() || doc.title;
}

export function pageImage(doc: Seo): Media | null {
  const image = doc.meta?.image;
  return image && typeof image === "object" && image.url ? image : null;
}
