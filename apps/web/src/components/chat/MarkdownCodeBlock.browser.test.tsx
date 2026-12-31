import { Suspense } from "react";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import "../../index.css";

import {
  DIFF_WORKER_AST_LRU_CACHE_SIZE,
  DIFF_WORKER_IDLE_TTL_MS,
  DIFF_WORKER_MAX_POOL_SIZE,
  resolveDiffWorkerPoolSize,
} from "../DiffWorkerPoolProvider";
import { ensureClientSettingsHydrated } from "../../hooks/useSettings";
import {
  __testing,
  MarkdownCodeBlock,
  MAX_HIGHLIGHT_CACHE_ENTRIES,
  MAX_HIGHLIGHT_CACHE_MEMORY_BYTES,
  SuspenseShikiCodeBlock,
} from "./MarkdownCodeBlock";
import { createBoundedMathResolver, MAX_MERMAID_MATH_CACHE_ENTRIES } from "./MermaidDiagram";

it("copies a fenced command without the fence's closing newline", async () => {
  await ensureClientSettingsHydrated();
  await using screen = await render(
    <MarkdownCodeBlock
      code={"sudo pacman -S patchelf\n"}
      language="bash"
      fenceTitle={null}
      theme="light"
      isStreaming={false}
    >
      <pre>
        <code>sudo pacman -S patchelf</code>
      </pre>
    </MarkdownCodeBlock>,
    { router: false }, // The code block reads no route state.
  );
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await screen.getByRole("button", { name: "Copy code" }).click();
  await vi.waitFor(() => expect(write).toHaveBeenCalledWith("sudo pacman -S patchelf"));
});

it("keeps line breaks and completed lines' DOM while streaming", async () => {
  const block = (code: string) => (
    <Suspense>
      <SuspenseShikiCodeBlock
        // oxlint-disable-next-line shadcn/no-unknown-classes -- the Markdown fence class that names the language
        className="language-ts"
        code={code}
        themeName="pierre-light"
        isStreaming
      />
    </Suspense>
  );
  await using screen = await render(block("const a = 1;\nconst b = 2;"), { router: false });
  const code = () => screen.container.querySelector(".chat-markdown-shiki code");
  await vi.waitFor(() => expect(code()?.textContent).toBe("const a = 1;\nconst b = 2;"));
  const firstLine = code()?.querySelector(".line");

  await screen.rerender(block("const a = 1;\nconst b = 2;\nconst c = 3;"));
  expect(code()?.textContent).toBe("const a = 1;\nconst b = 2;\nconst c = 3;");
  expect(code()?.querySelector(".line")).toBe(firstLine);
});

it("bounds diff worker pool, markdown highlight cache, and mermaid math cache", () => {
  expect(DIFF_WORKER_IDLE_TTL_MS).toBe(30_000);
  expect(DIFF_WORKER_MAX_POOL_SIZE).toBe(2);
  expect(DIFF_WORKER_AST_LRU_CACHE_SIZE).toBe(80);
  expect(resolveDiffWorkerPoolSize()).toBeLessThanOrEqual(2);

  expect(MAX_HIGHLIGHT_CACHE_ENTRIES).toBe(200);
  expect(MAX_HIGHLIGHT_CACHE_MEMORY_BYTES).toBe(12 * 1024 * 1024);
  const cache = __testing.highlightedCodeCache;
  cache.clear();
  for (let i = 0; i <= MAX_HIGHLIGHT_CACHE_ENTRIES; i += 1) {
    cache.set(`key-${i}`, `<pre>${i}</pre>`, 16);
  }
  expect(cache.get("key-0")).toBeNull();
  expect(cache.get(`key-${MAX_HIGHLIGHT_CACHE_ENTRIES}`)).toBe(
    `<pre>${MAX_HIGHLIGHT_CACHE_ENTRIES}</pre>`,
  );
  cache.clear();

  expect(MAX_MERMAID_MATH_CACHE_ENTRIES).toBe(200);
  let renders = 0;
  const resolve = createBoundedMathResolver((tex) => {
    renders += 1;
    return `<math><mi>${tex}</mi></math>`;
  });
  for (let i = 0; i < MAX_MERMAID_MATH_CACHE_ENTRIES; i += 1) {
    expect(resolve(`x_${i}`, 14)).not.toBeNull();
  }
  expect(renders).toBe(MAX_MERMAID_MATH_CACHE_ENTRIES);
  // Touching x_0 promotes it before x_1 is evicted.
  expect(resolve("x_0", 14)).not.toBeNull();
  expect(renders).toBe(MAX_MERMAID_MATH_CACHE_ENTRIES);
  expect(resolve("x_overflow", 14)).not.toBeNull();
  expect(renders).toBe(MAX_MERMAID_MATH_CACHE_ENTRIES + 1);
  // x_0 is still cached, x_1 was evicted.
  expect(resolve("x_0", 14)).not.toBeNull();
  expect(renders).toBe(MAX_MERMAID_MATH_CACHE_ENTRIES + 1);
  expect(resolve("x_1", 14)).not.toBeNull();
  expect(renders).toBe(MAX_MERMAID_MATH_CACHE_ENTRIES + 2);
  // Probe DOM node is cleared after measurement.
  const probes = [...document.body.querySelectorAll("div")].filter(
    (el) => el.style.left === "-9999px",
  );
  expect(probes.every((el) => el.innerHTML === "")).toBe(true);
});
