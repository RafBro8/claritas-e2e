import { describe, it, expect } from "vitest";
import request from "supertest";
import { Server } from "socket.io";
import { createApp } from "../../app";

const app = createApp(new Server());
const scriptSrc = (csp: string | undefined) => csp?.split(";").find((d) => d.trim().startsWith("script-src "))?.trim();

describe("security headers", () => {
  it("let a Playwright report run its built-in scripts, or it opens blank", async () => {
    const res = await request(app).get("/api/reports/any-run/html/index.html");
    expect(scriptSrc(res.headers["content-security-policy"])).toBe("script-src 'self' 'unsafe-inline'");
  });

  it("stay strict everywhere else in the API", async () => {
    const res = await request(app).get("/api/health");
    expect(scriptSrc(res.headers["content-security-policy"])).toBe("script-src 'self'");
  });
});
