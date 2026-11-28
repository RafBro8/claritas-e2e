import { Router, type Request, type Response } from "express";
import { createGunzip } from "zlib";
import { openReportFile } from "../services/reportArchive.service";

export const reportsRouter = Router();

// Shown instead of a bare 404 when a report has been cleared out (only the
// newest few are kept) - typically reached from an older scheduled-run email.
const NO_LONGER_AVAILABLE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Report no longer available</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#020617;color:#cbd5e1;font:16px/1.5 system-ui,sans-serif">
<main style="max-width:28rem;padding:2rem;text-align:center">
<h1 style="color:#f8fafc;font-size:1.25rem">This report is no longer available</h1>
<p>Claritas keeps the reports from the most recent runs and clears out older ones. The run itself is still listed in Run History.</p>
</main></body></html>`;

/**
 * GET /api/reports/:runId/html/<file> - one file of a stored Playwright
 * report (the report page, its data, the trace viewer). Stored compressed, so
 * it's sent compressed to any browser that accepts it, and unpacked for any
 * that doesn't.
 */
async function sendReportFile(req: Request, res: Response): Promise<void> {
  const runId = String(req.params.runId);
  const rest = req.params.file;
  const relative = (Array.isArray(rest) ? rest.join("/") : String(rest ?? "")) || "index.html";

  const file = await openReportFile(runId, relative);
  if (!file) {
    if (relative.endsWith(".html")) res.status(404).type("html").send(NO_LONGER_AVAILABLE);
    else res.status(404).json({ error: "Report file not found" });
    return;
  }

  res.setHeader("Content-Type", file.contentType);
  // A stored report never changes, so browsers may keep it.
  res.setHeader("Cache-Control", "public, max-age=86400, immutable");
  res.setHeader("Vary", "Accept-Encoding");
  if (req.acceptsEncodings("gzip")) {
    res.setHeader("Content-Encoding", "gzip");
    file.stream.pipe(res);
  } else {
    file.stream.pipe(createGunzip()).pipe(res);
  }
}

reportsRouter.get(["/:runId/html", "/:runId/html/", "/:runId/html/*file"], async (req, res, next) => {
  try {
    await sendReportFile(req, res);
  } catch (err) {
    next(err);
  }
});
