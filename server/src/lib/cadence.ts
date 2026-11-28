import { CronExpressionParser } from "cron-parser";
import { validate as isValidCron } from "node-cron";
import type { Cadence } from "../types";

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * The intervals on offer. Each divides an hour or a day evenly, so "every 15
 * minutes" or "every 6 hours" lands on the same clock times every time.
 */
export const INTERVAL_CHOICES = { minutes: [5, 10, 15, 20, 30], hours: [2, 3, 4, 6, 8, 12] } as const;

/** Days in week order starting Monday, without repeats. */
function sortedDays(days: number[]): number[] {
  return [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
}

/** "Monday, Wednesday and Friday" */
function listDays(days: number[]): string {
  const names = sortedDays(days).map((d) => WEEKDAY_NAMES[d]);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function isWholeNumberInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

/**
 * The friendly cadences are stored as their parts (an hour, a minute, a day)
 * rather than as cron text, so the UI can show them as controls and plain
 * English. Cron is only how they're handed to the scheduler; people never
 * see or type it. "custom" (raw cron) is no longer offered in the app and is
 * kept only so any schedule saved with it earlier still runs.
 */
export function cadenceToCron(cadence: Cadence): string {
  const minute = cadence.minute ?? 0;
  const hour = cadence.hour ?? 0;
  switch (cadence.type) {
    case "hourly":
      return `${minute} * * * *`;
    case "daily":
      return `${minute} ${hour} * * *`;
    case "weekdays":
      return `${minute} ${hour} * * 1-5`;
    case "weekly":
      return `${minute} ${hour} * * ${cadence.dayOfWeek ?? 1}`;
    case "interval":
      return cadence.unit === "hours" ? `${minute} */${cadence.every} * * *` : `*/${cadence.every} * * * *`;
    case "days":
      return `${minute} ${hour} * * ${sortedDays(cadence.days ?? []).join(",")}`;
    case "custom":
      return cadence.expression ?? "";
  }
}

export function describeCadence(cadence: Cadence): string {
  const minute = cadence.minute ?? 0;
  const hour = cadence.hour ?? 0;
  const at = `${pad(hour)}:${pad(minute)}`;
  switch (cadence.type) {
    case "hourly":
      return `Every hour at :${pad(minute)}`;
    case "daily":
      return `Every day at ${at}`;
    case "weekdays":
      return `Every weekday at ${at}`;
    case "weekly":
      return `Every ${WEEKDAY_NAMES[cadence.dayOfWeek ?? 1]} at ${at}`;
    case "interval": {
      if (cadence.unit !== "hours") return `Every ${cadence.every} minutes`;
      const times = Array.from({ length: 24 / (cadence.every ?? 24) }, (_, i) => `${pad(i * (cadence.every ?? 24))}:${pad(minute)}`);
      return times.length <= 6
        ? `Every ${cadence.every} hours (${times.slice(0, -1).join(", ")} and ${times.at(-1)})`
        : `Every ${cadence.every} hours, starting at ${times[0]}`;
    }
    case "days": {
      const days = sortedDays(cadence.days ?? []);
      if (days.length === 7) return `Every day at ${at}`;
      if (days.join(",") === "1,2,3,4,5") return `Every weekday at ${at}`;
      return `Every ${listDays(days)} at ${at}`;
    }
    case "custom":
      return "A schedule set up earlier with advanced timing";
  }
}

/** Returns an explanation of what's wrong with a cadence, or null if it's usable. */
export function validateCadence(cadence: unknown): string | null {
  if (typeof cadence !== "object" || cadence === null) return "A cadence is required";
  const { type, minute, hour, dayOfWeek, expression } = cadence as Partial<Cadence>;

  if (!["hourly", "daily", "weekdays", "weekly", "interval", "days", "custom"].includes(type as string)) {
    return "Choose how often the schedule runs";
  }

  if (type === "interval") {
    const { every, unit } = cadence as Partial<Cadence>;
    if (unit !== "minutes" && unit !== "hours") return "Choose minutes or hours";
    if (!(INTERVAL_CHOICES[unit] as readonly number[]).includes(every as number)) {
      return `Every must be one of ${INTERVAL_CHOICES[unit].join(", ")} ${unit}`;
    }
    if (unit === "hours" && minute !== undefined && !isWholeNumberInRange(minute, 0, 59)) {
      return "Minute must be a whole number between 0 and 59";
    }
    return null;
  }

  if (type === "days") {
    const { days } = cadence as Partial<Cadence>;
    if (!Array.isArray(days) || days.length === 0) return "Pick at least one day";
    if (!days.every((d) => isWholeNumberInRange(d, 0, 6))) return "Days must be between 0 (Sunday) and 6 (Saturday)";
  }

  if (type === "custom") {
    if (typeof expression !== "string" || !expression.trim()) return "A cron expression is required";
    if (!isValidCron(expression.trim())) return `"${expression}" isn't a valid cron expression`;
    return null;
  }

  if (!isWholeNumberInRange(minute, 0, 59)) return "Minute must be a whole number between 0 and 59";
  if (type !== "hourly" && !isWholeNumberInRange(hour, 0, 23)) {
    return "Hour must be a whole number between 0 and 23";
  }
  if (type === "weekly" && !isWholeNumberInRange(dayOfWeek, 0, 6)) {
    return "Day of the week must be a whole number between 0 (Sunday) and 6 (Saturday)";
  }
  return null;
}

export function isValidTimeZone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== "string" || !timeZone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * The next few times a cadence will fire, as UTC instants. Computed in the
 * schedule's own timezone, so "every day at 09:00" stays 9am where the
 * author is even when the server is somewhere else (Render runs on UTC).
 */
export function nextRuns(cadence: Cadence, timeZone: string, count = 3, from = new Date()): Date[] {
  const expression = cadenceToCron(cadence);
  const interval = CronExpressionParser.parse(expression, { currentDate: from, tz: timeZone });
  return Array.from({ length: count }, () => interval.next().toDate());
}

export function nextRun(cadence: Cadence, timeZone: string, from = new Date()): Date {
  return nextRuns(cadence, timeZone, 1, from)[0];
}
