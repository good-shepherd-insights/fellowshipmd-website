import { ready, isLivePreviewEvent, mergeData, type CollectionPopulationRequestHandler } from "@payloadcms/live-preview";
import type { SiteGlobals, Page, Post, Sermon, EventDoc } from "./payload";
import { localizeHref, localizeHtml } from "./links";
import { htmlToLexical, isRoundTrippable, lexicalRoot, lexicalToHtml } from "./rich-text-edit";

// Frontend half of the click-to-edit bridge (see the CMS repo's src/admin/InlinePreviewBridge.tsx
// for the admin-side half). Only ever runs when this page is embedded inside
// Payload's own Live Preview iframe/popup — a normal site visit never reaches
// this code path.
//
// Two independent things happen here, both driven by data attributes:
//  - `data-inline-edit="a.b.c"` elements: editable text, two-way. Typing goes
//    into the admin's form for the open document (as if typed in its
//    sidebar); the admin saves it (Save draft / Publish / autosave).
//  - `data-inline-image="a.b.c"` elements (an <img> or an element with a
//    background photo): clicking opens the CMS media picker for that image
//    field; the new image shows here once picked.
//  - `data-live-sync="a.b.c"` elements: read-only, one-way (admin -> page).
//    `-html` variants set the element's HTML (a post's rendered body).
//  - Paths starting `doc.` read the previewed document itself (a post's own
//    fields).

type JSONValue = unknown;

function getPath(obj: JSONValue, path: string): JSONValue {
  return path
    .split(".")
    .reduce<JSONValue>(
      (acc, key) =>
        acc && typeof acc === "object" ? (acc as Record<string, JSONValue>)[key] : undefined,
      obj,
    );
}

interface InlinePreviewOptions {
  serverURL: string;
  initialData: SiteGlobals | Page | Post | Sermon | EventDoc;
  locale: string;
  defaultLocale: string;
  globalSlug: string;
  collection?: "globals" | "pages" | "posts" | "sermons" | "events";
  initialGlobalData?: SiteGlobals;
}

