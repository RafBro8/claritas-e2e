import { spawn, exec, type ChildProcess } from "child_process";
import { mkdir, rm } from "fs/promises";
import path from "path";
import type { Server } from "socket.io";
import { env } from "../config/env";
import { REPORTS_DIR } from "../config/paths";
import { discoverSpecs } from "./specDiscovery.service";
import { checkEnvironmentHealth, healthUrlFor } from "./envHealth.service";
import { classifyFailure } from "./failureClassifier.service";
import { archiveReport, pruneReports } from "./reportArchive.service";
import { watchTestBrowser } from "./liveView.service";
import { createRun, completeRun } from "./runRepository.service";
import { generateRunId } from "../lib/runId";
import { stripAnsi } from "../lib/ansi";
import { AppError } from "../middleware/errorHandler";
import { buildChildEnv } from "../lib/childEnv";
import { parseJsonReport } from "../lib/playwrightReport";
import type {
  Environment,
  FailureAnalysis,
  RunCompletedEvent,
  RunCounts,
  RunFrameEvent,
  RunOutputEvent,
  RunStartedEvent,
  RunStatus,
  StartRunConfig,
} from "../types";

interface ActiveRun {
  child: ChildProcess;
  startedAt: number;
  environment: Environment;
  specCount: number;
  cancelled: boolean;
}

const activeRuns = new Map<string, ActiveRun>();

function roomFor(runId: string): string {
  return `run:${runId}`;
}

// Killing a `shell: true` child only kills the shell wrapper, not the
// Playwright/browser processes it launched underneath - the process tree
// needs to go, not just the immediate child. Windows and POSIX need
// different mechanisms for that.
function killProcessTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") {
    exec(`taskkill /pid ${child.pid} /T /F`);
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  }
}

/** What a caller gets told once a run finishes - used to email scheduled reports. */
export interface RunOutcome {
  runId: string;
  status: RunStatus;
  durationMs: number;
  counts: RunCounts;
  hasReport: boolean;
  specCount: number;
}

/**
 * Thrown when a run is asked for while another is starting or running. The
 * host has room for one Playwright browser at a time: on Render's free plan a
 * second one alongside the first runs it out of memory, and the restart kills
 * both runs and leaves their records stuck. The Dashboard shows this message.
 */
export class RunInProgressError extends AppError {
  constructor() {
    super(409, "Another run is already in progress. Wait for it to finish, then run again.");
  }
}

// Set while a run is starting up, before it is in activeRuns: startup awaits
// the database and the spec list first, so without this two clicks landing
// together could both get through the activeRuns check.
let runStarting = false;

export async function startRun(
  config: StartRunConfig,
  io: Server,
  onComplete?: (outcome: RunOutcome) => void | Promise<void>,
): Promise<{ runId: string }> {
  if (runStarting || activeRuns.size > 0) throw new RunInProgressError();
  runStarting = true;
  try {
    // A watched ("headed") browser needs a screen, which only exists when
    // Claritas runs on someone's own computer. The hosted server has none, so
    // it always runs headless, even if an older page still asks otherwise.
    const effective = env.nodeEnv === "production" ? { ...config, headless: true } : config;
    return await launchRun(effective, io, onComplete);
  } finally {
    runStarting = false;
  }
}

