// Mirrors SiteGlobals / Pages from the Payload backend's generated
// payload-types.ts, narrowed to what the page consumes. getSiteGlobals
// fetches with depth=2 so curated component relationships resolve to their
// full documents (with nested media at full depth).

export interface Media {
  url: string;
  alt: string;
  width: number;
  height: number;
}

// A curated entry resolves (depth=2) to the full Components document;
// `sections` is the renderable content inside it.
export type CuratedComponent = {
  component: { id: string | number; sections?: PageSection[] | null } | string | number | null;
};

function curatedSections(entry: CuratedComponent): PageSection[] {
  const resolved = entry.component;
  if (!resolved || typeof resolved !== "object") return [];
  return resolved.sections ?? [];
}

export interface SiteGlobals {
  brand: { logo?: Media; logoAlt?: string; favicon?: Media };
  components: CuratedComponent[];
  // Shown under every post, in order.
  postComponents?: CuratedComponent[];
  // CMS copy for the post layout; {minutes} is filled in here.
  postLabels: { readTime: string; publishedOn: string; location: string; share: string; copyLink: string; linkCopied: string; latest: string; readMore: string };
}

export type PageSection = {
  blockType: string;
  [key: string]: unknown;
};

export type Page = {
  id: string | number;
  slug: string;
  title: string;
  metadata: { titleTemplate: string };
  sections: PageSection[];
  // Global component ids (SiteGlobals.components[].component.id) to hide
  // on this page only — everything else there still renders.
  hiddenGlobalComponents?: (string | number)[];
};

// Mirrors Posts (CMS src/collections/Posts.ts). content_html is the body as
// HTML, rendered by the CMS (lexicalHTMLField) with absolute media URLs and
// unprefixed internal links.
export type Post = {
  id: string | number;
  slug: string;
  title: string;
  excerpt: string;
  location?: string | null;
  publishedAt: string;
  category: { title: string } | string | number;
  heroImage: Media;
  content_html: string;
  metadata: { titleTemplate: string };
  headHtml?: string | null;
};

function requiredEnv(name: string): string {
  const value = (import.meta.env as Record<string, string | undefined>)[name] ?? process.env[name];
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) throw new Error(`Missing required environment variable: ${name}`);
  return trimmed;
}

function requiredOrigin(name: string): string {
  const value = requiredEnv(name);
  const url = new URL(value);
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`${name} must be an origin without a path, query, or hash`);
  }
  return url.origin;
}

export const cmsOrigin = requiredOrigin("CMS_ORIGIN");
export const globalSlug = requiredEnv("SITE_GLOBAL_SLUG");
export const PAGE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function absolutizeSiteChromeUrls(page: SiteGlobals): SiteGlobals {
  // Payload returns media `url` as a path relative to its own origin. Both
  // fields are required in the CMS schema but may still be briefly unset
  // (e.g. a freshly-created SiteGlobals doc before an editor has published
  // brand assets) - degrade gracefully instead of crashing every page.
  if (page.brand?.logo?.url) {
    page.brand.logo.url = new URL(page.brand.logo.url, cmsOrigin).toString();
  }
  if (page.brand?.favicon?.url) {
    page.brand.favicon.url = new URL(page.brand.favicon.url, cmsOrigin).toString();
  }
  for (const entry of [...(page.components ?? []), ...(page.postComponents ?? [])]) {
    for (const section of curatedSections(entry)) {
      absolutizeMediaUrls(section);
    }
  }
  return page;
}

export async function getSiteGlobals(locale: string): Promise<SiteGlobals> {
  const res = await fetch(
    `${cmsOrigin}/api/globals/${globalSlug}?depth=2&locale=${locale}`,
  );

  if (!res.ok) {
    throw new Error(
      `Failed to fetch "${globalSlug}" (locale "${locale}") from Payload: ${res.status} ${res.statusText}`,
    );
  }

  const site = await res.json() as SiteGlobals;
  // Anonymous reads only return published content: a never-published site
  // global comes back empty. Say so instead of failing later in rendering.
  if (!Array.isArray(site.components)) {
    throw new Error(`Site global "${globalSlug}" (locale "${locale}") has no published version. Publish it in the CMS.`);
  }
  return absolutizeSiteChromeUrls(site);
}

function absolutizePageMediaUrls(page: Page): Page {
  for (const section of page.sections) {
    absolutizeMediaUrls(section);
  }
  return page;
}

// Walks an arbitrary block payload and absolutizes every Media-shaped value
// ({ url, alt, width, height }) found at any depth — sections are
// tenant-defined, so no per-blockType knowledge exists here.
function absolutizeMediaUrls(value: unknown): void {
  if (Array.isArray(value)) {
    for (const entry of value) absolutizeMediaUrls(entry);
    return;
  }
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  if (hasMedia(record)) {
    record.url = new URL(record.url, cmsOrigin).toString();
    return;
  }
  for (const child of Object.values(record)) {
    if (child && typeof child === "object") absolutizeMediaUrls(child);
  }
}

const hasText = (value: unknown) => typeof value === "string" && value.trim().length > 0;
const hasMedia = (value: unknown): value is Media => {
  if (!value || typeof value !== "object") return false;
  const media = value as Partial<Media>;
  return hasText(media.url) && typeof media.url === "string" && !media.url.startsWith("http") && typeof media.width === "number" && typeof media.height === "number";
};

function isCompletePage(page: Page): boolean {
  if ((typeof page.id !== "string" && typeof page.id !== "number") || !hasText(page.slug) || !hasText(page.title)) return false;
  if (!page.metadata || page.metadata.titleTemplate !== "{title}") return false;
  const sections = page.sections;
  if (!Array.isArray(sections) || sections.length === 0) return false;
  return sections.every((section) => Boolean(section && hasText(section.blockType)));
}

