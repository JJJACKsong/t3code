import { describe, expect, it } from "vite-plus/test";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { threadMoreItems } from "./threadMoreMenu";

const item = (id: string): AppBarMenuItem => ({ id, title: id, onPress: () => {} });
const group = (id: string, ...ids: string[]): AppBarMenuItem => ({
  id,
  inline: true,
  items: ids.map(item),
});
const titles = { look: "Look", chat: "Chat", code: "Code", other: "Other" };
const shape = (items: ReadonlyArray<AppBarMenuItem>) =>
  items.map((section) => [
    section.title,
    "items" in section ? section.items.map(({ id }) => id) : null,
  ]);

describe("threadMoreItems", () => {
  it("sorts every item of the separate menus into one section", () => {
    const items = threadMoreItems({
      titles,
      chat: [
        item("thread-agents"),
        item("pinThread"),
        { id: "snooze", title: "Snooze until", items: [item("tonight")] },
      ],
      rest: [
        item("git-status"),
        group("git-linked-prs", "git-linked-pr-1", "git-linked-prs-all"),
        item("git-review"),
        item("git-more"),
        group("terminals", "terminal-1", "terminal-new"),
        group("scripts", "script-lint"),
        item("open-files"),
        item("added-later"),
      ],
    });
    expect(shape(items)).toEqual([
      ["Look", ["git-linked-pr-1", "git-linked-prs-all", "git-review", "open-files"]],
      ["Chat", ["thread-agents", "pinThread", "snooze"]],
      ["Code", ["git-status", "git-more", "terminal-1", "terminal-new"]],
      ["Other", ["script-lint", "added-later"]],
    ]);
  });

  it("leaves out a section without items", () => {
    expect(shape(threadMoreItems({ titles, chat: [], rest: [item("git-review")] }))).toEqual([
      ["Look", ["git-review"]],
    ]);
  });
});
