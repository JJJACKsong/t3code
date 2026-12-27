// oxlint-disable effecttsgo/global-date, effecttsgo/global-fetch -- a Node preload that stands in for the network; it runs before any Effect code.
/**
 * Preloaded into a fixture server with `node --import`: answers the issue queries the fake GitHub
 * host does not know, and lets every other request through to it.
 */
const HOST = "bench.test";
const SCOPE = "bench/project";
const viewer = { __typename: "User", login: "bench", name: "Bench", avatarUrl: "" };

const day = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const list = <A>(nodes: ReadonlyArray<A>) => ({
  nodes,
  totalCount: nodes.length,
  pageInfo: { hasNextPage: false, hasPreviousPage: false, endCursor: null, startCursor: null },
});

const ISSUES = [
  { number: 42, title: "导入到一半断网，重开后又从头来", labels: ["缺陷", "导入"], age: 0.2 },
  { number: 40, title: "周报的图表在深色下看不清数字", labels: ["缺陷"], age: 1 },
  {
    number: 37,
    title:
      "想在导出之前先看一眼每一页会怎么分，尤其是带很长表格和脚注的那几页，免得打印出来才发现断在中间",
    labels: ["想法"],
    age: 3,
  },
  { number: 31, title: "搜索支持拼音首字母", labels: ["想法", "搜索"], age: 9 },
].map((issue) => ({
  __typename: "Issue",
  id: `I_${issue.number}`,
  number: issue.number,
  title: issue.title,
  url: `https://${HOST}/${SCOPE}/issues/${issue.number}`,
  state: "OPEN",
  stateReason: null,
  author: viewer,
  createdAt: ago((issue.age + 1) * day),
  updatedAt: ago(issue.age * day),
  closedAt: null,
  assignees: list(issue.number === 42 ? [viewer] : []),
  labels: list(issue.labels.map((name) => ({ name, color: "d73a4a", description: null }))),
}));

const comment = (id: string, body: string, age: number) => ({
  id,
  author: viewer,
  body,
  createdAt: ago(age * day),
  url: `https://${HOST}/${SCOPE}/issues/42#${id}`,
  reactionGroups: [],
});

const detail = (issue: (typeof ISSUES)[number]) => ({
  ...issue,
  body: "导入大文件时网络断了几秒，进度回到 0。\n\n**怎么复现**\n\n1. 导入一份 300 MB 的文件\n2. 到一半关掉网络\n3. 重新打开应用\n\n应该从断的地方接着导。",
  viewerCanUpdate: true,
  viewerCanClose: true,
  viewerCanReopen: false,
  locked: false,
  activeLockReason: null,
  viewerCanComment: true,
  reactionGroups: [],
  comments: list([
    comment("c1", "同样的问题，每次都是网络切换的时候。", 0.8),
    comment("c2", "每 5 MB 存一次进度应该就够了，见 `src/import/resume.ts`。", 0.3),
  ]),
  closedByPullRequestsReferences: list([
    {
      number: 1,
      title: "导入断线后接着来",
      url: `https://${HOST}/${SCOPE}/pull/1`,
      state: "OPEN",
      isDraft: false,
      repository: { nameWithOwner: SCOPE },
    },
  ]),
  timelineItems: list([]),
});

const passOn = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.hostname !== HOST || url.pathname !== "/api/graphql") return passOn(input, init);
  const text = await request.clone().text();
  const { query = "", variables = {} } = JSON.parse(text) as {
    query?: string;
    variables?: { number?: number };
  };
  if (/query IssueSearch/.test(query)) {
    return Response.json({
      data: { search: list(ISSUES.map((issue) => ({ ...issue, comments: { totalCount: 2 } }))) },
    });
  }
  if (!/query Issue/.test(query)) return passOn(request);
  const issue = ISSUES.find((candidate) => candidate.number === variables.number) ?? ISSUES[0]!;
  return Response.json({
    data: {
      viewer,
      repository: {
        viewerPermission: "ADMIN",
        labels: list([{ name: "缺陷", color: "d73a4a", description: null }]),
        assignableUsers: list([viewer]),
        issue: detail(issue),
      },
    },
  });
};
