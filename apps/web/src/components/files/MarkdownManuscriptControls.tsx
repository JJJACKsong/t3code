import { computeManuscriptStats, extractMarkdownOutline } from "@t3tools/client-runtime/manuscript";
import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import { BookOpenIcon, Code2Icon, Columns2Icon, ListTreeIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "~/components/ui/popover";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";

import type { MarkdownViewMode } from "./filePreviewMode";

export type MarkdownOutlineHeading = ReturnType<typeof extractMarkdownOutline>[number];

export const MANUSCRIPT_SPEECH_RATE_STORAGE_KEY = "t3code.manuscriptSpeechRate";
const SpeechRateSchema = Schema.Literals([260, 300, 340]);
export type SpeechRate = typeof SpeechRateSchema.Type;
const SPEECH_RATES: readonly SpeechRate[] = [260, 300, 340];

export function MarkdownModeToggle(props: {
  readonly mode: MarkdownViewMode;
  readonly onModeChange: (mode: MarkdownViewMode) => void;
}) {
  const gt = useGT();
  const handleValueChange = (values: string[]) => {
    const next = values[0];
    if (next === "source" || next === "split" || next === "reading") {
      props.onModeChange(next);
    }
  };
  return (
    <ToggleGroup
      aria-label={gt`Markdown view mode`}
      value={[props.mode]}
      onValueChange={handleValueChange}
      variant="segmented"
      size="segmented"
    >
      <SharedTooltipTrigger
        render={
          <ToggleGroupItem value="source" aria-label={gt`Source`}>
            <Code2Icon className="size-3.5" />
            <span className="hidden sm:inline">
              <T>Source</T>
            </span>
          </ToggleGroupItem>
        }
        label={gt`Show markdown source`}
      />
      <SharedTooltipTrigger
        render={
          <ToggleGroupItem value="split" aria-label={gt`Split`}>
            <Columns2Icon className="size-3.5" />
            <span className="hidden sm:inline">
              <T>Split</T>
            </span>
          </ToggleGroupItem>
        }
        label={gt`Edit side by side`}
      />
      <SharedTooltipTrigger
        render={
          <ToggleGroupItem value="reading" aria-label={gt`Reading`}>
            <BookOpenIcon className="size-3.5" />
            <span className="hidden sm:inline">
              <T>Reading</T>
            </span>
          </ToggleGroupItem>
        }
        label={gt`Show rendered markdown`}
      />
    </ToggleGroup>
  );
}

export function MarkdownOutlinePopover(props: {
  readonly markdown: string;
  readonly onSelectHeading: (heading: MarkdownOutlineHeading) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const headings = extractMarkdownOutline(props.markdown);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        render={
          <PopoverTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="shrink-0"
                aria-label={gt`Document outline`}
                data-markdown-outline-trigger=""
              >
                <ListTreeIcon className="size-3.5" />
              </Button>
            }
          />
        }
        label={gt`Document outline`}
      />
      <PopoverPopup align="end" width="sm" padding="compact" data-markdown-outline-popover="">
        <div className="flex items-center justify-between gap-2 px-2 pb-2">
          <PopoverTitle>
            <T>Outline</T>
          </PopoverTitle>
          <span className="text-2xs text-muted-foreground tabular-nums">{headings.length}</span>
        </div>
        {headings.length === 0 ? (
          <p className="px-2 py-3 text-xs text-muted-foreground">
            <T>No headings in this document.</T>
          </p>
        ) : (
          <nav aria-label={gt`Document headings`} className="max-h-80 overflow-y-auto">
            <ul className="flex flex-col gap-0.5">
              {headings.map((heading) => (
                <li key={heading.slug}>
                  <button
                    type="button"
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
                    )}
                    style={{ paddingInlineStart: `${Math.min(heading.level - 1, 5) * 12 + 8}px` }}
                    onClick={() => {
                      setOpen(false);
                      props.onSelectHeading(heading);
                    }}
                  >
                    <span className="min-w-0 flex-1 truncate">{heading.text}</span>
                    <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
                      L{heading.line}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </PopoverPopup>
    </Popover>
  );
}

export function ManuscriptStatusBar(props: {
  readonly markdown: string;
  readonly pendingSave: boolean;
  readonly changedOnDisk: boolean;
  readonly readOnly: boolean;
}) {
  const gt = useGT();
  const [speechRate, setSpeechRate] = useLocalStorage(
    MANUSCRIPT_SPEECH_RATE_STORAGE_KEY,
    300,
    SpeechRateSchema,
  );
  const stats = computeManuscriptStats(props.markdown, speechRate);
  const statusLabel = props.changedOnDisk
    ? gt`Conflict`
    : props.readOnly
      ? gt`Read-only`
      : props.pendingSave
        ? gt`Saving…`
        : gt`Saved`;

  return (
    <div
      data-manuscript-status-bar=""
      className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border/60 bg-background px-3 py-1 text-2xs text-muted-foreground"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums">
        <span>
          <T>
            <Var>{stats.chineseChars}</Var> chars
          </T>
        </span>
        <span>
          <T>
            <Var>{stats.englishWords}</Var> words
          </T>
        </span>
        <span>
          <T>
            <Var>{stats.paragraphs}</Var> paragraphs
          </T>
        </span>
      </div>
      <div className="flex items-center gap-2.5">
        <div className="flex items-center gap-1.5">
          <Select
            value={speechRate}
            onValueChange={(value) => {
              if (value === 260 || value === 300 || value === 340) setSpeechRate(value);
            }}
          >
            <SelectTrigger size="xs" variant="ghost" aria-label={gt`Speech rate`}>
              <SelectValue>
                {(value: SpeechRate) => (
                  <span className="tabular-nums">{gt`${{ rate: value }}/min`}</span>
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end">
              {SPEECH_RATES.map((rate) => (
                <SelectItem key={rate} value={rate}>
                  <span className="tabular-nums">{gt`${{ rate }} chars/min`}</span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <SharedTooltipTrigger
            render={
              <span className="font-mono text-foreground tabular-nums" data-manuscript-duration="">
                {stats.formattedDuration}
              </span>
            }
            label={gt`Estimated read-aloud duration`}
          />
        </div>
        <span
          className={cn(
            "shrink-0",
            props.changedOnDisk
              ? "text-warning-foreground"
              : props.pendingSave
                ? "text-foreground"
                : "text-muted-foreground",
          )}
          data-manuscript-save-status=""
        >
          {statusLabel}
        </span>
      </div>
    </div>
  );
}
