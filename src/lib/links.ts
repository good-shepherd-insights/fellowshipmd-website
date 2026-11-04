// Internal links are stored once, unprefixed ("/mission"); other locales live under /<locale>/.
export const localizeHref = (href: string, locale: string, defaultLocale: string) =>
  locale === defaultLocale || !/^\/(?!\/)/.test(href) || href.startsWith(`/${locale}/`) ? href : `/${locale}${href}`;

// Every link field is named href/…Href. Language-switcher entries ({ code, label, href }) keep pointing at their own locale.
export const localizeLinks = <T>(data: T, locale: string, defaultLocale: string): T =>
  JSON.parse(JSON.stringify(data), function (this: object, key: string, value: unknown) {
    return typeof value === "string" && /^(href|\w+Href)$/.test(key) && !("code" in this) ? localizeHref(value, locale, defaultLocale) : value;
  });
