import type { Media, Organization, Page, PageSection, SiteGlobals, Sermon } from "../payload";
import { sermonThumbnail } from "../payload";
import { buildGraph } from "./graph";

// The page's JSON-LD: one @graph with the organization, the website, this
// page (its schema.org type chosen in the CMS), its breadcrumb, and what the
// page shows: people (Person), a sermon (VideoObject), a sermon list
// (ItemList). Only facts the CMS holds are emitted; nothing is invented.

export interface Crumb { name: string; url: string }

const id = (base: string, name: string) => `${base}#${name}`;
const abs = (url: string, base: string) => new URL(url, base).toString();
const image = (media: Media | null | undefined, base: string) =>
  media?.url ? { "@type": "ImageObject", url: abs(media.url, base), width: media.width || undefined, height: media.height || undefined, caption: media.alt || undefined } : undefined;

export function organizationNode(site: SiteGlobals, base: string) {
  const org: Organization | null | undefined = site.organization;
  if (!org?.name) return undefined;
  const a = org.address;
  const address = a && (a.street || a.locality)
    ? { "@type": "PostalAddress", streetAddress: a.street, addressLocality: a.locality, addressRegion: a.region, postalCode: a.postalCode, addressCountry: a.country }
    : undefined;
  return {
    "@type": org.type || "Organization",
    "@id": id(base, "organization"),
    name: org.name,
    alternateName: org.alternateName,
    description: org.description,
    url: base,
    email: org.email,
    telephone: org.telephone,
    logo: image(site.brand.logo, base),
    image: image(site.brand.logo, base),
    address,
    // A venue the organization meets at, when it isn't the organization's own name.
    location: address && a?.name ? { "@type": "Place", name: a.name, address } : undefined,
    sameAs: (org.sameAs ?? []).map((entry) => entry.url).filter(Boolean),
  };
}

export function websiteNode(site: SiteGlobals, base: string, locale: string) {
  return {
    "@type": "WebSite",
    "@id": id(base, "website"),
    url: base,
    name: site.search?.siteName ?? site.organization?.name,
    inLanguage: locale,
    publisher: site.organization?.name ? { "@id": id(base, "organization") } : undefined,
  };
}

export function breadcrumbNode(canonical: string, crumbs: Crumb[]) {
  if (crumbs.length < 2) return undefined;
  return {
    "@type": "BreadcrumbList",
    "@id": `${canonical}#breadcrumb`,
    itemListElement: crumbs.map((crumb, index) => ({ "@type": "ListItem", position: index + 1, name: crumb.name, item: crumb.url })),
  };
}

interface PageNodeArgs {
  site: SiteGlobals;
  base: string;
  canonical: string;
  type: string;
  name: string;
  description: string;
  locale: string;
  image?: Media | null;
  crumbs: Crumb[];
  datePublished?: string;
  dateModified?: string;
  mainEntity?: string;
}

export function webPageNode(a: PageNodeArgs) {
  return {
    "@type": a.type || "WebPage",
    "@id": `${a.canonical}#webpage`,
    url: a.canonical,
    name: a.name,
    description: a.description,
    inLanguage: a.locale,
    isPartOf: { "@id": id(a.base, "website") },
    about: a.site.organization?.name && a.crumbs.length < 2 ? { "@id": id(a.base, "organization") } : undefined,
    primaryImageOfPage: image(a.image, a.base),
    breadcrumb: a.crumbs.length >= 2 ? { "@id": `${a.canonical}#breadcrumb` } : undefined,
    datePublished: a.datePublished,
    dateModified: a.dateModified,
    mainEntity: a.mainEntity ? { "@id": a.mainEntity } : undefined,
  };
}

const stripHtml = (html: string | null | undefined) => (html ? html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : undefined);

/** Person nodes for the people sections on a page, employed by the organization. */
export function peopleNodes(sections: PageSection[], site: SiteGlobals, base: string, canonical: string) {
  return sections
    .filter((section) => section.blockType === "people")
    .flatMap((section) => (section.people as { slug?: string; name: string; role?: string; bio_html?: string; photo?: Media; sameAs?: { url: string }[] }[]) ?? [])
    .map((person) => ({
      "@type": "Person",
      "@id": id(base, `person-${person.slug ?? person.name.toLowerCase().replace(/\W+/g, "-")}`),
      name: person.name,
      jobTitle: person.role,
      description: stripHtml(person.bio_html),
      image: image(person.photo, base),
      url: canonical,
      worksFor: site.organization?.name ? { "@id": id(base, "organization") } : undefined,
      sameAs: (person.sameAs ?? []).map((entry) => entry.url),
    }));
}

/** VideoObject for one sermon: its YouTube, Vimeo or uploaded video. */
export function sermonVideoNode(sermon: Sermon, site: SiteGlobals, base: string, canonical: string) {
  const thumb = sermonThumbnail(sermon);
  const v = sermon.video;
  const embedUrl = v.source === "youtube" && v.youtubeId ? `https://www.youtube.com/embed/${v.youtubeId}` : v.source === "vimeo" && v.vimeoId ? `https://player.vimeo.com/video/${v.vimeoId}` : undefined;
  const contentUrl = v.source === "upload" && v.file?.url ? abs(v.file.url, base) : undefined;
  if (!thumb || (!embedUrl && !contentUrl)) return undefined;
  return {
    "@type": "VideoObject",
    "@id": `${canonical}#video`,
    name: sermon.title,
    description: sermon.summary || sermon.meta?.description || sermon.title,
    thumbnailUrl: abs(thumb.url, base),
    uploadDate: sermon.preachedOn,
    embedUrl,
    contentUrl,
    url: v.source === "youtube" && v.youtubeId ? `https://www.youtube.com/watch?v=${v.youtubeId}` : canonical,
    inLanguage: undefined,
    publisher: site.organization?.name ? { "@id": id(base, "organization") } : undefined,
  };
}

/** ItemList of the sermons a list section shows, in order. */
export function sermonListNodes(sections: PageSection[], base: string, canonical: string) {
  return sections
    .filter((section) => section.blockType === "sermonList" && Array.isArray(section.items) && section.items.length)
    .map((section, index) => ({
      "@type": "ItemList",
      "@id": `${canonical}#sermons${index ? `-${index + 1}` : ""}`,
      name: (section.heading as string | undefined) ?? undefined,
      numberOfItems: (section.items as unknown[]).length,
      itemListElement: (section.items as { title: string; path: string }[]).map((item, position) => ({ "@type": "ListItem", position: position + 1, url: abs(item.path, base), name: item.title })),
    }));
}

export { buildGraph };
export type { Page };
