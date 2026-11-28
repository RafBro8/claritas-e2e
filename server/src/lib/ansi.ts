// Playwright runs with FORCE_COLOR, so its output is full of terminal colour
// codes. Those are stripped wherever the text is read by something other than
// a terminal: the failure classifier's pattern matching, and the Dashboard's
// live output panel, which would otherwise show them raw ("[2mRunning [22m").

// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\x1b\[[0-9;]*m/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, "");
}