function hasLocalizedPageData(page: Page): boolean {
  return hasText(page.title) || [page.metadata?.titleTemplate].some(hasText);
}

async function fetchPages(locale: string, slug?: string): Promise<Page[]> {
  if (!PAGE_SLUG_PATTERN.test(locale)) return [];

  const params = new URLSearchParams({ depth: "1", locale, "fallback-locale": "none", limit: "1000" });
  if (slug) params.set("where[slug][equals]", slug);
  const res = await fetch(`${cmsOrigin}/api/pages?${params}`);
  if (!res.ok) throw new Error(`Failed to fetch Pages (locale "${locale}"): ${res.status} ${res.statusText}`);
  const data = await res.json() as { docs?: Page[] };
  const translatedPages = (data.docs ?? []).filter((page) => {
    if (!hasLocalizedPageData(page)) return false;
    if (!hasText(page.title)) throw new Error(`Published Page "${page.slug}" is missing its title for locale "${locale}".`);
    return true;
  });
  for (const page of translatedPages) {
    if (!isCompletePage(page)) {
      throw new Error(`Published Page "${page.slug}" is incomplete for locale "${locale}".`);
    }
  }
  return translatedPages.map(absolutizePageMediaUrls);
}

// Posts grow without limit, so every page of results is read. Like Pages, a
// post only exists in a locale once it has a title there (no fallback).
async function fetchPosts(locale: string): Promise<Post[]> {
  if (!PAGE_SLUG_PATTERN.test(locale)) return [];

  const posts: Post[] = [];
  for (let page = 1; ; page++) {
    const params = new URLSearchParams({ depth: "1", locale, "fallback-locale": "none", limit: "100", page: String(page), sort: "-publishedAt" });
    const res = await fetch(`${cmsOrigin}/api/posts?${params}`);
    if (!res.ok) throw new Error(`Failed to fetch Posts (locale "${locale}"): ${res.status} ${res.statusText}`);
    const data = await res.json() as { docs?: Post[]; hasNextPage?: boolean };
    for (const post of data.docs ?? []) {
      // Untranslated in this locale until it has both a title and a slug here.
      if (!hasText(post.title) || !hasText(post.slug)) continue;
      if (!hasText(post.content_html) || !hasText(post.heroImage?.url) || typeof post.category !== "object") {
        throw new Error(`Published Post "${post.slug}" is incomplete for locale "${locale}".`);
      }
      absolutizeMediaUrls(post);
      posts.push(post);
    }
    if (!data.hasNextPage) return posts;
  }
}

// One fetch per locale per build: every post page reads all posts (Latest
// News, its URLs in other languages). The dev server lives across CMS edits,
// so it always fetches fresh.
const postsByLocale = new Map<string, Promise<Post[]>>();
export function getPosts(locale: string): Promise<Post[]> {
  if (import.meta.env.DEV) return fetchPosts(locale);
  if (!postsByLocale.has(locale)) postsByLocale.set(locale, fetchPosts(locale));
  return postsByLocale.get(locale)!;
}

export async function getPages(locale: string): Promise<Page[]> {
  return fetchPages(locale);
}

export async function getPage(slug: string, locale: string): Promise<Page | null> {
  if (!PAGE_SLUG_PATTERN.test(locale) || !PAGE_SLUG_PATTERN.test(slug) || slug.length > 80) return null;
  return (await fetchPages(locale, slug))[0] ?? null;
}

// Preview only (src/pages/preview.astro): reads the latest draft of one page or
// post by slug, plus the draft site global (with its global components), with
// the editor's login token that the CMS put in the preview URL. Reports why it
// failed so the editor sees a clear message.
export type PreviewResult =
  | { ok: true; collection: "pages"; locale: string; doc: Page; site: SiteGlobals }
  | { ok: true; collection: "posts"; locale: string; doc: Post; site: SiteGlobals }
  | { ok: false; reason: "expired" | "unavailable" };

export async function getPreview(collection: string | null, slug: string | null, locale: string | null, token: string | null): Promise<PreviewResult> {
  if ((collection !== "pages" && collection !== "posts") || !slug || !locale || !token) return { ok: false, reason: "expired" };
  const headers = { Authorization: `JWT ${token}` };
  const query = (depth: string) => new URLSearchParams({ draft: "true", depth, locale, "fallback-locale": "none" });
  try {
    // Payload treats an expired or invalid token as anonymous instead of
    // rejecting it, which would silently show published content. Check it first.
    const meRes = await fetch(`${cmsOrigin}/api/users/me`, { headers });
    if (!meRes.ok) return { ok: false, reason: "unavailable" };
    const me = await meRes.json() as { user?: unknown };
    if (!me.user) return { ok: false, reason: "expired" };
    const [docRes, siteRes] = await Promise.all([
      fetch(`${cmsOrigin}/api/${collection}?${query("1")}&${new URLSearchParams({ "where[slug][equals]": slug, limit: "1" })}`, { headers }),
      fetch(`${cmsOrigin}/api/globals/${globalSlug}?${query("2")}`, { headers }),
    ]);
    if ([docRes.status, siteRes.status].some((status) => status === 401 || status === 403)) return { ok: false, reason: "expired" };
    if (!docRes.ok || !siteRes.ok) return { ok: false, reason: "unavailable" };
    const doc = ((await docRes.json()) as { docs?: (Page | Post)[] }).docs?.[0];
    if (!doc) return { ok: false, reason: "unavailable" };
    absolutizeMediaUrls(doc);
    const site = absolutizeSiteChromeUrls(await siteRes.json());
    return collection === "pages"
      ? { ok: true, collection, locale, doc: doc as Page, site }
      : { ok: true, collection, locale, doc: doc as Post, site };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
