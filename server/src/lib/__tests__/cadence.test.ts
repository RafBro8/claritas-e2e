import { describe, it, expect } from "vitest";
import { cadenceToCron, describeCadence, nextRuns, validateCadence, isValidTimeZone } from "../cadence";

describe("cadenceToCron", () => {
  it("turns each friendly cadence into the equivalent cron expression", () => {
    expect(cadenceToCron({ type: "hourly", minute: 41 })).toBe("41 * * * *");
    expect(cadenceToCron({ type: "daily", minute: 0, hour: 9 })).toBe("0 9 * * *");
    expect(cadenceToCron({ type: "weekdays", minute: 30, hour: 7 })).toBe("30 7 * * 1-5");
    expect(cadenceToCron({ type: "weekly", minute: 0, hour: 18, dayOfWeek: 5 })).toBe("0 18 * * 5");
  });

  it("turns the plain-language custom choices into cron behind the scenes", () => {
    expect(cadenceToCron({ type: "interval", every: 15, unit: "minutes" })).toBe("*/15 * * * *");
    expect(cadenceToCron({ type: "interval", every: 6, unit: "hours" })).toBe("0 */6 * * *");
    // days come out in week order, Monday first, whatever order they were picked in
    expect(cadenceToCron({ type: "days", days: [5, 1, 3], hour: 9, minute: 30 })).toBe("30 9 * * 1,3,5");
    expect(cadenceToCron({ type: "days", days: [0, 6], hour: 10, minute: 0 })).toBe("0 10 * * 6,0");
  });

  it("still runs a raw cron schedule saved before custom became plain choices", () => {
    expect(cadenceToCron({ type: "custom", expression: "*/15 9-17 * * 1-5" })).toBe("*/15 9-17 * * 1-5");
  });
});

describe("describeCadence", () => {
  it("describes each cadence the way the UI shows it", () => {
    expect(describeCadence({ type: "hourly", minute: 5 })).toBe("Every hour at :05");
    expect(describeCadence({ type: "daily", minute: 0, hour: 9 })).toBe("Every day at 09:00");
    expect(describeCadence({ type: "weekdays", minute: 30, hour: 7 })).toBe("Every weekday at 07:30");
    expect(describeCadence({ type: "weekly", minute: 0, hour: 18, dayOfWeek: 5 })).toBe("Every Friday at 18:00");
  });

  it("describes the plain-language custom choices in words, never cron", () => {
    expect(describeCadence({ type: "interval", every: 15, unit: "minutes" })).toBe("Every 15 minutes");
    expect(describeCadence({ type: "interval", every: 6, unit: "hours" })).toBe("Every 6 hours (00:00, 06:00, 12:00 and 18:00)");
    expect(describeCadence({ type: "interval", every: 2, unit: "hours" })).toBe("Every 2 hours, starting at 00:00");
    expect(describeCadence({ type: "days", days: [5, 1, 3], hour: 9, minute: 0 })).toBe("Every Monday, Wednesday and Friday at 09:00");
    expect(describeCadence({ type: "days", days: [6], hour: 10, minute: 15 })).toBe("Every Saturday at 10:15");
    expect(describeCadence({ type: "days", days: [1, 2, 3, 4, 5], hour: 8, minute: 0 })).toBe("Every weekday at 08:00");
    expect(describeCadence({ type: "days", days: [0, 1, 2, 3, 4, 5, 6], hour: 8, minute: 0 })).toBe("Every day at 08:00");
    expect(describeCadence({ type: "custom", expression: "0 9 * * 1" })).not.toMatch(/\*|0 9/);
  });
});

