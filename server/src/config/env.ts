import "dotenv/config";
import { parseOrigins } from "../lib/origins";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number(process.env.PORT ?? 4001),
  mongoUri: required("MONGODB_URI"),
  /** Browser origins allowed to call the API: one, or several comma-separated. */
  clientOrigins: parseOrigins(required("CLIENT_ORIGIN")),
  provisioE2ePath: required("PROVISIO_E2E_PATH"),
  // Pre-flight health-check targets. Left blank, the corresponding check is
  // simply skipped (HealthProbe.ok === null) rather than treated as a failure.
  provisioLocalHealthUrl: process.env.PROVISIO_LOCAL_HEALTH_URL || "",
  provisioLiveHealthUrl: process.env.PROVISIO_LIVE_HEALTH_URL || "",
  healthTimeoutMs: Number(process.env.HEALTH_TIMEOUT_MS ?? 8000),
  // Live view: the DevTools port the test browser opens on 127.0.0.1 so the
  // Dashboard can watch it (see liveView.service.ts). 0 turns live view off.
  // LIVE_VIEW_MIN_FRAME_MS caps the frame rate; raise it on a slow host.
  liveViewPort: Number(process.env.LIVE_VIEW_PORT ?? 9333),
  // How many runs' HTML reports to keep in the database; older ones are deleted.
  reportsToKeep: Number(process.env.REPORTS_TO_KEEP ?? 20),
  liveViewMinFrameMs: Number(process.env.LIVE_VIEW_MIN_FRAME_MS ?? 125),
  // Email for scheduled-run reports. Any SMTP provider works (a Gmail app
  // password, Resend, Mailgun...). Left unset, the app runs exactly as
  // before and simply records each report email as skipped instead of
  // failing a run over it.
  smtpHost: process.env.SMTP_HOST || "",
  smtpPort: Number(process.env.SMTP_PORT ?? 587),
  smtpUser: process.env.SMTP_USER || "",
  smtpPass: process.env.SMTP_PASS || "",
  mailFrom: process.env.MAIL_FROM || "",
  /** This API's own public URL, used to build report links inside emails. */
  publicUrl: process.env.PUBLIC_URL || "",
};