async function launchRun(
  config: StartRunConfig,
  io: Server,
  onComplete?: (outcome: RunOutcome) => void | Promise<void>,
): Promise<{ runId: string }> {
  const runId = generateRunId();
  const startedAt = new Date();

  // Scheduled runs have no socket to join: nobody is watching when they
  // start. They still stream into the run's room for anyone who opens the
  // dashboard mid-run.
  if (config.socketId) {
    io.sockets.sockets.get(config.socketId)?.join(roomFor(runId));
  }

  await createRun({
    runId,
    specIds: config.specIds,
    environment: config.environment,
    headless: config.headless,
    startedAt,
    trigger: config.trigger,
    scheduleId: config.scheduleId,
    scheduleName: config.scheduleName,
  });

  const startedEvent: RunStartedEvent = {
    runId,
    specIds: config.specIds,
    specCount: config.specIds.length,
    environment: config.environment,
    headless: config.headless,
    startedAt: startedAt.toISOString(),
  };
  io.to(roomFor(runId)).emit("run:started", startedEvent);

  // Runs concurrently with the actual test run, not before it - awaited
  // only once the run finishes, so it never adds to the run's duration.
  const healthPromise = checkEnvironmentHealth(healthUrlFor(config.environment));

  const specs = await discoverSpecs();
  const specFileNames = config.specIds
    .map((id) => specs.find((s) => s.id === id)?.fileName)
    .filter((f): f is string => Boolean(f));

  const runReportsDir = path.join(REPORTS_DIR, runId);
  await mkdir(runReportsDir, { recursive: true });
  const jsonOutputPath = path.join(runReportsDir, "results.json");

  const args = ["playwright", "test", ...specFileNames];
  if (!config.headless) args.push("--headed");
  // Explicit reporter list: global-setup's own console output also goes to
  // stdout, so the JSON reporter is redirected to its own file via
  // PLAYWRIGHT_JSON_OUTPUT_NAME below rather than mixed into stdout, where
  // it would be unparseable alongside everything else sharing that stream.
  args.push("--reporter=list,json,html");
  // Forced to 1 regardless of the bundled suite's own config (which
  // defaults to 4 workers when CI isn't set, and Render doesn't set it):
  // multiple concurrent Chromium instances comfortably exceed a free-tier
  // Render instance's 512MB RAM, which OOM-kills the whole Node process -
  // not just the test run, taking down the in-memory active-run registry
  // with it and permanently orphaning that run's DB record in "running".
  // One worker keeps peak memory to a single Chromium instance at a time.
  args.push("--workers=1");

  // Live view for runs someone started from the Dashboard. Scheduled runs
  // have nobody watching, so they don't spend the CPU on it.
  const liveView = config.trigger !== "scheduled" && env.liveViewPort > 0;

  const child = spawn("npx", args, {
    cwd: env.provisioE2ePath,
    shell: true,
    // Makes the child the leader of its own process group on POSIX, so
    // killProcessTree can signal the whole group instead of just this
    // one shell-wrapper process.
    detached: process.platform !== "win32",
    env: buildChildEnv({
      TARGET_ENV: config.environment,
      FORCE_COLOR: "1",
      PLAYWRIGHT_JSON_OUTPUT_NAME: jsonOutputPath,
      ...(liveView ? { CLARITAS_CDP_PORT: String(env.liveViewPort) } : {}),
    }),
  });

  const stopLiveView = liveView
    ? watchTestBrowser({
        port: env.liveViewPort,
        minFrameMs: env.liveViewMinFrameMs,
        onFrame: (frame) => {
          const event: RunFrameEvent = { runId, ...frame };
          io.to(roomFor(runId)).emit("run:frame", event);
        },
      })
    : () => {};

  const activeRun: ActiveRun = {
    child,
    startedAt: Date.now(),
    environment: config.environment,
    specCount: config.specIds.length,
    cancelled: false,
  };
  activeRuns.set(runId, activeRun);

  let outputBuffer = "";

  function streamChunk(type: "stdout" | "stderr") {
    return (data: Buffer) => {
      const text = data.toString();
      outputBuffer += text;
      // Colour codes stay in outputBuffer (the classifier strips its own copy)
      // but not in what the Dashboard's output panel is sent to display.
      const lines = text
        .split(/\r?\n/)
        .map(stripAnsi)
        .filter((line) => line.trim().length > 0);
      for (const line of lines) {
        const event: RunOutputEvent = { runId, line, type };
        io.to(roomFor(runId)).emit("run:output", event);
      }
    };
  }
  child.stdout?.on("data", streamChunk("stdout"));
  child.stderr?.on("data", streamChunk("stderr"));

  child.on("close", async (exitCode) => {
    stopLiveView();
    const cancelled = activeRuns.get(runId)?.cancelled ?? false;
    activeRuns.delete(runId);

    const completedAt = new Date();
    const durationMs = completedAt.getTime() - startedAt.getTime();
    const health = await healthPromise;

    const parsed = await parseJsonReport(jsonOutputPath);
    const counts: RunCounts = parsed?.counts ?? {
      passed: 0,
      failed: exitCode === 0 ? 0 : 1,
      skipped: 0,
      flaky: 0,
    };
    const failedSpecCount = parsed?.failedFiles.length ?? (exitCode === 0 ? 0 : specFileNames.length);

    const noTestsRan = counts.passed === 0 && counts.failed === 0 && counts.skipped === 0;

    let status: RunStatus;
    if (cancelled) status = "cancelled";
    else if (counts.failed > 0) status = "failed";
    // A nonzero exit with zero tests recorded anywhere means the process
    // died before any test could run - e.g. the local webServer never came
    // up. The JSON reporter's counts are all zero in that case too, which
    // would otherwise silently read as "passed".
    else if (exitCode !== 0 && noTestsRan) status = "failed";
    else if (counts.passed === 0 && counts.skipped > 0) status = "skipped";
    else status = "passed";

    let failureAnalysis: FailureAnalysis | undefined;
    if (status === "failed") {
      failureAnalysis = classifyFailure({
        output: outputBuffer,
        specCount: specFileNames.length,
        failedSpecCount,
        counts,
        health,
      });
    }

    const hasReport = await archiveReport(runId);
    // The report now lives in the database; this run's scratch folder
    // (its results.json) has done its job.
    await rm(runReportsDir, { recursive: true, force: true }).catch(() => {});

    await completeRun(runId, {
      status,
      completedAt,
      durationMs,
      exitCode: exitCode ?? -1,
      counts,
      failureAnalysis,
      healthProbe: health,
      hasReport,
    });

    const completedEvent: RunCompletedEvent = {
      runId,
      exitCode: exitCode ?? -1,
      durationMs,
      status,
      counts,
      hasReport,
      failureAnalysis,
      healthProbe: health,
    };
    io.to(roomFor(runId)).emit("run:completed", completedEvent);

    // Keep only the newest reports. Housekeeping: never allowed to fail the run.
    if (hasReport) {
      try {
        await pruneReports();
      } catch (err) {
        console.error("Couldn't clear out old reports:", err);
      }
    }

    // Deliberately last, and never allowed to throw: emailing a report is a
    // courtesy, not part of the run.
    try {
      await onComplete?.({
        runId,
        status,
        durationMs,
        counts,
        hasReport,
        specCount: config.specIds.length,
      });
    } catch (err) {
      console.error(`Post-run hook failed for ${runId}:`, err);
    }
  });

  return { runId };
}

export function stopRun(runId: string): boolean {
  const entry = activeRuns.get(runId);
  if (!entry) return false;
  entry.cancelled = true;
  killProcessTree(entry.child);
  return true;
}

export function getActiveRuns(): Array<{
  runId: string;
  environment: Environment;
  specCount: number;
  startedAt: string;
}> {
  return [...activeRuns.entries()].map(([runId, entry]) => ({
    runId,
    environment: entry.environment,
    specCount: entry.specCount,
    startedAt: new Date(entry.startedAt).toISOString(),
  }));
}
