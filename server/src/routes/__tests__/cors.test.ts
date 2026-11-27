import { describe, it, expect } from "vitest";
import request from "supertest";
import { Server } from "socket.io";
import { createApp } from "../../app";

// vitest.config.ts sets CLIENT_ORIGIN to two origins, comma-separated.
const app = createApp(new Server());

describe("CORS", () => {
  it.each(["http://localhost:5174", "https://claritase2e.com"])("allows %s, one of the configured origins", async (origin) => {
    const res = await request(app).get("/api/health").set("Origin", origin);
    expect(res.headers["access-control-allow-origin"]).toBe(origin);
  });

  it("answers the browser's preflight for a configured origin", async () => {
    const res = await request(app)
      .options("/api/runs")
      .set("Origin", "https://claritase2e.com")
      .set("Access-Control-Request-Method", "POST");
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe("https://claritase2e.com");
  });

  it("gives any other origin no allow header, so the browser blocks it", async () => {
    const res = await request(app).get("/api/health").set("Origin", "https://evil.example");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
