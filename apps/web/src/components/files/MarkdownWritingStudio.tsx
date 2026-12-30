import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { splitMarkdown } from "@t3tools/shared/markdownChunks";
import { setMarkdownTaskChecked } from "@t3tools/shared/markdownTaskEdits";
import {
  applyMarkdownWritingAction,
  canRedoWritingHistory,
  canUndoWritingHistory,
  computeManuscriptStats,
  createWritingHistory,
  extractMarkdownHeadings,
  findActiveHeadingIndex,
  findMarkdownMatches,
  handleEnterKeyInMarkdown,
  pushWritingHistory,
  redoWritingHistory,
  replaceAllMarkdownMatches,
  replaceMarkdownMatch,
  undoWritingHistory,
  type MarkdownWritingAction,
  type TextSelection,
  type WritingEntry,
  type WritingHistoryState,
} from "@t3tools/shared/markdownWriting";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BoldIcon,
  CaseSensitiveIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CodeIcon,
  Columns2Icon,
  HeadingIcon,
  ItalicIcon,
  LinkIcon,
  ListChecksIcon,
  ListIcon,
  ListOrderedIcon,
  ListTreeIcon,
  MinusIcon,
  QuoteIcon,
  Redo2Icon,
  SearchIcon,
  StrikethroughIcon,
  Undo2Icon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useDeferredValue, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useClientSettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { useDebouncedValue } from "~/state/queries";
import { ChunkedMarkdown } from "./ChunkedMarkdown";
import {
  changeFileSaveSession,
  flushFileSaveSession,
  useFileSaveSession,
  type FilePendingListener,
  type FileSaveStatus,
  type FileSaveTarget,
} from "./fileSaveSessions";
import { FileSurfaceAction } from "./fileSurfaceChrome";
import { setProjectFileQueryData } from "./projectFilesQueryState";

interface StudioProps {
  target: FileSaveTarget;
  threadRef: ScopedThreadRef;
  workspaceMutationId: string | null;
  session: NonNullable<ReturnType<typeof useMarkdownWritingSession>>;
  status: FileSaveStatus;
  onChange: (value: string) => void;
  onSave: () => void;
}

function WritingPreview({
  target,
  threadRef,
  workspaceMutationId,
  text,
  onTask,
}: Pick<StudioProps, "target" | "threadRef" | "workspaceMutationId"> & {
  text: string;
  onTask: (source: string, markerOffset: number, checked: boolean) => void;
}) {
  const source = useDebouncedValue(text, 120);
  const math = useClientSettings((settings) => settings.mathRenderingEnabled);
  return (
    <div className="flex min-w-0 flex-1 flex-col border-l">
      <ChunkedMarkdown
        {...splitMarkdown(source, undefined, { math, mathHtmlBlocks: true })}
        cwd={target.cwd}
        relativePath={target.relativePath}
        threadRef={threadRef}
        workspaceMutationId={workspaceMutationId}
        onTaskListChange={({ markerOffset, checked }) => onTask(source, markerOffset, checked)}
      />
    </div>
  );
}

function WritingStats({ text, selection }: WritingEntry) {
  const gt = useGT();
  const { words, speakingSeconds, readingMinutes, paragraphs, selectionWords } =
    computeManuscriptStats(text, selection.start === selection.end ? undefined : selection);
  const minutes = Math.floor(speakingSeconds / 60);
  const seconds = speakingSeconds % 60;
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
      <span>{gt`${{ words }} words`}</span>
      {selectionWords !== undefined && (
        <strong className="font-medium text-primary">{gt`${{ selectionWords }} selected`}</strong>
      )}
      <span aria-hidden>·</span>
      <span>
        {minutes
          ? gt`Speaking time ${{ minutes }} min ${{ seconds }} sec`
          : gt`Speaking time ${{ seconds }} sec`}
      </span>
      <span aria-hidden>·</span>
      <span>{gt`Reading time ${{ readingMinutes }} min`}</span>
      <span aria-hidden>·</span>
      <span>{gt`${{ paragraphs }} paragraphs`}</span>
    </div>
  );
}

