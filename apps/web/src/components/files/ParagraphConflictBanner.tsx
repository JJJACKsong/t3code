import { buildParagraphConflictBlocks } from "@t3tools/client-runtime/manuscript";
import { T, useGT, Var } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

type ConflictChoice = "local" | "disk";

export function mergeConflictBlocks(
  blocks: ReturnType<typeof buildParagraphConflictBlocks>,
  choices: ReadonlyMap<number, ConflictChoice>,
): string {
  return blocks
    .map((block, index) => {
      if (block.kind === "same" || block.kind === "local-only") return block.local;
      if (block.kind === "disk-only") return block.disk;
      return choices.get(index) === "disk" ? block.disk : block.local;
    })
    .join("");
}

export function ParagraphConflictBanner(props: {
  readonly baseText: string;
  readonly localText: string;
  readonly diskText: string | null;
  readonly canWriteFiles: boolean;
  readonly isOverwriting: boolean;
  readonly onApplyMerged: (mergedText: string, diskText: string) => void;
  readonly onOverwriteAll: () => void;
  readonly onDropDraft: () => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [choices, setChoices] = useState<ReadonlyMap<number, ConflictChoice>>(() => new Map());

  const blocks =
    props.diskText === null
      ? []
      : buildParagraphConflictBlocks(props.baseText, props.localText, props.diskText);
  const conflictIndices = blocks.flatMap((block, index) =>
    block.kind === "conflict" ? [index] : [],
  );
  const autoMergedCount = blocks.filter(
    (block) => block.kind === "local-only" || block.kind === "disk-only",
  ).length;
  const allResolved =
    props.diskText !== null && conflictIndices.every((index) => choices.has(index));
  const hasDiffAvailable = props.diskText !== null && props.diskText !== props.localText;

  const choose = (index: number, choice: ConflictChoice) => {
    setChoices((current) => {
      const next = new Map(current);
      next.set(index, choice);
      return next;
    });
  };

  return (
    <div
      role="status"
      data-paragraph-conflict-banner=""
      className="shrink-0 border-b border-warning/20 bg-warning-surface text-xs"
    >
      <div className="flex flex-wrap items-center gap-2 px-3 py-1.5">
        <span className="min-w-48 flex-1 text-warning-foreground">
          {conflictIndices.length > 0 ? (
            <T>
              The file changed on disk (<Var>{conflictIndices.length}</Var> conflicting paragraphs).
            </T>
          ) : (
            <T>The file changed on disk while you were editing. Saving replaces that change.</T>
          )}
        </span>
        {hasDiffAvailable ? (
          <Button
            size="xs"
            variant="outline"
            onClick={() => setExpanded((current) => !current)}
            aria-expanded={expanded}
          >
            {expanded ? (
              <ChevronUpIcon className="size-3.5" />
            ) : (
              <ChevronDownIcon className="size-3.5" />
            )}
            {expanded ? <T>Hide comparison</T> : <T>Compare paragraphs</T>}
          </Button>
        ) : null}
        <Button
          size="xs"
          variant="outline"
          disabled={!props.canWriteFiles || props.isOverwriting}
          onClick={props.onOverwriteAll}
        >
          <T>Save</T>
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={props.isOverwriting}
          onClick={props.onDropDraft}
        >
          <T>Load the file and drop my changes</T>
        </Button>
      </div>

      {expanded && props.diskText !== null ? (
        <div
          data-paragraph-conflict-panel=""
          className="flex max-h-72 flex-col gap-2 overflow-y-auto border-t border-warning/20 bg-background px-3 py-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-muted-foreground">
            <span>
              <T>
                Auto-merged <Var>{autoMergedCount}</Var> non-conflicting changes. Resolve{" "}
                <Var>{conflictIndices.length}</Var> conflicts to apply.
              </T>
            </span>
            <Button
              size="xs"
              disabled={!props.canWriteFiles || props.isOverwriting || !allResolved}
              onClick={() =>
                props.onApplyMerged(mergeConflictBlocks(blocks, choices), props.diskText!)
              }
            >
              <T>Apply merged version</T>
            </Button>
          </div>
          {conflictIndices.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>No overlapping paragraphs. You can apply the merged version safely.</T>
            </p>
          ) : (
            conflictIndices.map((blockIndex, idx) => {
              const block = blocks[blockIndex]!;
              const selected = choices.get(blockIndex);
              return (
                <div
                  key={blockIndex}
                  data-conflict-block={blockIndex}
                  className="rounded-md border border-border bg-card p-2"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-2xs font-medium text-muted-foreground">
                      <T>
                        Conflict <Var>{idx + 1}</Var>
                      </T>
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        size="xs"
                        variant={selected === "local" ? "default" : "outline"}
                        onClick={() => choose(blockIndex, "local")}
                      >
                        <T>Keep mine</T>
                      </Button>
                      <Button
                        size="xs"
                        variant={selected === "disk" ? "default" : "outline"}
                        onClick={() => choose(blockIndex, "disk")}
                      >
                        <T>Use disk</T>
                      </Button>
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div
                      className={cn(
                        "rounded-sm border p-2",
                        selected === "local"
                          ? "border-primary/60 bg-accent/40"
                          : "border-border/70 bg-background",
                      )}
                    >
                      <div className="mb-1 text-2xs font-medium text-muted-foreground">
                        {gt`Your draft`}
                      </div>
                      <pre className="font-mono text-2xs leading-relaxed whitespace-pre-wrap text-foreground">
                        {block.local || gt`(deleted)`}
                      </pre>
                    </div>
                    <div
                      className={cn(
                        "rounded-sm border p-2",
                        selected === "disk"
                          ? "border-primary/60 bg-accent/40"
                          : "border-border/70 bg-background",
                      )}
                    >
                      <div className="mb-1 text-2xs font-medium text-muted-foreground">
                        {gt`Disk version`}
                      </div>
                      <pre className="font-mono text-2xs leading-relaxed whitespace-pre-wrap text-foreground">
                        {block.disk || gt`(deleted)`}
                      </pre>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}
