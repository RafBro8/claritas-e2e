import { EventEmitter } from "events";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Server } from "socket.io";

// No real Playwright here: spawn hands back a fake child process the test
// controls, and everything the runner touches on the way in and out is mocked.
const children: FakeChild[] = [];
class FakeChild extends EventEmitter {
  pid = undefined;
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kill = vi.fn();
}
vi.mock("child_process", () => ({
  spawn: vi.fn(() => {
    const child = new FakeChild();
    children.push(child);
    return child;
  }),
  exec: vi.fn(),
}));
vi.mock("fs/promises", () => ({ mkdir: vi.fn(async () => undefined), rm: vi.fn(async () => undefined) }));
vi.mock("../runRepository.service", () => ({ createRun: vi.fn(async () => undefined), completeRun: vi.fn(async () => undefined) }));
vi.mock("../specDiscovery.service", () => ({
  discoverSpecs: vi.fn(async () => [{ id: "auth", fileName: "auth.spec.ts", title: "auth" }]),
}));
vi.mock("../envHealth.service", () => ({
  checkEnvironmentHealth: vi.fn(async () => ({ ok: null, checkedAt: new Date().toISOString() })),
  healthUrlFor: vi.fn(() => ""),
}));
vi.mock("../reportArchive.service", () => ({ archiveReport: vi.fn(async () => false), pruneReports: vi.fn(async () => []) }));
vi.mock("../../lib/playwrightReport", () => ({ parseJsonReport: vi.fn(async () => null) }));
const stopLiveView = vi.fn();
vi.mock("../liveView.service", () => ({ watchTestBrowser: vi.fn(() => stopLiveView) }));

import { spawn } from "child_process";
import { env } from "../../config/env";
import { watchTestBrowser, type LiveViewOptions } from "../liveView.service";
import { startRun, getActiveRuns, RunInProgressError } from "../testRunner.service";

const emit = vi.fn();
const io = { to: () => ({ emit }), sockets: { sockets: new Map() } } as unknown as Server;
const config = { specIds: ["auth"], environment: "live" as const, headless: true, socketId: "s1" };

/** Finishes every fake run still going, so module state is clean between tests. */
async function finishAll(): Promise<void> {
  while (children.length) children.shift()!.emit("close", 0);
  await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  emit.mockReset();
  vi.mocked(spawn).mockClear();
  vi.mocked(watchTestBrowser).mockClear();
  stopLiveView.mockClear();
});

const childEnvOf = (call = 0) => (vi.mocked(spawn).mock.calls[call][2] as { env: NodeJS.ProcessEnv }).env;
afterEach(finishAll);

describe("startRun", () => {
  it("refuses a second run while one is in progress", async () => {
    await startRun(config, io);
    await expect(startRun(config, io)).rejects.toBeInstanceOf(RunInProgressError);
    await expect(startRun(config, io)).rejects.toMatchObject({ statusCode: 409 });
    expect(getActiveRuns()).toHaveLength(1);
  });

  it("lets only one of two simultaneous starts through", async () => {
    const results = await Promise.allSettled([startRun(config, io), startRun(config, io)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("allows a new run once the previous one has finished", async () => {
    await startRun(config, io);
    await finishAll();
    await expect(startRun(config, io)).resolves.toHaveProperty("runId");
  });

  it("always runs headless on the hosted server, which has no screen", async () => {
    const before = env.nodeEnv;
    env.nodeEnv = "production";
    try {
      await startRun({ ...config, headless: false }, io);
    } finally {
      env.nodeEnv = before;
    }
    const args = vi.mocked(spawn).mock.calls[0][1] as string[];
    expect(args).not.toContain("--headed");
  });

  it("still runs headed when asked to on someone's own computer", async () => {
    await startRun({ ...config, headless: false }, io);
    const args = vi.mocked(spawn).mock.calls[0][1] as string[];
    expect(args).toContain("--headed");
  });

  it("sends output lines without terminal colour codes", async () => {
    await startRun(config, io);
    children[0].stdout.emit("data", Buffer.from("\x1b[2mRunning \x1b[22m9\x1b[2m tests\x1b[22m\n\x1b[0m\n"));
    const lines = emit.mock.calls.filter(([name]) => name === "run:output").map(([, event]) => event.line);
    expect(lines).toEqual(["Running 9 tests"]);
  });
});

describe("live view", () => {
  it("opens the browser's debugging port and streams frames to the run's watchers", async () => {
    const { runId } = await startRun(config, io);
    expect(childEnvOf().CLARITAS_CDP_PORT).toBe(String(env.liveViewPort));
    expect(watchTestBrowser).toHaveBeenCalledWith(expect.objectContaining({ port: env.liveViewPort }));

    const { onFrame } = vi.mocked(watchTestBrowser).mock.calls[0][0] as LiveViewOptions;
    onFrame({ data: "jpeg-bytes", url: "https://provisio.example/" });
    expect(emit).toHaveBeenCalledWith("run:frame", { runId, data: "jpeg-bytes", url: "https://provisio.example/" });
  });

  it("stops watching when the run ends", async () => {
    await startRun(config, io);
    await finishAll();
    expect(stopLiveView).toHaveBeenCalledTimes(1);
  });

  it("is off for scheduled runs, which nobody is watching", async () => {
    await startRun({ ...config, trigger: "scheduled" }, io);
    expect(childEnvOf().CLARITAS_CDP_PORT).toBeUndefined();
    expect(watchTestBrowser).not.toHaveBeenCalled();
  });
});
