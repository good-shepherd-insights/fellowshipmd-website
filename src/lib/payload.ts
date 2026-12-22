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

export interface PostalAddress { name?: string | null; street?: string | null; locality?: string | null; region?: string | null; postalCode?: string | null; country?: string | null }
export interface Organization {
  name: string;
  alternateName?: string | null;
  type: string;
  description?: string | null;
  email?: string | null;
  telephone?: string | null;
  address?: PostalAddress | null;
  sameAs?: { url: string }[] | null;
}
export interface SiteGlobals {
  brand: { logo?: Media; logoAlt?: string; favicon?: Media };
  organization?: Organization | null;
  search?: { siteName?: string | null; titleSeparator?: string | null; defaultImage?: Media | null; noindex?: boolean | null } | null;
  layout?: { designWidth?: number | null; scaleFrom?: number | null } | null;
  sermonLabels?: { description?: string | null; play?: string | null; back?: string | null; backHref?: string | null; listTitle?: string | null } | null;
  eventLabels?: { back?: string | null; backHref?: string | null; listTitle?: string | null; next?: string | null; when?: string | null; where?: string | null; add?: string | null; directions?: string | null; after?: string | null; rangeWord?: string | null; zone?: string | null } | null;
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

/** Search and sharing fields (CMS src/fields/seo.ts), on every page type. */
export interface Seo {
  meta?: { title?: string | null; description?: string | null; image?: Media | string | number | null } | null;
  pageType?: string | null;
  noindex?: boolean | null;
  updatedAt?: string;
  createdAt?: string;
}

export type Page = Seo & {
  id: string | number;
  slug: string;
  title: string;
  metadata: { titleTemplate: string };
  sections: PageSection[];
  // Pages → Fluid layout: never scaled down to fit (Site Globals → Layout).
  fluid?: boolean | null;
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
/** The church's time zone (IANA, e.g. America/New_York): what "today" means on the events pages. */
export const eventsTimeZone = () => requiredEnv("EVENTS_TIME_ZONE");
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
  absolutizeMediaUrls(page.search);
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
  // Images carry width and height; videos and other files carry a filename instead.
  return hasText(media.url) && typeof media.url === "string" && !media.url.startsWith("http") && ((typeof media.width === "number" && typeof media.height === "number") || hasText((value as { filename?: unknown }).filename));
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

  // depth 2: sections' picked entries (people) arrive with their own media.
  const params = new URLSearchParams({ depth: "2", locale, "fallback-locale": "none", limit: "1000" });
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

// Sermons (payload-plugin-sermons): published only, newest first.
export type Sermon = Seo & {
  id: string | number;
  title: string;
  slug: string;
  path: string;
  preachedOn: string;
  video: { source: "youtube" | "vimeo" | "upload"; youtubeId?: string | null; vimeoId?: string | null; file?: Media | null };
  thumbnail?: Media | null;
  summary?: string | null;
  speaker?: string | null;
  passage?: string | null;
  notes_html?: string | null;
};

async function fetchSermons(locale: string): Promise<Sermon[]> {
  const sermons: Sermon[] = [];
  for (let page = 1; ; page++) {
    const params = new URLSearchParams({ depth: "1", locale, limit: "100", page: String(page), sort: "-preachedOn" });
    const res = await fetch(`${cmsOrigin}/api/sermons?${params}`);
    if (res.status === 404) return sermons;
    if (!res.ok) throw new Error(`Failed to fetch Sermons (locale "${locale}"): ${res.status} ${res.statusText}`);
    const data = await res.json() as { docs?: Sermon[]; hasNextPage?: boolean };
    for (const sermon of data.docs ?? []) {
      if (!hasText(sermon.title) || !hasText(sermon.slug)) continue;
      absolutizeMediaUrls(sermon);
      if (!sermon.thumbnail?.url && sermon.video.source === "youtube" && sermon.video.youtubeId) sermon.thumbnail = await youtubeFrame(sermon.video.youtubeId);
      sermons.push(sermon);
    }
    if (!data.hasNextPage) return sermons;
  }
}
const sermonsByLocale = new Map<string, Promise<Sermon[]>>();
export function getSermons(locale: string): Promise<Sermon[]> {
  if (import.meta.env.DEV) return fetchSermons(locale);
  if (!sermonsByLocale.has(locale)) sermonsByLocale.set(locale, fetchSermons(locale));
  return sermonsByLocale.get(locale)!;
}

/**
 * A still from the YouTube video itself, about a quarter of the way in: the
 * channel's own thumbnail (hqdefault) is its logo. HD when YouTube has made one.
 */
async function youtubeFrame(id: string): Promise<Media> {
  const hd = `https://i.ytimg.com/vi/${id}/maxres1.jpg`;
  const ok = await fetch(hd, { method: "HEAD" }).then((res) => res.ok, () => false);
  return ok ? { url: hd, alt: "", width: 1280, height: 720 } : { url: `https://i.ytimg.com/vi/${id}/hq1.jpg`, alt: "", width: 480, height: 360 };
}

/** A sermon's picture: its own thumbnail, else a still from its YouTube video. */
export function sermonThumbnail(sermon: Sermon): { url: string; alt: string; width: number; height: number } | null {
  if (sermon.thumbnail?.url) return { url: sermon.thumbnail.url, alt: sermon.thumbnail.alt, width: sermon.thumbnail.width, height: sermon.thumbnail.height };
  if (sermon.video.source === "youtube" && sermon.video.youtubeId) return { url: `https://i.ytimg.com/vi/${sermon.video.youtubeId}/hq1.jpg`, alt: "", width: 480, height: 360 };
  return null;
}

/** Fills each Latest sermons section, and each quote set to show the latest sermon, with published sermons (the CMS stores only their settings). */
export function withSermons<T extends { sections: PageSection[] }>(page: T, sermons: Sermon[], locale: string): T {
  const fills = (section: PageSection) => section.blockType === "sermonList" || (section.blockType === "quote" && Boolean(section.latestSermon));
  if (!page.sections.some(fills)) return page;
  const card = (sermon: Sermon) => {
    const thumb = sermonThumbnail(sermon);
    return thumb ? [{ title: sermon.title, path: sermon.path, preachedOn: sermon.preachedOn, speaker: sermon.speaker ?? null, thumbnailUrl: thumb.url, thumbnailAlt: thumb.alt }] : [];
  };
  return {
    ...page,
    sections: page.sections.map((section) =>
      !fills(section)
        ? section
        : section.blockType === "sermonList"
          ? { ...section, locale, items: sermons.slice(0, Number(section.limit) || sermons.length).flatMap(card) }
          : { ...section, locale, sermon: sermons.flatMap(card)[0] ?? null },
    ),
  };
}

// Events (payload-plugin-events): published only.
export interface EventLocation { name: string; kind: "inPerson" | "online"; address?: string | null; url?: string | null }
export type EventDoc = Seo & {
  id: string | number;
  title: string;
  slug: string;
  path: string;
  repeatSummary?: string | null;
  summary?: string | null;
  description_html?: string | null;
  image?: Media | null;
  location?: EventLocation | string | null;
  featured?: boolean | null;
  cancelled?: boolean | null;
};
export interface Occurrence { id: string; date: string; start: string; end: string; allDay: boolean; timeZone: string; event: EventDoc }

/** Every occurrence from..to (YYYY-MM-DD) of the published events, by start. */
export async function getOccurrences(from: string, to: string): Promise<Occurrence[]> {
  const res = await fetch(`${cmsOrigin}/api/events/occurrences?${new URLSearchParams({ from, to, limit: "2000" })}`);
  if (!res.ok) throw new Error(`Failed to fetch event occurrences: ${res.status} ${res.statusText}`);
  const list = ((await res.json()) as { occurrences: Occurrence[] }).occurrences;
  for (const o of list) absolutizeMediaUrls(o.event);
  return list;
}

export async function getEvent(slug: string, locale: string): Promise<EventDoc | null> {
  if (!PAGE_SLUG_PATTERN.test(slug) || !PAGE_SLUG_PATTERN.test(locale)) return null;
  const res = await fetch(`${cmsOrigin}/api/events?${new URLSearchParams({ "where[slug][equals]": slug, depth: "1", limit: "1", locale })}`);
  if (!res.ok) throw new Error(`Failed to fetch event "${slug}": ${res.status} ${res.statusText}`);
  const doc = ((await res.json()) as { docs?: EventDoc[] }).docs?.[0] ?? null;
  if (doc) absolutizeMediaUrls(doc);
  return doc;
}

export interface Redirect { from: string; to: string }
export async function getRedirects(): Promise<Redirect[]> {
  const res = await fetch(`${cmsOrigin}/api/redirects?limit=1000&depth=0`);
  if (!res.ok) throw new Error(`Failed to fetch Redirects: ${res.status} ${res.statusText}`);
  return ((await res.json()) as { docs?: Redirect[] }).docs ?? [];
}

// Preview only (src/pages/preview.astro): reads the latest draft of one page or
// post by slug, plus the draft site global (with its global components), with
// the editor's login token that the CMS put in the preview URL. Reports why it
// failed so the editor sees a clear message.
export type PreviewResult =
  | { ok: true; collection: "pages"; locale: string; doc: Page; site: SiteGlobals }
  | { ok: true; collection: "posts"; locale: string; doc: Post; site: SiteGlobals }
  | { ok: true; collection: "sermons"; locale: string; doc: Sermon; site: SiteGlobals }
  | { ok: true; collection: "events"; locale: string; doc: EventDoc; site: SiteGlobals }
  | { ok: false; reason: "expired" | "unavailable" };

export async function getPreview(collection: string | null, slug: string | null, locale: string | null, token: string | null): Promise<PreviewResult> {
  if ((collection !== "pages" && collection !== "posts" && collection !== "sermons" && collection !== "events") || !slug || !locale || !token) return { ok: false, reason: "expired" };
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
      fetch(`${cmsOrigin}/api/${collection}?${query(collection === "pages" ? "2" : "1")}&${new URLSearchParams({ "where[slug][equals]": slug, limit: "1" })}`, { headers }),
      fetch(`${cmsOrigin}/api/globals/${globalSlug}?${query("2")}`, { headers }),
    ]);
    if ([docRes.status, siteRes.status].some((status) => status === 401 || status === 403)) return { ok: false, reason: "expired" };
    if (!docRes.ok || !siteRes.ok) return { ok: false, reason: "unavailable" };
    const doc = ((await docRes.json()) as { docs?: (Page | Post | Sermon | EventDoc)[] }).docs?.[0];
    if (!doc) return { ok: false, reason: "unavailable" };
    absolutizeMediaUrls(doc);
    const site = absolutizeSiteChromeUrls(await siteRes.json());
    if (collection === "pages") return { ok: true, collection, locale, doc: doc as Page, site };
    if (collection === "sermons") return { ok: true, collection, locale, doc: doc as unknown as Sermon, site };
    if (collection === "events") return { ok: true, collection, locale, doc: doc as unknown as EventDoc, site };
    return { ok: true, collection, locale, doc: doc as Post, site };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
