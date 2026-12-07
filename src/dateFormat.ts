/**
 * Shared, cached date/time formatters for renderer hot paths.
 *
 * Constructing an `Intl.DateTimeFormat` resolves locale data and compiles the
 * pattern before a single value can be formatted. Measured on this app's
 * machines that costs ~0.35 ms per instance, while `.format()` is a few
 * microseconds. The agent session list used to build four formatters per row
 * on every render, which added up to ~279 ms for 200 sessions.
 *
 * Keep formatter construction at module scope and reuse the instances. The
 * timestamp memo additionally means a session, tool row or message only pays
 * for formatting when its timestamp actually changes; the cache is bounded
 * because `updatedAt` values keep arriving while a task streams.
 */

const TIMESTAMP_CACHE_LIMIT = 512;

function memoize(formatter: Intl.DateTimeFormat): (timestamp: number) => string {
  const formatted = new Map<number, string>();
  return (timestamp: number) => {
    const cached = formatted.get(timestamp);
    if (cached !== undefined) return cached;
    const value = formatter.format(timestamp);
    if (formatted.size >= TIMESTAMP_CACHE_LIMIT) {
      const oldest = formatted.keys().next().value;
      if (oldest !== undefined) formatted.delete(oldest);
    }
    formatted.set(timestamp, value);
    return value;
  };
}

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const shortDateFormatter = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const clockFormatter = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const clockWithSecondsFormatter = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" });

/** e.g. "Nov 13, 2026, 4:02 PM" — session/chat history, message tooltips. */
export const formatDateTime = memoize(dateTimeFormatter);

/** e.g. "Nov 13" — compact date for activity lists. */
export const formatShortDate = memoize(shortDateFormatter);

/** e.g. "4:02 PM" — message timestamps. */
export const formatClockTime = memoize(clockFormatter);

/** e.g. "4:02:07 PM" — tool row timestamps. */
export const formatClockTimeWithSeconds = memoize(clockWithSecondsFormatter);
