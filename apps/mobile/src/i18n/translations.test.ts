import { getMessages, initializeGT, isMsg } from "gt-react-native/testing";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./locales";
import de from "./translations/de.json";
import en from "./translations/en.json";
import es from "./translations/es.json";
import fr from "./translations/fr.json";
import ja from "./translations/ja.json";
import ko from "./translations/ko.json";
import pl from "./translations/pl.json";
import ptBR from "./translations/pt-BR.json";
import ru from "./translations/ru.json";
import sv from "./translations/sv.json";
import zh from "./translations/zh.json";

const CATALOGS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  de,
  en,
  es,
  fr,
  ja,
  ko,
  pl,
  "pt-BR": ptBR,
  ru,
  sv,
  zh,
};
const isBranches = Schema.is(Schema.Record(Schema.String, Schema.Unknown));

/** The choices of every value a message takes, or null for one a component renders. */
function valuesOf(
  tree: unknown,
  values: Map<string, ReadonlyArray<string | number>> = new Map(),
): typeof values | null {
  if (!Array.isArray(tree)) return typeof tree === "string" ? values : null;
  for (const part of tree) {
    if (typeof part === "string") continue;
    if (!Array.isArray(part)) return null;
    const [name, kind, branches] = part;
    if (!isBranches(branches)) {
      if (!values.has(name)) values.set(name, [7]);
      continue;
    }
    values.set(name, kind === "select" ? Object.keys(branches) : [0, 1, 2, 5]);
    for (const branch of Object.values(branches)) {
      if (valuesOf(branch, values) === null) return null;
    }
  }
  return values;
}

/** What the engine renders when it cannot use the translation. */
const SOURCE = "the source message";

describe("translations", () => {
  const messages = Object.entries(en).flatMap(([key, tree]) => {
    const values = valuesOf(tree);
    return values !== null && values.size > 0 ? [{ key, tree, values }] : [];
  });

  it.each(SUPPORTED_LOCALES)("%s renders every message that takes a value", async (locale) => {
    initializeGT({ defaultLocale: DEFAULT_LOCALE, locale, translations: CATALOGS });
    const render = await getMessages();
    const fallenBack = messages.flatMap(({ key, tree, values }) => {
      const rounds = Math.max(...[...values.values()].map((choices) => choices.length));
      const failed = Array.from({ length: rounds }, (_, round) => {
        const message: unknown = {
          tree: locale === DEFAULT_LOCALE ? tree : SOURCE,
          values: Object.fromEntries(
            [...values].map(([name, choices]) => [name, choices[round % choices.length]]),
          ),
          formats: {},
          $_hash: key,
        };
        return isMsg(message) ? render(message) : SOURCE;
      }).includes(SOURCE);
      return failed ? [JSON.stringify(tree)] : [];
    });

    expect(messages.length).toBeGreaterThan(1000);
    expect(fallenBack).toEqual([]);
  });
});
