import { expect, it } from "vite-plus/test";

import { messageSummary } from "./messageSummary.ts";

it.each([
  ["\n---\n## Done\nSee [the PR](https://x.y/1). Two files changed.", "See the PR"],
  ["- `a` 写好了，检查都过了。还剩一处。", "a 写好了，检查都过了"],
  ["Upgraded to v1.2 e.g. faster starts", "Upgraded to v1.2 e.g. faster starts"],
  ["```ts\nconst a = 1;\n```\n主推哪一款？", "主推哪一款？"],
  ["## Only a heading", "Only a heading"],
  ["```\nonly code\n```", "only code"],
  [" \n---\n", null],
])("reads one sentence out of %j", (text, summary) => {
  expect(messageSummary(text)).toBe(summary);
});

it("keeps one sentence short", () => {
  expect(messageSummary("字".repeat(500))).toBe(`${"字".repeat(160)}…`);
});
