// @ts-check
import { defineConfig } from 'astro/config';

import sitemap from '@astrojs/sitemap';
import react from '@astrojs/react';
import vercel from '@astrojs/vercel';
import node from '@astrojs/node';

/** @param {string} name */
function requiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

/** @param {string} name */
function requiredOrigin(name) {
  const value = requiredEnv(name);
  const url = new URL(value);
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${name} must be an origin without a path, query, or hash`);
  }
  return url.origin;
}

/** @param {string} cmsOrigin
 *  @returns {Promise<{ locales: string[], defaultLocale: string }>} */
async function discoverLocales(cmsOrigin) {
  const res = await fetch(`${cmsOrigin}/api/locales`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Failed to discover locales from Payload: ${res.status} ${res.statusText}`);
  const data = /** @type {{ locales?: { code?: string }[], defaultLocale?: string }} */ (await res.json());
  const locales = Array.isArray(data?.locales)
    ? data.locales
        .map((entry) => (typeof entry?.code === 'string' && entry.code.length > 0 ? entry.code : undefined))
        .filter((code) => typeof code === 'string')
    : [];
  if (locales.length === 0) throw new Error('Payload returned no locales.');
  if (typeof data?.defaultLocale !== 'string' || !locales.includes(data.defaultLocale)) {
    throw new Error('Payload returned an invalid default locale.');
  }
  return { locales, defaultLocale: data.defaultLocale };
}

const cmsOrigin = requiredOrigin('CMS_ORIGIN');
const siteOrigin = requiredOrigin('SITE_ORIGIN');
const { locales, defaultLocale } = await discoverLocales(cmsOrigin);

/** @param {string} path */
async function cmsJson(path) {
  const res = await fetch(`${cmsOrigin}${path}`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`CMS ${path}: ${res.status} ${res.statusText}`);
  return res.json();
}

// Redirects (CMS → Redirects) as permanent redirects; pages and sermons kept
// out of search (their SEO tab) are left out of the sitemap.
const redirects = Object.fromEntries(
  /** @type {{ docs: { from: string, to: string }[] }} */ (await cmsJson('/api/redirects?limit=1000&depth=0')).docs.map((r) => [r.from, { status: /** @type {301} */ (301), destination: r.to }]),
);
const hiddenPaths = new Set(
  (await Promise.all(['pages', 'sermons'].map(async (collection) => {
    const res = await fetch(`${cmsOrigin}/api/${collection}?limit=1000&depth=0&where[noindex][equals]=true`);
    if (!res.ok) return [];
    return /** @type {{ docs: { slug: string, path?: string }[] }} */ (await res.json()).docs.map((doc) => doc.path ?? (doc.slug === 'home' ? '/' : `/${doc.slug}`));
  }))).flat(),
);

// Pages rendered on request aren't found by the sitemap on its own: the
// events page and every published event (payload-plugin-events) are added.
const eventPaths = await (async () => {
  const res = await fetch(`${cmsOrigin}/api/events?limit=1000&depth=0&where[noindex][not_equals]=true`);
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`CMS /api/events: ${res.status} ${res.statusText}`);
  return /** @type {{ docs: { path: string }[] }} */ (await res.json()).docs.map((doc) => doc.path);
})();
const hasEventsPage = (/** @type {{ docs: unknown[] }} */ (await cmsJson('/api/pages?limit=1&depth=0&where[slug][equals]=events&where[noindex][not_equals]=true'))).docs.length > 0;

// https://astro.build/config
export default defineConfig({
  site: siteOrigin,
  // LOCAL_SERVER=1: a Node server for local runs (and tunnels); otherwise Vercel.
  adapter: process.env.LOCAL_SERVER ? node({ mode: 'standalone' }) : vercel(),
  redirects,
  trailingSlash: 'ignore',
  i18n: {
    locales,
    defaultLocale,
    routing: {
      prefixDefaultLocale: false,
    },
  },
  integrations: [
    sitemap({
      customPages: [...(hasEventsPage ? ["/events"] : []), ...eventPaths].map((path) => new URL(path, siteOrigin).toString()),
      filter: (page) => {
        const path = new URL(page).pathname.replace(/(.)\/$/, '$1');
        return path !== '/preview' && !hiddenPaths.has(path);
      },
      i18n: {
        defaultLocale,
        locales: Object.fromEntries(locales.map((locale) => [locale, locale])),
      },
    }),
    // Required to render SectionRenderer from @good-shepherd-insights/website-components,
    // which is a React component - Astro has no built-in renderer for React JSX.
    react(),
  ],
  vite: {
    // Locally-linked packages (pnpm link, before @good-shepherd-insights/website-components
    // is published) are treated as external SSR modules by default, and Vite doesn't
    // apply its CSS-import handling to those — causing "Could not import ./styles.css"
    // for the package's component styles. Remove this once the package is published
    // and installed normally; a real node_modules install doesn't need it.
    ssr: {
      noExternal: ['@good-shepherd-insights/website-components'],
    },
    // Astro prerenders in its own Vite environment, which ssr.noExternal does not reach.
    environments: { prerender: { resolve: { noExternal: ['@good-shepherd-insights/website-components'] } } },
    server: {
      allowedHosts: [new URL(siteOrigin).hostname],
    },
  },
});
