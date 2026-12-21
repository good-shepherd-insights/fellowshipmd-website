import { cmsOrigin, type Media, type SiteGlobals, type Seo } from "./payload";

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

/** A share image with what og:image:* needs. */
export type ShareImage = Media & { type?: string };

// One lookup per document per build (and per server instance for on-demand pages).
const shareImages = new Map<string, Promise<ShareImage | null>>();

/**
 * The document's share image from the CMS's share-image plugin: its own
 * "Search and sharing" image, else the 1200x630 card drawn from it, else the
 * plugin's default. Null when the CMS has none or cannot be reached, so the
 * page falls back to its own image and then Site Globals -> Search.
 */
export function shareImageOf(collection: string, id: string | number, locale: string): Promise<ShareImage | null> {
  const key = `${collection}:${id}:${locale}`;
  if (!shareImages.has(key)) {
    shareImages.set(key, (async () => {
      try {
        const params = new URLSearchParams({ collection, id: String(id), locale });
        const res = await fetch(`${cmsOrigin}/api/og-image/resolve?${params}`, { signal: AbortSignal.timeout(20_000) });
        if (!res.ok) {
          if (res.status !== 404) console.warn(`Share image for ${collection} ${id}: ${res.status} ${res.statusText}`);
          return null;
        }
        const image = (await res.json()) as { url: string; alt: string; width: number; height: number; type: string };
        return { url: new URL(image.url, cmsOrigin).toString(), alt: image.alt, width: image.width, height: image.height, type: image.type };
      } catch (error) {
        console.warn(`Share image for ${collection} ${id}: ${(error as Error).message}`);
        return null;
      }
    })());
  }
  return shareImages.get(key)!;
}
