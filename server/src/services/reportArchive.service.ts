import { readdir, readFile, access } from "fs/promises";
import path from "path";
import { Readable } from "stream";
import { promisify } from "util";
import { gzip } from "zlib";
import mongoose from "mongoose";
import { env } from "../config/env";
import { Run } from "../models/Run";

const gzipAsync = promisify(gzip);

/**
 * Playwright writes each run's HTML report to playwright-report/ and
 * overwrites it on the next run, so it has to be kept somewhere else.
 *
 * That somewhere is MongoDB (GridFS), not the server's disk: on Render's
 * free plan the disk is wiped on every deploy and every time the idle
 * instance sleeps, which left "View report" pointing at nothing. Each file
 * of the report is stored gzip-compressed as "<runId>/<path>", only the
 * newest REPORTS_TO_KEEP runs' reports are kept, and older ones are deleted
 * along with their run's "View report" link.
 */

const BUCKET = "reports";

function bucket(): InstanceType<typeof mongoose.mongo.GridFSBucket> {
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db!, { bucketName: BUCKET });
}
function filesCollection() {
  return mongoose.connection.db!.collection(`${BUCKET}.files`);
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webm": "video/webm",
  ".zip": "application/zip",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};
export function contentTypeFor(filePath: string): string {
  return CONTENT_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

async function listFiles(dir: string, base = dir): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((e) => (e.isDirectory() ? listFiles(path.join(dir, e.name), base) : [path.join(dir, e.name)])),
  );
  return nested.flat();
}

/** Copies a finished run's report into the database. Returns whether a report was stored. */
export async function archiveReport(
  runId: string,
  sourceDir: string = path.join(env.provisioE2ePath, "playwright-report"),
): Promise<boolean> {
  try {
    await access(sourceDir);
  } catch {
    return false;
  }
  try {
    const files = await listFiles(sourceDir);
    if (files.length === 0) return false;
    for (const file of files) {
      const relative = path.relative(sourceDir, file).split(path.sep).join("/");
      const body = await gzipAsync(await readFile(file));
      await new Promise<void>((resolve, reject) => {
        Readable.from([body])
          .pipe(bucket().openUploadStream(`${runId}/${relative}`, { metadata: { runId, path: relative, contentType: contentTypeFor(relative), gzip: true } }))
          .on("finish", () => resolve())
          .on("error", reject);
      });
    }
    return true;
  } catch (err) {
    console.error(`Couldn't store the report for ${runId}:`, err);
    await deleteReport(runId).catch(() => {});
    return false;
  }
}

export async function deleteReport(runId: string): Promise<void> {
  const ids = await filesCollection().find({ "metadata.runId": runId }, { projection: { _id: 1 } }).toArray();
  await Promise.all(ids.map(({ _id }) => bucket().delete(_id)));
}

/**
 * Keeps the newest `keep` runs' reports and deletes the rest, marking those
 * runs as having no report so the app stops offering a link to them.
 * Returns the run ids whose reports were removed.
 */
export async function pruneReports(keep: number = env.reportsToKeep): Promise<string[]> {
  const runs = await filesCollection()
    .aggregate<{ _id: string }>([
      { $group: { _id: "$metadata.runId", newest: { $max: "$uploadDate" } } },
      { $sort: { newest: -1 } },
      { $skip: keep },
    ])
    .toArray();
  const removed = runs.map((r) => r._id);
  for (const runId of removed) await deleteReport(runId);
  if (removed.length) await Run.updateMany({ runId: { $in: removed } }, { $set: { hasReport: false } });
  return removed;
}

/**
 * Marks runs that say they have a report but have none stored, so they stop
 * showing a dead "View report" link. Runs once at startup; it covers the
 * reports Render's disk lost before they were kept in the database.
 */
export async function reconcileReports(): Promise<number> {
  const stored: string[] = await filesCollection().distinct("metadata.runId");
  const result = await Run.updateMany({ hasReport: true, runId: { $nin: stored } }, { $set: { hasReport: false } });
  return result.modifiedCount;
}

export interface StoredReportFile {
  /** The file's bytes, still gzip-compressed. */
  stream: NodeJS.ReadableStream;
  contentType: string;
}

/** One file of a stored report, or null if the run has no such file. */
export async function openReportFile(runId: string, relativePath: string): Promise<StoredReportFile | null> {
  const doc = await filesCollection().findOne({ filename: `${runId}/${relativePath}` }, { sort: { uploadDate: -1 } });
  if (!doc) return null;
  return { stream: bucket().openDownloadStream(doc._id), contentType: doc.metadata?.contentType ?? contentTypeFor(relativePath) };
}

export async function hasStoredReport(runId: string): Promise<boolean> {
  return (await filesCollection().countDocuments({ "metadata.runId": runId }, { limit: 1 })) > 0;
}
