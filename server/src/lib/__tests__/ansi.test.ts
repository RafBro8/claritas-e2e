import { describe, it, expect } from "vitest";
import { stripAnsi } from "../ansi";

describe("stripAnsi", () => {
  it("removes Playwright's dim/bold/colour codes", () => {
    expect(stripAnsi("\x1b[2mRunning \x1b[22m9\x1b[2m tests using \x1b[22m1\x1b[2m worker\x1b[22m")).toBe(
      "Running 9 tests using 1 worker",
    );
    expect(stripAnsi("\x1b[31m✘\x1b[39m 1 failed")).toBe("✘ 1 failed");
  });

  it("leaves plain text alone", () => {
    expect(stripAnsi("[e2e] Logging in as the seeded e2e admin")).toBe("[e2e] Logging in as the seeded e2e admin");
  });
});
