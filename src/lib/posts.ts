import { localizeHtml } from "./links";
import { getLocales } from "./locales";
import { getPosts, type Media, type Post, type SiteGlobals } from "./payload";

// Every post renders the same layout: a postArticle section, then
// SiteGlobals.postComponents, then a postLatest section. The brand's
// components package registers both block types for rendering only (not as
// CMS blocks); their shapes are below.
export type PostArticleSection = {
  blockType: "postArticle";
  title: string;
  excerpt: string;
  location: string;
  locationLabel: string;
  category: string;
  publishedLabel: string;
  publishedDate: string;
  readTime: string;
  heroImage: Media;
  shareLabel: string;
  copyLinkLabel: string;
  linkCopiedLabel: string;
  shareUrl: string;
  html: string;
};

export type PostLatestSection = {
  blockType: "postLatest";
  heading: string;
  readMoreLabel: string;
  posts: { title: string; href: string; category: string; image: Media }[];
};

// Internal post links, stored unprefixed like every other link.
export const postHref = (slug: string) => `/news/${encodeURIComponent(slug)}`;

const categoryTitle = (post: Post) => (typeof post.category === "object" ? post.category.title : "");

// Intl.Segmenter finds words in every language, including ones written without spaces.
const WORDS_PER_MINUTE = 200;
function readMinutes(html: string, locale: string) {
  let words = 0;
  for (const segment of new Intl.Segmenter(locale, { granularity: "word" }).segment(html.replace(/<[^>]*>/g, " "))) {
    if (segment.isWordLike) words++;
  }
  return Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));
}

const LATEST_COUNT = 3;

export function postArticle(post: Post, labels: SiteGlobals["postLabels"], locale: string, defaultLocale: string, shareUrl: string): PostArticleSection {
  return {
    blockType: "postArticle",
    title: post.title,
    excerpt: post.excerpt,
    location: post.location ?? "",
    locationLabel: labels.location,
    category: categoryTitle(post),
    publishedLabel: labels.publishedOn,
    publishedDate: new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(new Date(post.publishedAt)),
    readTime: labels.readTime.replace("{minutes}", String(readMinutes(post.content_html, locale))),
    heroImage: post.heroImage,
    shareLabel: labels.share,
    copyLinkLabel: labels.copyLink,
    linkCopiedLabel: labels.linkCopied,
    shareUrl,
    html: localizeHtml(post.content_html, locale, defaultLocale),
  };
}

// The newest other posts in this locale; `posts` is already newest first and
// holds only posts translated into this locale.
export function postLatest(post: Post, posts: Post[], labels: SiteGlobals["postLabels"]): PostLatestSection | null {
  const others = posts.filter((other) => other.id !== post.id).slice(0, LATEST_COUNT);
  if (!others.length) return null;
  return {
    blockType: "postLatest",
    heading: labels.latest,
    readMoreLabel: labels.readMore,
    posts: others.map((other) => ({ title: other.title, href: postHref(other.slug), category: categoryTitle(other), image: other.heroImage })),
  };
}

// This post's unprefixed path in every locale it is translated into; its slug
// differs per locale, so the language menu and hreflang can't reuse this path.
export async function postPaths(post: Post) {
  const paths = [];
  for (const { code } of await getLocales()) {
    const match = (await getPosts(code)).find((other) => other.id === post.id);
    if (match) paths.push({ locale: code, path: postHref(match.slug) });
  }
  return paths;
}
