import type { IssueSummary } from "@t3tools/contracts/issue";
import { issueStateName } from "@t3tools/client-runtime/issue-presentation";
import { part, plural, useGT, useMessages } from "gt-react-native";

/** Who has an issue and what was said on it, its state first. */
export function useIssueSentence(
  issue: Pick<IssueSummary, "assignees" | "commentCount" | "state">,
): string {
  const gt = useGT();
  const m = useMessages();
  const { assignees, commentCount, state } = issue;
  const names = assignees.map((person) => person.name ?? person.login).join(", ");
  const plainlyOpen = state.category === "open" && state.name.toLowerCase() === "open";
  return [
    plainlyOpen ? null : issueStateName(state.name, m),
    names
      ? gt`With ${{ names }}`
      : state.category === "open"
        ? gt({ context: "an issue nobody is assigned to" })`Nobody has it yet`
        : null,
    commentCount > 0
      ? gt`${plural(
          { count: commentCount },
          {
            one: part`${{ count: commentCount }} comment`,
            other: part`${{ count: commentCount }} comments`,
          },
        )}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