function Outline({
  text,
  cursor,
  jump,
}: {
  text: string;
  cursor: number;
  jump: (offset: number) => void;
}) {
  const gt = useGT();
  const headings = extractMarkdownHeadings(text);
  const active = findActiveHeadingIndex(headings, cursor);
  return (
    <nav
      aria-label={gt`Outline`}
      className="w-1/4 max-w-56 shrink-0 overflow-auto border-r bg-muted/20 p-2 text-xs"
    >
      <div className="px-2 py-2 font-medium text-muted-foreground">{gt`Outline`}</div>
      {!headings.length && <p className="px-2 text-muted-foreground">{gt`No headings`}</p>}
      {headings.map(({ text: title, level, offset }, index) => (
        <button
          type="button"
          key={offset}
          aria-current={active === index ? "location" : undefined}
          className="block w-full truncate rounded-md py-1.5 pr-2 text-left text-muted-foreground hover:bg-accent aria-[current=location]:bg-primary/10 aria-[current=location]:font-medium aria-[current=location]:text-primary"
          style={{ paddingLeft: level * 8 }}
          onClick={() => jump(offset)}
        >
          <bdi>{title}</bdi>
        </button>
      ))}
    </nav>
  );
}

const paperClass =
  // oxlint-disable-next-line shadcn/no-arbitrary-values -- The manuscript uses 1.8 line spacing for CJK prose.
  "h-full w-full max-w-[760px] scrollbar-gutter-both border-0 px-6 py-8 text-base leading-[1.8] whitespace-pre-wrap wrap-break-word";

function editorSelection(editor: HTMLTextAreaElement): TextSelection {
  return { start: editor.selectionStart, end: editor.selectionEnd };
}

// A textarea exposes offsets but no caret rect. Measure wrapped lines only on jumps.
function revealSelection(editor: HTMLTextAreaElement, selection: TextSelection) {
  editor.setSelectionRange(selection.start, selection.end);
  if (editor.scrollHeight <= editor.clientHeight) return;
  const mirror = editor.ownerDocument.createElement("div");
  mirror.className = editor.className;
  mirror.style.cssText = `position:absolute;visibility:hidden;height:auto;width:${editor.clientWidth}px;white-space:pre-wrap;overflow-wrap:break-word`;
  mirror.textContent = editor.value.slice(0, selection.start) + "\u200b";
  editor.parentElement?.append(mirror);
  const top = mirror.offsetHeight - Number.parseFloat(getComputedStyle(editor).paddingBottom);
  mirror.remove();
  if (top < editor.scrollTop + 32 || top > editor.scrollTop + editor.clientHeight - 16) {
    editor.scrollTop = top - editor.clientHeight / 3;
  }
}

function shortcut(event: KeyboardEvent): MarkdownWritingAction | "undo" | "redo" | undefined {
  const key = event.key.toLowerCase();
  if (event.metaKey || event.ctrlKey) {
    if (event.altKey) return;
    if (event.shiftKey) return key === "z" ? "redo" : key === "x" ? "strike" : undefined;
    const commands: Record<string, MarkdownWritingAction | "undo" | "redo"> = {
      z: "undo",
      y: "redo",
      b: "bold",
      i: "italic",
      k: "link",
      1: "h1",
      2: "h2",
      3: "h3",
    };
    return commands[key];
  }
  if (event.altKey && !event.shiftKey) {
    if (key === "arrowup") return "moveLineUp";
    if (key === "arrowdown") return "moveLineDown";
  }
  if (!event.altKey && key === "tab") return event.shiftKey ? "outdent" : "indent";
}

function manuscript(contents: string) {
  return {
    original: contents,
    text: contents.replace(/\r\n?/g, "\n"),
    newline: contents.match(/\r\n?|\n/)?.[0] ?? "\n",
  };
}

function startSession(key: string, contents: string) {
  const baseline = manuscript(contents);
  return { key, baseline, shown: contents, history: createWritingHistory(baseline.text) };
}

export function useMarkdownWritingSession(
  key: string,
  contents: string | undefined,
  writing: boolean,
  optimistic: boolean,
) {
  const [session, setSession] = useState<ReturnType<typeof startSession> | null>(null);
  const scrollPositions = useRef(new WeakMap<WritingEntry, number>());
  if (session?.key !== key) {
    if (writing && contents !== undefined) setSession(startSession(key, contents));
    else if (session) setSession(null);
    return null;
  }
  if (contents !== undefined && contents !== session.shown) {
    // Source edits and preview checkboxes update the same draft. Disk reloads start a new history.
    if (optimistic) {
      const entry = {
        text: manuscript(contents).text,
        selection: session.history.present.selection,
      };
      setSession({
        ...session,
        shown: contents,
        history: pushWritingHistory(session.history, entry, { force: true }),
      });
    } else {
      setSession(startSession(key, contents));
    }
  }
  const setHistory = (history: WritingHistoryState, shown?: string) => {
    setSession({ ...session, history, shown: shown ?? session.shown });
  };
  return { ...session, setHistory, scrollPositions };
}

