export const DEFAULT_TIMEZONE = "Asia/Kolkata";

export const INTERNATIONAL_TIMEZONES = [
  { value: "Asia/Kolkata", label: "IST — India Standard Time (UTC+05:30)" },
  { value: "Asia/Dubai", label: "GST — Dubai / UAE (UTC+04:00)" },
  { value: "Asia/Singapore", label: "SGT — Singapore (UTC+08:00)" },
  { value: "Europe/London", label: "GMT/BST — London (UTC+00:00/+01:00)" },
  { value: "Europe/Berlin", label: "CET/CEST — Berlin / Central Europe" },
  { value: "America/New_York", label: "EST/EDT — New York (US Eastern)" },
  { value: "America/Chicago", label: "CST/CDT — Chicago (US Central)" },
  { value: "America/Los_Angeles", label: "PST/PDT — Los Angeles (US Pacific)" },
  { value: "Australia/Sydney", label: "AEST/AEDT — Sydney" },
  { value: "UTC", label: "UTC — Coordinated Universal Time" },
] as const;

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Returns YYYY-MM-DD in IST for a given Date.
 */
export function getIstDateKey(date: Date = new Date()): string {
  const istDate = new Date(date.getTime() + IST_OFFSET_MS);
  return istDate.toISOString().slice(0, 10);
}

/**
 * Returns UTC start and end Date boundaries for a specific IST day offset
 * (-1 = Yesterday, 0 = Today, 1 = Tomorrow).
 */
export function getIstDayRange(dayOffset: -1 | 0 | 1 = 0): { start: Date; end: Date } {
  const now = new Date();
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);
  istNow.setUTCHours(0, 0, 0, 0);
  istNow.setUTCDate(istNow.getUTCDate() + dayOffset);

  const start = new Date(istNow.getTime() - IST_OFFSET_MS);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000 - 1);
  return { start, end };
}

/**
 * Returns UTC start and end Date boundaries for the current IST month.
 */
export function getIstMonthRange(): { start: Date; end: Date } {
  const now = new Date();
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);
  const year = istNow.getUTCFullYear();
  const month = istNow.getUTCMonth();

  const istStart = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));
  const istEnd = new Date(Date.UTC(year, month + 1, 0, 23, 59, 59, 999));

  return {
    start: new Date(istStart.getTime() - IST_OFFSET_MS),
    end: new Date(istEnd.getTime() - IST_OFFSET_MS),
  };
}

/**
 * Parses an HTML datetime-local string (e.g. "2026-11-28T16:30") as IST (UTC+05:30).
 * If the string already contains a timezone offset or Z, parses it directly.
 */
export function parseIstDateTime(input: string): Date {
  if (/([zZ]|[+-]\d{2}:\d{2})$/.test(input)) {
    return new Date(input);
  }
  return new Date(`${input}:00+05:30`.replace(/:00:00\+/, ":00+"));
}

/**
 * Formats a Date as YYYY-MM-DDTHH:mm in IST for <input type="datetime-local" />.
 */
export function toIstDateTimeInput(date: string | Date): string {
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "";
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  return ist.toISOString().slice(0, 16);
}

/**
 * Formats a Date in a specific IANA timezone (defaulting to IST).
 */
export function formatInTimezone(
  date: string | Date | null | undefined,
  timeZone: string = DEFAULT_TIMEZONE
): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "—";
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone,
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

export function formatIstTime(date: string | Date | null | undefined): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: DEFAULT_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(d);
}
