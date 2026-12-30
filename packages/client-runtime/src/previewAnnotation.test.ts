import { it, expect } from "vite-plus/test";
import {
  annotationResult,
  formatPreviewAnnotation,
  isPreviewPageAnnotation,
  isPreviewPageAnnotationResult,
  isTrustedPreviewOrigin,
  PAGE_ANNOTATION_TYPE,
} from "./previewAnnotation.ts";
const input = {
  type: PAGE_ANNOTATION_TYPE,
  mode: "insert",
  requestId: "r",
  text: "edit",
  timecode: "01:23",
  metadata: { region: "left", action: "cut", cueId: "42" },
} as const;
it("validates bounded messages and consistent acknowledgements", () => {
  expect(isPreviewPageAnnotation(input)).toBe(true);
  expect(formatPreviewAnnotation(input)).toBe("01:23 · left · cut · 42\nedit");
  for (const patch of [
    { text: " " },
    { text: "x".repeat(4001) },
    { mode: "auto" },
    { region: 3 },
    { extra: true },
    { metadata: { items: [{ text: "x", data: { note: "大".repeat(30000) } }] } },
  ])
    expect(isPreviewPageAnnotation({ ...input, ...patch })).toBe(false);
  const result = annotationResult("denied", "r");
  expect(isPreviewPageAnnotationResult(result)).toBe(true);
  expect(isPreviewPageAnnotationResult({ ...result, ok: true })).toBe(false);
});
it("trusts exact configured HTTP origins and loopback only", () => {
  for (const value of [
    "null",
    "file://",
    "https://localhost.evil",
    "https://example.org:8080",
    "ftp://localhost",
  ])
    expect(isTrustedPreviewOrigin(value, ["https://example.org"])).toBe(false);
  for (const value of [
    "http://[::1]:3000",
    "https://localhost",
    "http://127.0.0.1",
    "https://example.org",
  ])
    expect(isTrustedPreviewOrigin(value, ["https://example.org/page"])).toBe(true);
});
