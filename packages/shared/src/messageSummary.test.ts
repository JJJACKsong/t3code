import { expect, it } from "vite-plus/test";

import { markdownPreview, messageSummary } from "./messageSummary.ts";

it.each([
  ["\n---\n## Done\nSee [the PR](https://x.y/1). Two files changed.", "See the PR"],
  ["- `a` 写好了，检查都过了。还剩一处。", "a 写好了，检查都过了"],
  ["Upgraded to v1.2 e.g. faster starts", "Upgraded to v1.2 e.g. faster starts"],
  ["```ts\nconst a = 1;\n```\n主推哪一款？", "主推哪一款？"],
  ["## Only a heading", "Only a heading"],
  ["```\nonly code\n```", "only code"],
  [" \n---\n", null],
  ["**`a_b` is *done***, see <kbd>x</kbd>", "a_b is done, see x"],
  ["- [x] kept `*as is*` and \\*so\\*", "kept *as is* and *so*"],
  ["Uses snake_case_names and 2 * 3 * 4", "Uses snake_case_names and 2 * 3 * 4"],
])("reads one sentence out of %j", (text, summary) => {
  expect(messageSummary(text)).toBe(summary);
});

it("keeps one sentence short", () => {
  expect(messageSummary("字".repeat(500))).toBe(`${"字".repeat(160)}…`);
});

it("previews a plan as plain text", () => {
  expect(
    markdownPreview("## 步骤\n\n1. 改 `a.ts`\n- **测**一遍\n\n| 文件 | 行 |\n| --- | --- |\n> 完"),
  ).toBe("步骤\n1. 改 a.ts\n• 测一遍\n文件 · 行\n完");
});
