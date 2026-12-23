import { describe, expect, it, vi } from "vite-plus/test";
import {
  attachCrashScreen,
  crashReport,
  installCrashGuard,
  recordCrashBreadcrumb,
} from "./fatalCrashGuard";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Node cannot load the native Platform module.
vi.mock("react-native", () => ({ Platform: { OS: "android", Version: 35 } }));

describe("Android crash guard", () => {
  it("keeps eight send markers and strips secrets and payloads from native frames", () => {
    recordCrashBreadcrumb("send:start");
    for (let i = 0; i < 8; i++) recordCrashBreadcrumb("send:blur");
    const report = crashReport("global-error", {
      message: "Request failed: Authorization: Bearer secretValue",
      stack: [{ methodName: "send", file: "index.android.bundle", lineNumber: 2, column: 7 }],
      componentStack: "at Screen\nhttps://user:secretValue@example.org\nbody=privateText",
    });
    expect(report.match(/send:blur/g)).toHaveLength(8);
    expect(report).not.toMatch(/send:start|secretValue|privateText/);
    expect(report).toContain("send (index.android.bundle:2:7)");
    expect(report).toContain("at Screen");
  });

  it("still reports a failure when the thrown object cannot be inspected", () => {
    const broken = {
      get message() {
        throw new Error("unreadable");
      },
    };
    expect(crashReport("render", broken)).toContain("diagnostics unavailable");
  });

  it("only consumes a fatal exception with a mounted release screen on both RN pipelines", () => {
    const previous = vi.fn();
    const setGlobalHandler = vi.fn();
    const register = vi.fn();
    const runtime = {
      ErrorUtils: { getGlobalHandler: () => previous, setGlobalHandler },
      RN$registerExceptionListener: register,
    };
    installCrashGuard(true, runtime);
    expect(setGlobalHandler).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
    installCrashGuard(false, runtime);
    const handle = setGlobalHandler.mock.calls[0]![0];
    const notify = register.mock.calls[0]![0];
    const event = { isFatal: true, preventDefault: vi.fn() };
    const error = new Error("failed");
    handle(error, true);
    notify(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(previous).toHaveBeenCalledWith(error, true);
    const show = vi.fn();
    const detach = attachCrashScreen(show);
    try {
      handle(error, false);
      expect(previous).toHaveBeenCalledWith(error, false);
      handle(error, true);
      notify(event);
      expect(previous).toHaveBeenCalledTimes(2);
      expect(show).toHaveBeenCalledTimes(2);
      expect(event.preventDefault).toHaveBeenCalledOnce();
    } finally {
      detach();
    }
    handle(error, true);
    expect(previous).toHaveBeenCalledTimes(3);
  });
});
