import type { ReactNode } from "react";
import { useGT } from "gt-react";
import { isSafeHttpUrl } from "@t3tools/client-runtime/taskboard";
function inline(text: string) {
  const result: ReactNode[] = [];
  let start = 0;
  for (const match of text.matchAll(/\*\*[^*]+\*\*|\x60[^\x60]+\x60|https?:\/\/[^\s<>]+/gi)) {
    const token = match[0];
    result.push(text.slice(start, match.index));
    result.push(
      token.startsWith("*") ? (
        <strong key={match.index}>{token.slice(2, -2)}</strong>
      ) : token.startsWith("\x60") ? (
        <code key={match.index} className="rounded bg-muted px-1">
          {token.slice(1, -1)}
        </code>
      ) : isSafeHttpUrl(token) ? (
        <a
          key={match.index}
          href={token}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary underline"
          onClick={(e) => e.stopPropagation()}
        >
          {token}
        </a>
      ) : (
        token
      ),
    );
    start = match.index + token.length;
  }
  return [...result, text.slice(start)];
}
export function TaskboardNotes({
  text,
  disabled,
  onToggle,
}: {
  text: string;
  disabled: boolean;
  onToggle: (line: number) => void;
}) {
  const gt = useGT();
  const counts = new Map<string, number>();
  return text.split("\n").map((line, index) => {
    const heading = /^(#{1,3})\s+/.exec(line);
    const check = /^\s*- \[([ xX])\](?:\s+|$)/.exec(line);
    const bullet = /^\s*[-•] /.exec(line);
    const content = line.slice((heading ?? check ?? bullet)?.[0].length ?? 0);
    const Heading = heading?.[1] === "#" ? "h1" : heading?.[1] === "##" ? "h2" : "h3";
    const occurrence = counts.get(line) ?? 0;
    counts.set(line, occurrence + 1);
    const key = occurrence + ":" + line;
    return heading ? (
      <Heading key={key} className="font-semibold">
        {inline(content)}
      </Heading>
    ) : (
      <div key={key} className="min-h-[1lh] wrap-anywhere">
        {check ? (
          <input
            type="checkbox"
            disabled={disabled}
            aria-label={content || gt`Checklist item`}
            checked={check[1] !== " "}
            onClick={(e) => e.stopPropagation()}
            onChange={() => onToggle(index)}
            className="mr-2 accent-primary"
          />
        ) : bullet ? (
          "• "
        ) : null}
        {inline(content)}
      </div>
    );
  });
}