export function initInlinePreview({ serverURL, initialData, locale, defaultLocale, globalSlug, collection = "globals", initialGlobalData }: InlinePreviewOptions) {
  const embedded = window.parent !== window || Boolean(window.opener);
  if (!embedded) return;

  let resolvedServerURL = serverURL;
  try {
    if (document.referrer) resolvedServerURL = new URL(document.referrer).origin;
  } catch {
    resolvedServerURL = serverURL;
  }

  // Fixed UI chrome, not CMS content: tells the editor when the preview stops working.
  const showPreviewError = (message: string) => {
    let bar = document.querySelector<HTMLElement>("[data-preview-error]");
    if (!bar) {
      bar = document.createElement("div");
      bar.dataset.previewError = "";
      bar.setAttribute("role", "alert");
      Object.assign(bar.style, { position: "fixed", inset: "0 0 auto 0", zIndex: "2147483647", padding: "12px 16px", background: "#b00020", color: "#fff", font: "600 14px/1.4 system-ui" });
      document.body.prepend(bar);
    }
    bar.textContent = message;
  };
  const EXPIRED = "Your CMS session has expired. The preview is no longer updating. Reload it in the CMS.";

  // The editor's token, handed over by the CMS admin (InlinePreviewBridge).
  // This page is on another domain, so the CMS session cookie is never sent;
  // every CMS call authenticates with this header instead. Only accepted from
  // the parent window at the CMS origin, and kept in memory only.
  let token: string | undefined;
  let gotFirstToken!: () => void;
  const firstToken = new Promise<void>((resolve) => (gotFirstToken = resolve));
  const authHeaders = async () => {
    await firstToken;
    return { Authorization: `JWT ${token}` };
  };
  const handleAuth = (event: MessageEvent<{ type?: string; token?: string }>) => {
    const parentWindow = window.parent !== window ? window.parent : window.opener;
    if (event.source !== parentWindow || event.origin !== resolvedServerURL) return;
    if (event.data?.type !== "payload-preview-auth" || typeof event.data.token !== "string") return;
    token = event.data.token;
    gotFirstToken();
  };
  window.addEventListener("message", handleAuth);
  // mergeData's default request handler relies on the cookie; send the header instead.
  const requestHandler: CollectionPopulationRequestHandler = async ({ apiPath, data, endpoint, serverURL: base }) => {
    const res = await fetch(`${base}${apiPath}/${endpoint}`, {
      method: "POST",
      headers: { ...(await authHeaders()), "Content-Type": "application/json", "X-Payload-HTTP-Method-Override": "GET" },
      body: JSON.stringify(data),
    });
    if (res.status === 401 || res.status === 403) showPreviewError(EXPIRED);
    return res;
  };

  let liveData: SiteGlobals | Page | Post | Sermon | EventDoc = initialData;
  let globalData = initialGlobalData;
  const editTimers = new Map<string, number>();
  // Sections belong to the page; components resolve against the site global's data.
  const globalFor = (path: string) => (path.startsWith("sections.") ? liveData : globalData ?? liveData);
  // Component-owned edit paths are authored as
  // components.N.component.M.<field> (N = curation row, M = section index in
  // the resolved document). The depth-resolved global data stores the
  // document's sections at components.N.component.sections.M, so the path is
  // rewritten to match the data for reads and saves.
  // Post components (postComponents.N.component.M) are curated the same way.
  const unwrapComponentPath = (path: string) => path.replace(/^(components|postComponents)\.(\d+)\.component\.(\d+)\./, "$1.$2.component.sections.$3.");
  const getLiveValue = (path: string) => (path.startsWith("doc.") ? getPath(liveData, path.slice(4)) : getPath(globalFor(path), unwrapComponentPath(path)));

  const patchDOM = () => {
    document.querySelectorAll<HTMLElement>("[data-inline-edit]").forEach((el) => {
      if (el === document.activeElement) return;
      const path = el.dataset.inlineEdit!;
      const value = getLiveValue(path);
      if (typeof value === "string" && el.textContent !== value) el.textContent = value;
    });

    document.querySelectorAll<HTMLElement>("[data-live-sync]").forEach((el) => {
      const value = getLiveValue(el.dataset.liveSync!);
      if (typeof value === "string" && el.textContent !== value) el.textContent = value;
    });

    document.querySelectorAll<HTMLElement>("[data-live-sync-html]").forEach((el) => {
      const value = getLiveValue(el.dataset.liveSyncHtml!);
      if (typeof value === "string") el.innerHTML = localizeHtml(value, locale, defaultLocale);
    });

    // Rich text edited in the CMS form arrives as Lexical (its HTML is computed on save): draw it again here.
    document.querySelectorAll<HTMLElement>("[data-rich-text]").forEach((el) => {
      if (el === document.activeElement) return;
      const root = lexicalRoot(getLiveValue(el.dataset.richText!));
      if (!root || !isRoundTrippable(root)) return;
      const html = localizeHtml(lexicalToHtml(root), locale, defaultLocale);
      if (el.innerHTML !== html) el.innerHTML = html;
    });

    document.querySelectorAll<HTMLElement>("[data-inline-image]").forEach((el) => {
      const value = getLiveValue(`${el.dataset.inlineImage}.url`);
      if (typeof value !== "string") return;
      const url = new URL(value, resolvedServerURL).toString();
      if (el instanceof HTMLImageElement) {
        if (el.src !== url) el.src = url;
      } else {
        el.style.backgroundImage = `url(${url})`;
      }
    });

    document.querySelectorAll<HTMLElement>("[data-live-sync-bg]").forEach((el) => {
      const value = getLiveValue(el.dataset.liveSyncBg!);
      // Payload returns media `url` relative to its own origin — must not
      // resolve against this page's origin (same bug class as the
      // server-side fetch in lib/payload.ts, here on the client instead).
      if (typeof value === "string") {
        el.style.backgroundImage = `url(${new URL(value, resolvedServerURL)})`;
      }
    });

    document.querySelectorAll<HTMLImageElement>("[data-live-sync-src]").forEach((el) => {
      const value = getLiveValue(el.dataset.liveSyncSrc!);
      if (typeof value === "string") {
        el.src = new URL(value, resolvedServerURL).toString();
      }
    });

    document.querySelectorAll<HTMLElement>("[data-live-sync-alt]").forEach((el) => {
      const value = getLiveValue(el.dataset.liveSyncAlt!);
      if (typeof value === "string") {
        if (el instanceof HTMLImageElement) el.alt = value;
        else el.setAttribute("aria-label", value);
      }
    });

    document.querySelectorAll<HTMLAnchorElement>("[data-live-sync-href]").forEach((el) => {
      const value = getLiveValue(el.dataset.liveSyncHref!);
      if (typeof value === "string") el.href = localizeHref(value, locale, defaultLocale);
    });
  };

  // @payloadcms/live-preview's subscribe()/handleMessage() share ONE
  // module-level cache (_payloadLivePreview.previousData) across every
  // subscribe() call on the page, and each subscribe() call resets it. Two
  // simultaneous subscriptions here (page + global) clobbered each other's
  // cache, so a page-edit broadcast could get merged against stale global
  // data with no `.id`.
  // Fixed by driving the merge manually with the package's stateless pieces
  // (isLivePreviewEvent, mergeData) against our own two local caches
  // (liveData, globalData) instead of the package's shared one.
  const handleLivePreviewData = async (event: MessageEvent) => {
    if (!isLivePreviewEvent(event, resolvedServerURL)) return;
    const { collectionSlug, globalSlug: incomingGlobalSlug, data } = event.data as {
      collectionSlug?: string;
      globalSlug?: string;
      data?: unknown;
    };

    if (collection !== "globals" && collectionSlug === collection) {
      liveData = await mergeData({ serverURL: resolvedServerURL, collectionSlug, depth: 2, incomingData: data as Partial<typeof liveData>, initialData: liveData, locale, requestHandler });
      patchDOM();
    }

    if (globalData && incomingGlobalSlug === globalSlug) {
      globalData = await mergeData({ serverURL: resolvedServerURL, globalSlug: incomingGlobalSlug, depth: 1, incomingData: data as Partial<SiteGlobals>, initialData: globalData, locale, requestHandler });
      patchDOM();
    }
  };

  window.addEventListener("message", handleLivePreviewData);

  const handlePayloadPreview = (event: MessageEvent<{ type?: string; collectionSlug?: string; data?: SiteGlobals | Page | Post; globalSlug?: string }>) => {
    const parentWindow = window.parent !== window ? window.parent : window.opener;
    if (event.source !== parentWindow || event.data?.type !== "payload-live-preview" || !event.data.data) return;
    if (collection !== "globals" && event.data.collectionSlug === collection) {
      liveData = event.data.data;
      patchDOM();
    }
    if (collection === "globals" && event.data.globalSlug === globalSlug) {
      liveData = event.data.data;
      patchDOM();
    }
  };
  window.addEventListener("message", handlePayloadPreview);

  // Only fields of the document open in the admin are editable, and an edit
  // goes into that document's admin form (exactly like its sidebar): a page's
  // sections, or a post's own fields (doc.*, which are the post's top-level
  // fields in the form). Global-component text and computed sections belong
  // to other documents or none, and are not editable here.
  const formPath = (path: string) => {
    if (collection === "pages" && path.startsWith("sections.")) return path;
    if ((collection === "posts" || collection === "sermons" || collection === "events") && path.startsWith("doc.")) return path.slice(4);
    return null;
  };
  const sendToForm = (message: { type: string; path: string; value?: unknown }) => {
    const parentWindow = window.parent !== window ? window.parent : window.opener;
    parentWindow?.postMessage(message, resolvedServerURL);
  };

  document.querySelectorAll<HTMLElement>("[data-inline-edit]").forEach((el) => {
    if (!formPath(el.dataset.inlineEdit!)) return;
    el.contentEditable = "true";
    el.spellcheck = true;
  });

  // Rich text is editable only when its HTML reads back into the same Lexical value.
  document.querySelectorAll<HTMLElement>("[data-rich-text]").forEach((el) => {
    if (!formPath(el.dataset.richText!) || !isRoundTrippable(lexicalRoot(getLiveValue(el.dataset.richText!)))) return;
    el.contentEditable = "true";
    el.spellcheck = true;
  });

  document.querySelectorAll<HTMLElement>("[data-inline-image]").forEach((el) => {
    if (!formPath(el.dataset.inlineImage!)) return;
    el.style.cursor = "pointer";
    el.title = "Click to change image";
  });

  // A click on an editable image (not on text or a link inside it) opens the
  // CMS media picker for that image field.
  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-inline-edit], a, button")) return;
    const path = formPath(target.closest<HTMLElement>("[data-inline-image]")?.dataset.inlineImage ?? "");
    if (!path) return;
    event.preventDefault();
    sendToForm({ type: "payload-inline-image", path });
  });

  // Editable spans can sit inside <a> — without this, clicking to place a
  // cursor navigates away instead.
  document.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-inline-edit], [data-rich-text]");
    if (target?.isContentEditable) event.preventDefault();
  });

  document.addEventListener("input", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-inline-edit], [data-rich-text]");
    if (!target?.isContentEditable) return;
    const rich = target.dataset.richText;
    const path = formPath(rich ?? target.dataset.inlineEdit!);
    if (!path) return;

    const existing = editTimers.get(path);
    if (existing) window.clearTimeout(existing);

    const timer = window.setTimeout(() => {
      editTimers.delete(path);
      sendToForm({ type: "payload-inline-edit", path, value: rich ? htmlToLexical(target) : target.textContent ?? "" });
    }, 500);
    editTimers.set(path, timer);
  });

  ready({ serverURL: resolvedServerURL });

  return () => {
    window.removeEventListener("message", handleAuth);
    window.removeEventListener("message", handleLivePreviewData);
    window.removeEventListener("message", handlePayloadPreview);
  };
}
