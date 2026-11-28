import { describe, it, expect, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { gunzipSync } from "zlib";
import { Run } from "../../models/Run";
import { archiveReport, openReportFile, pruneReports, reconcileReports, hasStoredReport } from "../reportArchive.service";

// Runs against the suite's in-memory MongoDB (see src/test/setup.ts).
const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A small stand-in for playwright-report/: the page plus a nested data file. */
async function fakeReport(html = "<html>fixture report</html>"): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "claritas-source-"));
  tempDirs.push(dir);
  await writeFile(path.join(dir, "index.html"), html);
  await mkdir(path.join(dir, "data"));
  await writeFile(path.join(dir, "data", "trace.zip"), "zip-bytes");
  return dir;
}

async function readStored(runId: string, file: string): Promise<{ text: string; contentType: string } | null> {
  const stored = await openReportFile(runId, file);
  if (!stored) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of stored.stream) chunks.push(Buffer.from(chunk as Buffer));
  return { text: gunzipSync(Buffer.concat(chunks)).toString("utf-8"), contentType: stored.contentType };
}

async function makeRun(runId: string, hasReport: boolean): Promise<void> {
  await Run.create({ runId, specIds: ["auth"], specCount: 1, environment: "live", headless: true, trigger: "manual", status: "passed", startedAt: new Date(), hasReport });
}

describe("archiveReport", () => {
  it("stores every file of the report in the database, nested paths included", async () => {
    expect(await archiveReport("run_a", await fakeReport())).toBe(true);

    expect(await readStored("run_a", "index.html")).toEqual({ text: "<html>fixture report</html>", contentType: "text/html; charset=utf-8" });
    expect(await readStored("run_a", "data/trace.zip")).toEqual({ text: "zip-bytes", contentType: "application/zip" });
    expect(await readStored("run_a", "nope.html")).toBeNull();
  });

  it("returns false without throwing when there's no report to store", async () => {
    expect(await archiveReport("run_b", path.join(tmpdir(), "claritas-source-does-not-exist-12345"))).toBe(false);
    expect(await hasStoredReport("run_b")).toBe(false);
  });
});

describe("pruneReports", () => {
  it("keeps the newest reports, deletes the rest and drops their runs' report links", async () => {
    for (const id of ["run_1", "run_2", "run_3"]) {
      await makeRun(id, true);
      await archiveReport(id, await fakeReport(`<html>${id}</html>`));
      await new Promise((r) => setTimeout(r, 15)); // distinct upload times
    }

    expect(await pruneReports(2)).toEqual(["run_1"]);
    expect(await hasStoredReport("run_1")).toBe(false);
    expect(await hasStoredReport("run_2")).toBe(true);
    expect(await hasStoredReport("run_3")).toBe(true);
    expect((await Run.findOne({ runId: "run_1" }))?.hasReport).toBe(false);
    expect((await Run.findOne({ runId: "run_3" }))?.hasReport).toBe(true);
  });
});

describe("reconcileReports", () => {
  it("drops the report link from runs whose report isn't stored any more", async () => {
    await makeRun("run_kept", true);
    await archiveReport("run_kept", await fakeReport());
    await makeRun("run_lost", true); // e.g. its files were on a disk that got wiped
    await makeRun("run_none", false);

    expect(await reconcileReports()).toBe(1);
    expect((await Run.findOne({ runId: "run_lost" }))?.hasReport).toBe(false);
    expect((await Run.findOne({ runId: "run_kept" }))?.hasReport).toBe(true);
  });
});
