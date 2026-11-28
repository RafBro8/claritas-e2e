import { describe, it, expect, afterEach } from "vitest";
import request from "supertest";
import { Server } from "socket.io";
import { mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { createApp } from "../../app";
import { archiveReport } from "../../services/reportArchive.service";

const app = createApp(new Server());
const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function storeReport(runId: string): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), "claritas-route-"));
  tempDirs.push(dir);
  await writeFile(path.join(dir, "index.html"), "<html><body>stored report</body></html>");
  await archiveReport(runId, dir);
}

describe("GET /api/reports/:runId/html/...", () => {
  it("serves a stored report page, compressed for browsers that accept it", async () => {
    await storeReport("run_r1");
    const res = await request(app).get("/api/reports/run_r1/html/index.html").set("Accept-Encoding", "gzip");

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/html/);
    expect(res.headers["content-encoding"]).toBe("gzip");
    expect(res.text).toContain("stored report"); // supertest unpacks it
  });

  it("sends it unpacked to a client that doesn't accept compression", async () => {
    await storeReport("run_r2");
    const res = await request(app).get("/api/reports/run_r2/html/index.html").set("Accept-Encoding", "identity");

    expect(res.headers["content-encoding"]).toBeUndefined();
    expect(res.text).toContain("stored report");
  });

  it("explains a report that's been cleared out, instead of a bare error", async () => {
    const res = await request(app).get("/api/reports/run_gone/html/index.html");

    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toMatch(/text\/html/);
    expect(res.text).toContain("This report is no longer available");
  });
});
