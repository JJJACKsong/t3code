import { initializeGT, GTProvider } from "gt-react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";
import gemini from "../components/mcp/logos/gemini.png";
import claude from "../components/mcp/logos/claude.png";
import { ExternalIdentity, externalModelLogo } from "./ExternalIdentity";

await initializeGT({ defaultLocale: "en", locales: ["en"] });
const external = {
  source: "manual",
  sourceTaskId: "one",
  provider: "Gemini",
  tool: "Voyager",
  requestedModel: "Neon",
};
it("shows a request without claiming execution", () => {
  const html = renderToStaticMarkup(
    <GTProvider locale="en" translations={{}}>
      <ExternalIdentity task={{ external }} />
    </GTProvider>,
  );
  expect(html).toContain("Gemini · Voyager");
  expect(html).toContain("Requested model Neon");
  expect(html).toContain("Model unconfirmed");
  expect(externalModelLogo({ external })).toBe(gemini);
});
it("keeps both labels and prefers evidence over the requested family", () => {
  const task = { external, executedModel: "Carbon" };
  const html = renderToStaticMarkup(
    <GTProvider locale="en" translations={{}}>
      <ExternalIdentity task={task} />
    </GTProvider>,
  );
  expect(html).toContain("Requested model Neon");
  expect(html).toContain("Confirmed model Carbon");
  expect(externalModelLogo(task)).toBe(gemini);
  expect(externalModelLogo({ external, executedModel: "Claude Sonnet" })).toBe(claude);
  expect(externalModelLogo({ external, executedModel: "unknown" })).toBeUndefined();
  expect(
    externalModelLogo({ external: { ...external, provider: "other", tool: "Gemini" } }),
  ).toBeUndefined();
});
