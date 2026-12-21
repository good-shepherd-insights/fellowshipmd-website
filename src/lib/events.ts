// Events (payload-plugin-events): the calendar section's occurrences and an
// event's own page. Rendered on request, so "today" and "next" are current.
import { cmsOrigin, getOccurrences as occurrences, type EventDoc, type Occurrence, type PageSection, type SiteGlobals } from "./payload";

const DAY = 86_400_000;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The local date (YYYY-MM-DD) of an instant in a time zone. */
const localDate = (instant: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const location = (event: EventDoc) => (event.location && typeof event.location === "object" ? event.location : null);
export const eventIcsUrl = (slug: string) => `${cmsOrigin}/api/events/ics/${slug}`;

/** Fills each Events calendar section: the view, month and day from the URL, and the occurrences it shows. */
export async function withEvents<T extends { sections: PageSection[] }>(page: T, url: URL, pageHref: string, locale: string, timeZone: string): Promise<T> {
  if (!page.sections.some((section) => section.blockType === "eventsCalendar")) return page;
  const now = new Date();
  const today = localDate(now, timeZone);
  const view = url.searchParams.get("view") === "list" ? "list" : "month";
  // Months a year either side of today; anything else shows this month.
  const asked = url.searchParams.get("month") ?? "";
  const lo = `${Number(today.slice(0, 4)) - 1}${today.slice(4, 7)}`;
  const hi = `${Number(today.slice(0, 4)) + 1}${today.slice(4, 7)}`;
  const month = MONTH.test(asked) && asked >= lo && asked <= hi ? asked : today.slice(0, 7);
  const day = url.searchParams.get("day") ?? "";
  // The grid's weeks (Sunday to Saturday) and the next 62 days, for the cards and the list.
  const first = `${month}-01`;
  const gridFrom = addDays(first, -new Date(`${first}T00:00:00Z`).getUTCDay());
  const from = view === "list" || today < gridFrom ? addDays(today, -1) : gridFrom;
  const to = [addDays(gridFrom, 43), addDays(today, 63)].sort().at(-1)!;
  const list = await occurrences(from, to);
  const ws = new URL(cmsOrigin);
  return {
    ...page,
    sections: page.sections.map((section) => {
      if (section.blockType !== "eventsCalendar") return section;
      const cancelled = typeof section.cancelledLabel === "string" ? section.cancelledLabel : "";
      return {
        ...section,
        view,
        month,
        today,
        now: now.toISOString(),
        selectedDay: DATE.test(day) ? day : null,
        timeZone,
        locale,
        pageHref,
        subscribeUrl: `webcal://${ws.host}/api/events/ics`,
        feedUrl: `${ws.origin}/api/events/ics`,
        items: list
          .filter((o) => view === "month" || o.date <= addDays(today, 27))
          .map((o) => {
            const where = location(o.event);
            return {
              id: o.id,
              date: o.date,
              start: o.start,
              end: o.end,
              allDay: o.allDay,
              title: o.event.cancelled && cancelled ? `${cancelled}: ${o.event.title}` : o.event.title,
              path: o.event.path,
              image: o.event.image ?? null,
              special: Boolean(o.event.featured),
              where: where?.name ?? (typeof o.event.location === "string" ? o.event.location : null),
              icsUrl: eventIcsUrl(o.event.slug),
            };
          }),
      };
    }),
  };
}

/** The event page's one section (eventArticle in the components package). */
export async function eventArticle(event: EventDoc, site: SiteGlobals, locale: string, timeZone: string): Promise<PageSection> {
  const now = new Date();
  const today = localDate(now, timeZone);
  const own = (await occurrences(addDays(today, -1), addDays(today, 399))).filter((o) => String(o.event.id) === String(event.id) && Date.parse(o.end) > now.getTime());
  let when = own[0];
  // Nothing left: the last time it happened (a past one-off).
  if (!when) when = (await occurrences(addDays(today, -399), addDays(today, 1))).filter((o) => String(o.event.id) === String(event.id)).at(-1)!;
  const place = location(event);
  const address = place?.kind !== "online" ? place?.address?.replace(/\s*\n\s*/g, ", ") ?? null : null;
  const l = site.eventLabels;
  const time = (o?: Occurrence) => (o ? { start: o.start, end: o.end, allDay: o.allDay } : null);
  return {
    blockType: "eventArticle",
    title: event.title,
    repeatSummary: event.repeatSummary ?? null,
    image: event.image ?? null,
    summary: event.summary ?? null,
    description_html: event.description_html || null,
    when: time(when),
    upcoming: own.length > 0,
    after: own.slice(1, 4).map(time),
    whereName: place?.name ?? (typeof event.location === "string" ? event.location : null),
    whereAddress: address,
    whereUrl: place?.kind === "online" ? place.url ?? null : null,
    directionsUrl: address ? `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: address })}` : null,
    icsUrl: eventIcsUrl(event.slug),
    timeZone: when?.timeZone ?? timeZone,
    locale,
    labels: {
      back: l?.back ?? null,
      backHref: l?.backHref ?? null,
      next: l?.next ?? "",
      when: l?.when ?? "",
      where: l?.where ?? "",
      add: l?.add ?? "",
      directions: l?.directions ?? "",
      after: l?.after ?? "",
      rangeWord: l?.rangeWord ?? "",
      zone: l?.zone ?? null,
    },
  };
}
