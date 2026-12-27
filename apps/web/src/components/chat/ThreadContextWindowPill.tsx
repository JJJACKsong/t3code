import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { Link } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";

import { cn } from "../../lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import { contextWindowPillModel } from "./threadContextWindowPill.logic";

const RADIUS = 5.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

const RING_TONE_CLASS = {
  error: "stroke-error",
  warning: "stroke-warning",
  normal: "stroke-foreground/70",
} as const;

const LABEL_TONE_CLASS = {
  error: "text-error-foreground",
  warning: "text-warning-foreground",
  normal: "text-foreground",
} as const;

/**
 * Context and main-agent throughput beside the attachment button.
 */
export function ThreadContextWindowPill({
  environmentId,
  threadId,
  contextWindow,
  tps,
  subagentCount,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly contextWindow: ContextWindowSnapshot | null;
  readonly tps: number | null;
  readonly subagentCount: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const model = contextWindowPillModel(contextWindow);
  const displayLabel = model.label ?? gt`Token analytics`;
  const rate = tps === null ? null : tps.toLocaleString(locale, { maximumFractionDigits: 1 });
  const ringPercent = model.ringPercent;
  const dash = ringPercent === null ? 0 : (ringPercent / 100) * CIRCUMFERENCE;
  const ringClass =
    model.maxTokens === null ? "stroke-muted-foreground/40" : RING_TONE_CLASS[model.tone];

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/token-analytics"
            search={{ env: environmentId, thread: threadId }}
            aria-label={gt`Context window: ${{ label: displayLabel }}`}
            className="me-1 inline-flex max-w-[48%] shrink-0 items-center gap-1.5 overflow-hidden rounded-md px-1.5 py-1 text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        <span aria-hidden className="inline-flex size-3.5 shrink-0 items-center justify-center">
          <svg viewBox="0 0 14 14" className="size-3.5 -rotate-90" fill="none">
            <circle
              cx="7"
              cy="7"
              r={RADIUS}
              strokeWidth="2"
              className="stroke-muted-foreground/25"
            />
            {dash > 0 ? (
              <circle
                cx="7"
                cy="7"
                r={RADIUS}
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray={`${dash} ${CIRCUMFERENCE}`}
                className={cn("transition-[stroke-dasharray] duration-300", ringClass)}
              />
            ) : null}
          </svg>
        </span>
        <span className="hidden truncate tabular-nums @[28rem]/footer:inline-block">
          <span className="hidden text-muted-foreground @[46rem]/footer:inline">{gt`Context`}</span>
          <span aria-hidden className="hidden px-1 text-muted-foreground/60 @[46rem]/footer:inline">
            ·
          </span>
          <span
            className={cn(
              "font-medium",
              model.label === null ? "text-muted-foreground" : LABEL_TONE_CLASS[model.tone],
            )}
          >
            {displayLabel}
          </span>
        </span>
        {rate !== null ? (
          <span className="hidden shrink-0 whitespace-nowrap text-muted-foreground tabular-nums @[22rem]/footer:inline">
            {rate} TPS
          </span>
        ) : null}
        {subagentCount > 0 ? (
          <span className="hidden truncate text-muted-foreground tabular-nums @[50rem]/footer:inline-block">
            {subagentCount === 1 ? gt`· 1 subagent` : gt`· ${{ count: subagentCount }} subagents`}
          </span>
        ) : null}
      </TooltipTrigger>
      <TooltipPopup side="top" align="start">
        <div className="flex flex-col gap-0.5">
          <span className="font-medium text-foreground">{gt`Context window`}</span>
          {rate !== null ? (
            <span>{gt`Last turn average: ${{ rate }} output tokens/s (includes tool time)`}</span>
          ) : null}
          {model.usedTokens !== null ? (
            <span className="text-muted-foreground">
              {model.maxTokens !== null
                ? gt`${{ used: model.usedTokens.toLocaleString(locale) }} of ${{ max: model.maxTokens.toLocaleString(locale) }} tokens`
                : gt`${{ used: model.usedTokens.toLocaleString(locale) }} tokens used`}
            </span>
          ) : null}
          {model.remainingTokens !== null ? (
            <span className="text-muted-foreground">
              {gt`${{ tokens: model.remainingTokens.toLocaleString(locale) }} tokens remaining`}
            </span>
          ) : null}
          {model.autoCompactThreshold !== null ? (
            <span className="text-muted-foreground">
              {formatContextWindowCompactionMessage(model.autoCompactThreshold, m, locale)}
            </span>
          ) : null}
          {subagentCount > 0 ? (
            <span className="text-muted-foreground">
              {subagentCount === 1 ? gt`1 subagent` : gt`${{ count: subagentCount }} subagents`}
            </span>
          ) : null}
          <span className="text-muted-foreground">{gt`Click to open token analytics`}</span>
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