describe("validateCadence", () => {
  it("accepts well-formed cadences", () => {
    expect(validateCadence({ type: "hourly", minute: 0 })).toBeNull();
    expect(validateCadence({ type: "weekly", minute: 0, hour: 9, dayOfWeek: 0 })).toBeNull();
    expect(validateCadence({ type: "custom", expression: "*/5 * * * *" })).toBeNull();
    expect(validateCadence({ type: "interval", every: 30, unit: "minutes" })).toBeNull();
    expect(validateCadence({ type: "interval", every: 12, unit: "hours" })).toBeNull();
    expect(validateCadence({ type: "days", days: [1, 3], hour: 9, minute: 0 })).toBeNull();
  });

  it("explains what's wrong with a bad one", () => {
    expect(validateCadence(null)).toMatch(/cadence is required/i);
    expect(validateCadence({ type: "yearly" })).toMatch(/how often/i);
    expect(validateCadence({ type: "interval", every: 7, unit: "minutes" })).toMatch(/5, 10, 15, 20, 30 minutes/);
    expect(validateCadence({ type: "interval", every: 5, unit: "hours" })).toMatch(/2, 3, 4, 6, 8, 12 hours/);
    expect(validateCadence({ type: "interval", every: 15, unit: "days" })).toMatch(/minutes or hours/i);
    expect(validateCadence({ type: "days", days: [], hour: 9, minute: 0 })).toMatch(/at least one day/i);
    expect(validateCadence({ type: "days", days: [7], hour: 9, minute: 0 })).toMatch(/sunday/i);
    expect(validateCadence({ type: "days", days: [1], minute: 0 })).toMatch(/hour/i);
    expect(validateCadence({ type: "hourly", minute: 60 })).toMatch(/minute/i);
    expect(validateCadence({ type: "daily", minute: 0, hour: 24 })).toMatch(/hour/i);
    expect(validateCadence({ type: "weekly", minute: 0, hour: 9 })).toMatch(/day of the week/i);
    expect(validateCadence({ type: "custom", expression: "not a cron" })).toMatch(/valid cron/i);
    expect(validateCadence({ type: "custom", expression: "  " })).toMatch(/required/i);
  });
});

describe("nextRuns", () => {
  const from = new Date("2026-03-04T12:00:00.000Z"); // a Wednesday

  it("reads the cadence in the schedule's own timezone, not the server's", () => {
    // 4 March is still standard time in Chicago (UTC-6), so 09:00 there is 15:00 UTC.
    const [winter] = nextRuns({ type: "daily", minute: 0, hour: 9 }, "America/Chicago", 1, from);
    expect(winter.toISOString()).toBe("2026-03-04T15:00:00.000Z");

    // The same 09:00 in July is 14:00 UTC, because Chicago is on daylight
    // time by then - the wall-clock time the author picked doesn't drift.
    const [summer] = nextRuns({ type: "daily", minute: 0, hour: 9 }, "America/Chicago", 1, new Date("2026-07-01T12:00:00.000Z"));
    expect(summer.toISOString()).toBe("2026-07-01T14:00:00.000Z");

    // The same cadence in Tokyo is the following morning there.
    const [tokyo] = nextRuns({ type: "daily", minute: 0, hour: 9 }, "Asia/Tokyo", 1, from);
    expect(tokyo.toISOString()).toBe("2026-03-05T00:00:00.000Z");
  });

  it("runs chosen days at the chosen time, and intervals on the clock", () => {
    const days = nextRuns({ type: "days", days: [1, 5], hour: 9, minute: 0 }, "UTC", 3, new Date("2026-03-04T12:00:00.000Z"));
    expect(days.map((d) => d.toISOString())).toEqual([
      "2026-03-06T09:00:00.000Z", // Friday
      "2026-03-09T09:00:00.000Z", // Monday
      "2026-03-13T09:00:00.000Z", // Friday
    ]);
    const every = nextRuns({ type: "interval", every: 15, unit: "minutes" }, "UTC", 2, new Date("2026-03-04T12:07:00.000Z"));
    expect(every.map((d) => d.toISOString())).toEqual(["2026-03-04T12:15:00.000Z", "2026-03-04T12:30:00.000Z"]);
  });

  it("returns consecutive occurrences, skipping the weekend for weekdays", () => {
    const runs = nextRuns({ type: "weekdays", minute: 0, hour: 9 }, "UTC", 4, new Date("2026-03-06T12:00:00.000Z"));
    expect(runs.map((d) => d.toISOString())).toEqual([
      "2026-03-09T09:00:00.000Z", // Monday - Friday's 09:00 has already passed
      "2026-03-10T09:00:00.000Z",
      "2026-03-11T09:00:00.000Z",
      "2026-03-12T09:00:00.000Z",
    ]);
  });
});

describe("isValidTimeZone", () => {
  it("accepts IANA zones and rejects anything else", () => {
    expect(isValidTimeZone("America/Chicago")).toBe(true);
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus_Mons")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(isValidTimeZone(undefined)).toBe(false);
  });
});
