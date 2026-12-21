import type { PageSection, Sermon, SiteGlobals } from "./payload";
import { sermonThumbnail } from "./payload";

/** The sermon page's one section (sermonArticle in the components package), built from the sermon. */
export function sermonArticle(sermon: Sermon, site: SiteGlobals, locale: string): PageSection | null {
  const v = sermon.video;
  const thumb = sermonThumbnail(sermon);
  const video =
    v.source === "youtube" && v.youtubeId && thumb ? { kind: "youtube", id: v.youtubeId, thumbnailUrl: thumb.url }
    : v.source === "vimeo" && v.vimeoId && thumb ? { kind: "vimeo", id: v.vimeoId, thumbnailUrl: thumb.url }
    : v.source === "upload" && v.file?.url ? { kind: "file", url: v.file.url, posterUrl: thumb?.url ?? null }
    : null;
  if (!video) return null;
  return {
    blockType: "sermonArticle",
    title: sermon.title,
    preachedOn: sermon.preachedOn,
    locale,
    speaker: sermon.speaker ?? null,
    passage: sermon.passage ?? null,
    summary: sermon.summary ?? null,
    notes_html: sermon.notes_html ?? null,
    video,
    playLabel: site.sermonLabels?.play ?? "",
    backLabel: site.sermonLabels?.back ?? null,
    backHref: site.sermonLabels?.backHref ?? null,
  };
}
