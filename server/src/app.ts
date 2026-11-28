import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import type { Server } from "socket.io";
import { env } from "./config/env";
import { REPORTS_DIR } from "./config/paths";
import { healthRouter } from "./routes/health.routes";
import { specsRouter } from "./routes/specs.routes";
import { createRunsRouter } from "./routes/runs.routes";
import { historyRouter } from "./routes/history.routes";
import { schedulesRouter } from "./routes/schedules.routes";
import { notFoundHandler, errorHandler } from "./middleware/errorHandler";

// Playwright's HTML report is a single page with its scripts, styles and test
// data built in (and its trace viewer runs workers from blob: URLs). Under the
// API's strict default policy (scripts only from separate files) the browser
// blocks all of that and the report opens blank, so the reports get a policy
// of their own. It replaces the default one on these responses only.
const reportSecurityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      fontSrc: ["'self'", "data:"],
      mediaSrc: ["'self'", "data:", "blob:"],
      connectSrc: ["'self'", "data:", "blob:"],
      workerSrc: ["'self'", "blob:"],
      frameSrc: ["'self'", "blob:"],
      objectSrc: ["'none'"],
    },
  },
});

export function createApp(io: Server) {
  const app = express();

  app.use(helmet());
  app.use(cors({ origin: env.clientOrigins }));
  if (env.nodeEnv !== "test") {
    app.use(morgan(env.nodeEnv === "development" ? "dev" : "combined"));
  }
  app.use(express.json());

  app.use("/api/health", healthRouter);
  app.use("/api/specs", specsRouter);
  app.use("/api/runs", createRunsRouter(io));
  app.use("/api/history", historyRouter);
  app.use("/api/schedules", schedulesRouter);
  app.use("/api/reports", reportSecurityHeaders, express.static(REPORTS_DIR));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
