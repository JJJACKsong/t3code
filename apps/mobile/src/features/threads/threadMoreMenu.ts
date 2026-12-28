import type { AppBarMenuItem } from "../../components/ui/AppBar.types";

export type ThreadMoreSection = "look" | "chat" | "code" | "other";

const SECTIONS: ReadonlyArray<ThreadMoreSection> = ["look", "chat", "code", "other"];
const LOOK_ID = /^(open-files$|git-review$|git-linked-pr)/;
const CODE_ID = /^(git-|terminal-)/;

const sectionOf = (id: string): ThreadMoreSection =>
  LOOK_ID.test(id) ? "look" : CODE_ID.test(id) ? "code" : "other";

/** The rows of a menu without the unnamed groups that only draw a line between them. */
function rowsOf(items: ReadonlyArray<AppBarMenuItem>): ReadonlyArray<AppBarMenuItem> {
  return items.flatMap((item) =>
    "items" in item && item.inline && !item.title ? rowsOf(item.items) : [item],
  );
}

/**
 * Everything the bar's separate menus offer, in one menu. What no section claims goes last, so an
 * item added to one of those menus still shows.
 */
export function threadMoreItems(input: {
  readonly titles: Readonly<Record<ThreadMoreSection, string>>;
  /** What is done to the conversation itself. */
  readonly chat: ReadonlyArray<AppBarMenuItem>;
  readonly rest: ReadonlyArray<AppBarMenuItem>;
}): AppBarMenuItem[] {
  const rows: Record<ThreadMoreSection, AppBarMenuItem[]> = {
    look: [],
    chat: [...rowsOf(input.chat)],
    code: [],
    other: [],
  };
  for (const item of rowsOf(input.rest)) rows[sectionOf(item.id)].push(item);
  return SECTIONS.flatMap((section) =>
    rows[section].length === 0
      ? []
      : [{ id: section, title: input.titles[section], inline: true, items: rows[section] }],
  );
}