export function MarkdownWritingSurface({
  onPendingChange,
  changedOnDisk,
  ...props
}: Omit<StudioProps, "status" | "onChange" | "onSave"> & {
  onPendingChange: FilePendingListener;
  changedOnDisk: boolean;
}) {
  const [status, setStatus] = useState<FileSaveStatus>("saved");
  const { target, session } = props;
  useFileSaveSession(target, onPendingChange, setStatus);
  return (
    <MarkdownWritingStudio
      {...props}
      status={changedOnDisk ? "failed" : status}
      onSave={() => flushFileSaveSession(target)}
      onChange={(raw) => {
        setProjectFileQueryData(
          target.environmentId,
          target.cwd,
          target.relativePath,
          raw,
          session.shown,
        );
        changeFileSaveSession(target, raw);
      }}
    />
  );
}

export function MarkdownWritingStudio({
  target,
  threadRef,
  workspaceMutationId,
  session,
  status,
  onChange,
  onSave,
}: StudioProps) {
  const gt = useGT();
  const [split, setSplit] = useLocalStorage("t3code.writing.split", false, Schema.Boolean);
  const [outline, setOutline] = useLocalStorage("t3code.writing.outline", false, Schema.Boolean);
  const [finding, setFinding] = useLocalStorage("t3code.writing.find", false, Schema.Boolean);
  const editor = useRef<HTMLTextAreaElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const replacement = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [replaceWith, setReplaceWith] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [matchIndex, setMatchIndex] = useState(0);
  const { history, setHistory, baseline, scrollPositions } = session;
  const { text, selection } = history.present;
  const [previousBaseline, setPreviousBaseline] = useState(baseline);
  if (baseline !== previousBaseline) {
    setPreviousBaseline(baseline);
    setMatchIndex(0);
  }
  const stats = useDeferredValue(history.present);
  const matches = findMarkdownMatches(text, finding ? query : "", caseSensitive);
  const current = Math.min(matchIndex, matches.length - 1);
  const match = matches[current];
  const highlight = useRef<HTMLDivElement>(null);
  const mountedBaseline = useRef<typeof baseline | null>(null);
  const pending = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- React assigns the controlled textarea value before its selection can be restored.
  useLayoutEffect(() => {
    if (!editor.current) return;
    if (mountedBaseline.current !== baseline || pending.current) {
      mountedBaseline.current = baseline;
      const top = scrollPositions.current.get(history.present);
      if (top === undefined && history.past.length > 0) revealSelection(editor.current, selection);
      else {
        editor.current.setSelectionRange(selection.start, selection.end);
        editor.current.scrollTop = top ?? 0;
      }
    }
    scrollPositions.current.set(history.present, editor.current.scrollTop);
    if (match && highlight.current) highlight.current.scrollTop = editor.current.scrollTop;
    pending.current = false;
  }, [baseline, history, selection, match, scrollPositions]);

  const commit = (next: WritingHistoryState, restore = true) => {
    if (next === history) return;
    if (editor.current) scrollPositions.current.set(history.present, editor.current.scrollTop);
    pending.current = restore && next.present !== history.present;
    const value = next.present.text;
    if (value === text) return setHistory(next);
    const raw =
      value === baseline.text
        ? baseline.original
        : baseline.newline === "\n"
          ? value
          : value.replaceAll("\n", baseline.newline);
    setHistory(next, raw);
    onChange(raw);
  };
  const edit = (entry: WritingEntry) => commit(pushWritingHistory(history, entry, { force: true }));
  const command = (action: MarkdownWritingAction | "undo" | "redo") => {
    const area = editor.current;
    if (!area) return;
    const range = editorSelection(area);
    area.focus({ preventScroll: true });
    if (action === "undo") commit(undoWritingHistory(history));
    else if (action === "redo") commit(redoWritingHistory(history));
    else edit(applyMarkdownWritingAction(text, range, action));
  };
  const onTask = useStableCallback((source: string, offset: number, checked: boolean) => {
    // The debounced preview may still point at a different task after text moved.
    if (source !== text) return;
    edit({ text: setMarkdownTaskChecked(text, offset, checked), selection });
  });
  const select = (range: TextSelection) => {
    if (editor.current) revealSelection(editor.current, range);
    setHistory(pushWritingHistory(history, { text, selection: range }));
  };
  const showFind = (replace: boolean) => {
    setFinding(true);
    queueMicrotask(() => (replace ? replacement : search).current?.select());
  };
  const closeFind = () => {
    setFinding(false);
    editor.current?.focus({ preventScroll: true });
  };
  const updateSearch = (value: string, sensitive: boolean) => {
    setQuery(value);
    setCaseSensitive(sensitive);
    setMatchIndex(0);
    const first = findMarkdownMatches(text, value, sensitive)[0];
    if (first) select(first);
  };
  const navigate = (delta: number) => {
    if (!matches.length) return;
    const index = (current + delta + matches.length) % matches.length;
    setMatchIndex(index);
    select(matches[index]!);
  };
  const replace = (all: boolean) => {
    if (current < 0) return;
    replacement.current?.focus({ preventScroll: true });
    if (all) {
      edit(replaceAllMarkdownMatches(text, query, replaceWith, caseSensitive));
      setMatchIndex(0);
    } else {
      const result = replaceMarkdownMatch(text, query, replaceWith, current, caseSensitive);
      const next = findMarkdownMatches(result.text, query, caseSensitive)[result.nextIndex];
      edit({ text: result.text, selection: next ?? result.selection });
      setMatchIndex(Math.max(0, result.nextIndex));
    }
  };
  const handleKey = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (key === "escape" && finding) closeFind();
    else if (mod && !event.altKey && !event.shiftKey && key === "s") onSave();
    else if (mod && !event.altKey && !event.shiftKey && (key === "f" || key === "h"))
      showFind(key === "h");
    else if (event.target === editor.current) {
      if (key === "enter" && !mod && !event.altKey && !event.shiftKey) {
        const entry = handleEnterKeyInMarkdown(text, editorSelection(editor.current));
        if (!entry) return;
        edit(entry);
      } else {
        const action = shortcut(event);
        if (!action) return;
        command(action);
      }
    } else if (key === "enter" && event.target === search.current)
      navigate(event.shiftKey ? -1 : 1);
    else if (key === "enter" && event.target === replacement.current) replace(false);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const tools: [MarkdownWritingAction | "undo" | "redo", string, LucideIcon][] = [
    ["undo", gt`Undo`, Undo2Icon],
    ["redo", gt`Redo`, Redo2Icon],
    ["heading", gt`Cycle heading`, HeadingIcon],
    ["bold", gt`Bold`, BoldIcon],
    ["italic", gt`Italic`, ItalicIcon],
    ["strike", gt`Strikethrough`, StrikethroughIcon],
    ["link", gt`Insert link`, LinkIcon],
    ["list", gt`Bulleted list`, ListIcon],
    ["orderedList", gt`Numbered list`, ListOrderedIcon],
    ["todo", gt`Task list`, ListChecksIcon],
    ["quote", gt`Block quote`, QuoteIcon],
    ["code", gt`Inline code`, CodeIcon],
    ["divider", gt`Horizontal rule`, MinusIcon],
    ["moveLineUp", gt`Move line up`, ArrowUpIcon],
    ["moveLineDown", gt`Move line down`, ArrowDownIcon],
  ];
  const failed = status === "failed";
  return (
    <section
      aria-label={gt({ context: "Markdown editor mode" })`Write`}
      data-keybinding-capture=""
      onKeyDown={handleKey}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex shrink-0 items-center gap-1 border-b border-border/60 px-2 py-1">
        <div className="flex min-w-0 flex-1 flex-wrap items-center">
          {tools.map(([action, label, Icon]) => (
            <FileSurfaceAction
              key={action}
              label={label}
              onPress={() => command(action)}
              disabled={
                action === "undo"
                  ? !canUndoWritingHistory(history)
                  : action === "redo" && !canRedoWritingHistory(history)
              }
            >
              <Icon className="size-3.5" />
            </FileSurfaceAction>
          ))}
        </div>
        <div className="flex shrink-0 items-center border-l pl-1">
          <FileSurfaceAction
            label={gt`Split preview`}
            pressed={split}
            onPress={() => setSplit(!split)}
          >
            <Columns2Icon className="size-3.5" />
          </FileSurfaceAction>
          <FileSurfaceAction
            label={gt`Outline`}
            pressed={outline}
            onPress={() => setOutline(!outline)}
          >
            <ListTreeIcon className="size-3.5" />
          </FileSurfaceAction>
          <FileSurfaceAction
            label={gt`Find and replace`}
            pressed={finding}
            onPress={() => (finding ? closeFind() : showFind(false))}
          >
            <SearchIcon className="size-3.5" />
          </FileSurfaceAction>
        </div>
      </div>
      {finding && (
        <div className="z-10 flex shrink-0 flex-wrap items-center gap-1 border-b bg-popover p-2 shadow-xs">
          <div className="flex min-w-0 flex-1 basis-72 items-center gap-1">
            <Input
              size="compact"
              ref={search}
              aria-label={gt`Find`}
              placeholder={gt`Find`}
              value={query}
              onChange={(event) => {
                updateSearch(event.currentTarget.value, caseSensitive);
              }}
            />
            <span className="whitespace-nowrap text-2xs text-muted-foreground tabular-nums">
              {current + 1} / {matches.length}
            </span>
            <FileSurfaceAction
              label={gt`Match case`}
              pressed={caseSensitive}
              onPress={() => {
                updateSearch(query, !caseSensitive);
              }}
            >
              <CaseSensitiveIcon />
            </FileSurfaceAction>
            <FileSurfaceAction
              label={gt`Previous match`}
              disabled={!matches.length}
              onPress={() => navigate(-1)}
            >
              <ChevronUpIcon />
            </FileSurfaceAction>
            <FileSurfaceAction
              label={gt`Next match`}
              disabled={!matches.length}
              onPress={() => navigate(1)}
            >
              <ChevronDownIcon />
            </FileSurfaceAction>
          </div>
          <div className="flex min-w-0 flex-1 basis-64 items-center gap-1">
            <Input
              size="compact"
              ref={replacement}
              aria-label={gt`Replace with`}
              placeholder={gt`Replace with`}
              value={replaceWith}
              onChange={(event) => setReplaceWith(event.currentTarget.value)}
            />
            <Button
              size="compact"
              variant="outline"
              disabled={!matches.length}
              onClick={() => replace(false)}
            >{gt`Replace`}</Button>
            <Button
              size="compact"
              variant="outline"
              disabled={!matches.length}
              onClick={() => replace(true)}
            >{gt`Replace all`}</Button>
            <FileSurfaceAction label={gt`Close find`} onPress={closeFind}>
              <XIcon />
            </FileSurfaceAction>
          </div>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {outline && (
          <Outline
            text={text}
            cursor={selection.start}
            jump={(offset) => {
              editor.current?.focus({ preventScroll: true });
              select({ start: offset, end: offset });
            }}
          />
        )}
        <div className="relative flex min-w-0 flex-1 justify-center overflow-hidden bg-muted/10">
          <textarea
            ref={editor}
            autoFocus
            data-file-content-focus
            data-workspace-focus-default
            aria-label={gt`Manuscript`}
            value={text}
            dir="auto"
            className={cn(
              paperClass,
              "resize-none bg-background text-foreground caret-primary outline-none focus:ring-1 focus:ring-ring/20 focus:ring-inset",
            )}
            onScroll={(event) => {
              scrollPositions.current.set(history.present, event.currentTarget.scrollTop);
              if (highlight.current) highlight.current.scrollTop = event.currentTarget.scrollTop;
            }}
            onSelect={(event) => {
              const area = event.currentTarget;
              const range = editorSelection(area);
              if (area.value === text) {
                const next = pushWritingHistory(history, { text, selection: range });
                if (next !== history) setHistory(next);
              }
            }}
            onChange={(event) => {
              const area = event.currentTarget;
              const inputType = (event.nativeEvent as InputEvent).inputType;
              commit(
                pushWritingHistory(
                  history,
                  { text: area.value, selection: editorSelection(area) },
                  {
                    force:
                      inputType === "insertFromPaste" ||
                      inputType === "insertFromDrop" ||
                      inputType === "deleteByCut",
                  },
                ),
                false,
              );
            }}
          />
          {match && (
            <div
              ref={highlight}
              aria-hidden
              dir="auto"
              className={cn(
                paperClass,
                "pointer-events-none absolute inset-y-0 overflow-hidden text-transparent select-none",
              )}
            >
              {text.slice(0, match.start)}
              <mark className="rounded-xs bg-primary/25 text-transparent">
                {text.slice(match.start, match.end)}
              </mark>
              {text.slice(match.end)}
              {"\u200b"}
            </div>
          )}
        </div>
        {split && (
          <WritingPreview
            target={target}
            threadRef={threadRef}
            workspaceMutationId={workspaceMutationId}
            text={text}
            onTask={onTask}
          />
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3 border-t border-border/60 px-3 py-1.5 text-2xs text-muted-foreground tabular-nums">
        <WritingStats {...stats} />
        <span role="status" className={failed ? "text-destructive" : undefined}>
          {failed
            ? gt`Save failed`
            : status === "saving"
              ? gt`Saving…`
              : status === "unsaved"
                ? gt`Unsaved`
                : gt`Saved`}
        </span>
      </div>
    </section>
  );
}
