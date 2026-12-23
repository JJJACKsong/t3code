import { Platform } from "react-native";

type Handler = (error: unknown, fatal?: boolean) => void;
type Runtime = {
  ErrorUtils?: { getGlobalHandler(): Handler; setGlobalHandler(handler: Handler): void };
  RN$registerExceptionListener?: (
    listener: (event: { isFatal: boolean; preventDefault(): void }) => void,
  ) => void;
};
type Source = "render" | "global-error" | "unhandled-rejection";
const trail: string[] = [];
let present: ((report: string) => void) | undefined;

export function recordCrashBreadcrumb(
  tag: "send:start" | "send:ok" | "send:blur" | "send:dismiss-kb" | "send:scroll",
) {
  if (Platform.OS !== "android") return;
  if (trail.length === 8) trail.shift();
  trail.push(`${new Date().toISOString()} ${tag}`);
  try {
    const { requireOptionalNativeModule } = require("expo") as typeof import("expo");
    requireOptionalNativeModule<{ recordCrashBreadcrumb?: (value: string) => void }>(
      "T3NativeControls",
    )?.recordCrashBreadcrumb?.(tag);
  } catch {
    // An older native build can still collect the JS trail.
  }
}

function redact(value: string) {
  return value
    .slice(0, 65536)
    .replace(/(?:https?|wss?|file):\/\/\S+/gi, "[url]")
    .replace(
      /\b(?:authorization|cookie|bearer|[\w-]*(?:token|secret|password|api[_-]?key)|prompt|message|body|content|text)\b["']?\s*(?:[:=]|\s)\s*[^\n]*/gi,
      "[redacted]",
    )
    .replace(/["'`][^"'\n`]+["'`]/g, "[redacted]")
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|eyJ)[\w.-]+|[\w-]{40,}/g, "[redacted]");
}

export function crashReport(source: Source, error: unknown, componentStack?: string | null) {
  try {
    const data = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
    const frames = Array.isArray(data.stack)
      ? data.stack
          .slice(0, 256)
          .map(
            (frame) => `at ${frame.methodName} (${frame.file}:${frame.lineNumber}:${frame.column})`,
          )
          .join("\n")
      : typeof data.stack === "string"
        ? data.stack
            .slice(0, 65536)
            .split("\n")
            .filter((line) => /^\s*(?:at |[^ ]*@)/.test(line))
            .join("\n")
        : "";
    const summary =
      typeof data.message === "string"
        ? data.message.slice(0, 1024).split("\n")[0]
        : "Unknown error";
    return [
      redact(`${typeof data.name === "string" ? data.name : "Error"}: ${summary}`),
      `${new Date().toISOString()} ${Platform.OS} ${Platform.Version} ${source} isFatal=${source !== "unhandled-rejection"}`,
      ...trail,
      redact(frames),
      redact(
        componentStack ?? (typeof data.componentStack === "string" ? data.componentStack : ""),
      ),
    ].join("\n");
  } catch {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- Diagnostic text must survive translation provider failures.
    return "Unexpected error (diagnostics unavailable)";
  }
}

export function saveCrashReport(report: string) {
  try {
    const { File, Paths } = require("expo-file-system") as typeof import("expo-file-system");
    new File(Paths.cache, "last-js-crash.txt").write(report);
  } catch {
    // Storage may itself be the failing subsystem.
  }
}

export function attachCrashScreen(show: (report: string) => void) {
  present = show;
  return () => {
    if (present === show) present = undefined;
  };
}

function handleFatal(error: unknown) {
  const report = crashReport("global-error", error);
  saveCrashReport(report);
  if (!present) return false;
  try {
    present(report);
    return true;
  } catch {
    return false;
  }
}

export function installCrashGuard(dev: boolean, runtime: Runtime = globalThis as Runtime) {
  if (dev) return;
  // RN's C++ exception pipeline can bypass ErrorUtils entirely.
  runtime.RN$registerExceptionListener?.((event) => {
    if (event.isFatal && typeof event.preventDefault === "function" && handleFatal(event)) {
      event.preventDefault();
    }
  });
  const utils = runtime.ErrorUtils;
  if (!utils) return;
  const previous = utils.getGlobalHandler();
  utils.setGlobalHandler((error, fatal) => {
    if (fatal === true && handleFatal(error)) return;
    previous(error, fatal);
  });
}
