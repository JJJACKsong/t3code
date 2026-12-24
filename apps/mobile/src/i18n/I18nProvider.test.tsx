// oxlint-disable t3code/no-mock-soup-in-tests -- React Native and GT native modules require doubles in jsdom tests.
import { RegistryContext } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  os: "android" as "android" | "ios",
  language: undefined as string | undefined,
  nativeLocales: ["en-US"] as string[],
  setLocaleCalls: [] as string[],
  preferencesAtom: null as unknown as Atom.Atom<AsyncResult.AsyncResult<{ language?: string }>>,
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return harness.os;
    },
  },
  View: (props: { children?: ReactNode }) => createElement("div", null, props.children),
}));

vi.mock("gt-react-native", () => ({
  getNativeLocales: () => harness.nativeLocales,
  setLocale: async (locale: string) => {
    harness.setLocaleCalls.push(locale);
  },
  GTProvider: (props: { children?: ReactNode }) =>
    createElement("div", { "data-gt-provider": "true" }, props.children),
}));

vi.mock("../state/preferences", () => ({
  get mobilePreferencesAtom() {
    return harness.preferencesAtom;
  },
}));

import { FormattingLocaleContext } from "./formattingLocale";
import { I18nProvider, useLanguagePreference } from "./I18nProvider";
import { use } from "react";

function renderProvider() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  harness.preferencesAtom = Atom.make(
    AsyncResult.success(harness.language === undefined ? {} : { language: harness.language }),
  );
  const registry = AtomRegistry.make();
  let observedLanguage: string | undefined;
  let observedFormat: string | undefined;

  function Probe() {
    observedLanguage = useLanguagePreference();
    observedFormat = use(FormattingLocaleContext);
    return null;
  }

  const root = createRoot(document.createElement("div"));
  return {
    async flush() {
      await act(async () => {
        root.render(
          createElement(
            RegistryContext.Provider,
            { value: registry },
            createElement(I18nProvider, null, createElement(Probe)),
          ),
        );
      });
      await act(async () => {
        await Promise.resolve();
      });
      return { observedLanguage, observedFormat };
    },
    unmount() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

const android = process.env.T3_MOBILE_TEST_PLATFORM === "android";

describe("I18nProvider", () => {
  beforeEach(() => {
    harness.os = android ? "android" : "ios";
    harness.language = undefined;
    harness.nativeLocales = ["en-US"];
    harness.setLocaleCalls = [];
  });

  it("uses the platform default locale when language preference is unset", async () => {
    const expected = android ? "zh" : "en";
    const view = renderProvider();
    try {
      const result = await view.flush();
      expect(result.observedLanguage).toBe(expected);
      expect(harness.setLocaleCalls).toEqual([expected]);
      expect(result.observedFormat).toBe(expected);
    } finally {
      view.unmount();
    }
  });

  it("respects explicit en preference on the current platform", async () => {
    harness.language = "en";
    const view = renderProvider();
    try {
      const result = await view.flush();
      expect(result.observedLanguage).toBe("en");
      expect(harness.setLocaleCalls).toEqual(["en"]);
      expect(result.observedFormat).toBe("en");
    } finally {
      view.unmount();
    }
  });

  it("respects explicit system preference on the current platform", async () => {
    harness.language = "system";
    harness.nativeLocales = ["ja-JP"];
    const view = renderProvider();
    try {
      const result = await view.flush();
      expect(result.observedLanguage).toBe("system");
      expect(harness.setLocaleCalls).toEqual(["ja"]);
      expect(result.observedFormat).toBe("ja-JP");
    } finally {
      view.unmount();
    }
  });

  it("respects explicit zh preference on the current platform", async () => {
    harness.language = "zh";
    const view = renderProvider();
    try {
      const result = await view.flush();
      expect(result.observedLanguage).toBe("zh");
      expect(harness.setLocaleCalls).toEqual(["zh"]);
      expect(result.observedFormat).toBe("zh");
    } finally {
      view.unmount();
    }
  });
});
