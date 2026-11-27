import { describe, it, expect } from "vitest";
import { parseOrigins } from "../origins";

describe("parseOrigins", () => {
  it("accepts a single origin", () => {
    expect(parseOrigins("http://localhost:5174")).toEqual(["http://localhost:5174"]);
  });

  it("splits a comma-separated list and trims spaces", () => {
    expect(parseOrigins("https://claritase2e.com, https://claritas-e2e.vercel.app")).toEqual([
      "https://claritase2e.com",
      "https://claritas-e2e.vercel.app",
    ]);
  });

  it("drops trailing slashes, which a browser origin never has", () => {
    expect(parseOrigins("https://claritase2e.com/")).toEqual(["https://claritase2e.com"]);
  });

  it("ignores empty entries and duplicates", () => {
    expect(parseOrigins("https://claritase2e.com,, https://claritase2e.com/ ,")).toEqual(["https://claritase2e.com"]);
  });
});
