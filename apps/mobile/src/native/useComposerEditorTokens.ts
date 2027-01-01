import { collectComposerInlineTokens } from "@t3tools/shared/composerInlineTokens";
import { markdownMathRanges } from "@t3tools/shared/markdownMath";
import { useMemo, useState } from "react";

import { collectComposerModelTokens } from "../lib/composerContext";
import type { SelectableMarkdownModel } from "./SelectableMarkdownText.types";

const NO_MODELS = new Map<string, SelectableMarkdownModel>();

// Advance from the last committed tokens so an abandoned render cannot confirm a trailing chip.
export function useComposerEditorTokens(
  text: string,
  models: ReadonlyArray<SelectableMarkdownModel>,
  plainText: boolean,
) {
  const value = plainText ? "" : text;
  const modelsBySource = useMemo(
    () => (plainText ? NO_MODELS : new Map(models.map((model) => [model.source, model]))),
    [models, plainText],
  );
  function collect(previous?: {
    tokens: ReturnType<typeof collectComposerInlineTokens>;
    modelTokens: ReturnType<typeof collectComposerModelTokens>;
  }) {
    return {
      value,
      modelsBySource,
      tokens: !value
        ? []
        : collectComposerInlineTokens(value, {
            findMath: markdownMathRanges,
            preserveTrailingFrom: previous?.tokens ?? [],
          }),
      modelTokens:
        modelsBySource.size === 0
          ? []
          : collectComposerModelTokens(value, modelsBySource, previous?.modelTokens),
    };
  }
  const [confirmed, setConfirmed] = useState(() => collect());
  if (confirmed.value !== value || confirmed.modelsBySource !== modelsBySource) {
    const next = collect(confirmed);
    setConfirmed(next);
    return next;
  }
  return confirmed;
}
