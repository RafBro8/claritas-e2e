// Deliberately duplicated from server/src/types/index.ts rather than shared
// via a package - the server is CommonJS, the client is bundled by Vite,
// and a shared package would add build coupling this project doesn't need.
// Keep the two in sync by hand when either shape changes.

export interface Spec {
  id: string;
  fileName: string;
  title: string;
}

export type Environment = "local" | "live";

export type RunStatus = "running" | "passed" | "failed" | "skipped" | "cancelled";

export type FailureCategory = "ui-change" | "environment" | "unknown";

export interface FailureAnalysis {
  category: FailureCategory;
  confidence: number;
  signals: string[];
}

export interface HealthProbe {
  ok: boolean | null;
  checkedAt: string;
  statusCode?: number;
  error?: string;
}

export interface RunCounts {
  passed: number;
  failed: number;
  skipped: number;
  flaky: number;
}

export interface RunRecord {
  runId: string;
  specIds: string[];
  specCount: number;
  environment: Environment;
  headless: boolean;
  trigger: RunTrigger;
  scheduleId?: string;
  scheduleName?: string;
  status: RunStatus;
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
  exitCode?: number;
  counts?: RunCounts;
  failureAnalysis?: FailureAnalysis;
  healthProbe?: HealthProbe;
  hasReport: boolean;
}

export interface RunStartedEvent {
  runId: string;
  specIds: string[];
  specCount: number;
  environment: Environment;
  headless: boolean;
  startedAt: string;
}

export interface RunOutputEvent {
  runId: string;
  line: string;
  type: "stdout" | "stderr";
}

/** One frame of the test browser's screen, for the live view. */
export interface RunFrameEvent {
  runId: string;
  /** Base64 JPEG. */
  data: string;
  url: string;
}

export interface RunCompletedEvent {
  runId: string;
  exitCode: number;
  durationMs: number;
  status: RunStatus;
  counts: RunCounts;
  hasReport: boolean;
  failureAnalysis?: FailureAnalysis;
  healthProbe?: HealthProbe;
}

export type UserRole = "Product Owner" | "Business End User" | "Developer";

export type RunTrigger = "manual" | "scheduled";

export type CadenceType = "hourly" | "daily" | "weekdays" | "weekly" | "interval" | "days" | "custom";

export type IntervalUnit = "minutes" | "hours";

/** When a schedule fires, stored as parts the UI shows as plain choices; the server turns them into cron. */
export interface Cadence {
  type: CadenceType;
  minute?: number;
  hour?: number;
  dayOfWeek?: number;
  /** Interval only: run every this many minutes or hours. */
  every?: number;
  unit?: IntervalUnit;
  /** Days only: 0 (Sunday) - 6 (Saturday). */
  days?: number[];
  /** Only on schedules saved before Custom became plain choices; never shown. */
  expression?: string;
}

export interface SpecSelection {
  mode: "all" | "specific";
  specIds: string[];
}

export interface ScheduleLastRun {
  runId: string;
  status: RunStatus;
  startedAt: string;
  specCount: number;
  hasReport: boolean;
}

export interface ScheduleLastEmail {
  status: "sent" | "failed" | "skipped";
  at: string;
  detail?: string;
}

export interface ScheduleRecord {
  id: string;
  name: string;
  cadence: Cadence;
  timeZone: string;
  environment: Environment;
  specSelection: SpecSelection;
  emailTo: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  description: string;
  nextRunAt: string | null;
  lastRun?: ScheduleLastRun;
  lastEmail?: ScheduleLastEmail;
}
