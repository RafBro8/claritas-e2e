import { MonitorPlay } from "lucide-react";
import { useRunFrame } from "../../hooks/useRunFrame";

interface Props {
  runId: string | null;
  isRunning: boolean;
}

/**
 * The test browser's screen, streamed while a run goes, so anyone on the
 * Dashboard can watch Playwright click through the app - including on the
 * hosted demo, where the browser runs on a server with no screen. The last
 * frame stays up after the run ends.
 */
export function LiveBrowser({ runId, isRunning }: Props) {
  const frame = useRunFrame(runId);

  let message: string | null = null;
  if (!frame) {
    if (!runId) message = 'Run a spec and watch the test browser click through the app here, live.';
    else if (isRunning) message = "Waiting for the test browser to open a page…";
    else message = "This run finished before the browser showed a page.";
  }

  return (
    <div className="flex flex-col rounded-xl border border-slate-800 bg-slate-900">
      <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
        <MonitorPlay className="h-4 w-4" aria-hidden="true" />
        Live browser
        {isRunning && frame && (
          <span className="ml-auto flex items-center gap-1.5 normal-case tracking-normal text-red-400">
            <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" aria-hidden="true" />
            Live
          </span>
        )}
        {!isRunning && frame && <span className="ml-auto normal-case tracking-normal text-slate-500">Run finished</span>}
      </div>
      <div className="p-3">
        {/* A browser-style address bar, so it reads as the test's own browser. */}
        <div className="mb-2 flex items-center gap-2 rounded-md bg-slate-950 px-3 py-1.5">
          <span className="flex gap-1" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-slate-700" />
            <span className="h-2.5 w-2.5 rounded-full bg-slate-700" />
            <span className="h-2.5 w-2.5 rounded-full bg-slate-700" />
          </span>
          <span className="truncate font-mono text-xs text-slate-400" data-testid="live-browser-url">
            {frame?.url ?? "about:blank"}
          </span>
        </div>
        <div className="relative aspect-video overflow-hidden rounded-md bg-slate-950">
          {frame ? (
            <img
              src={frame.src}
              alt={`The test browser, showing ${frame.url}`}
              className={`h-full w-full object-contain ${isRunning ? "" : "opacity-60"}`}
            />
          ) : (
            <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-slate-500">{message}</p>
          )}
        </div>
      </div>
    </div>
  );
}
