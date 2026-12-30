export const PAGE_ANNOTATION_CHANNEL = "preview:page-annotation";
export const PAGE_ANNOTATION_RESULT_CHANNEL = "preview:page-annotation-result";
export const PAGE_ANNOTATION_TYPE = "t3:preview-annotation";
export const PAGE_ANNOTATION_RESULT_TYPE = "t3:preview-annotation-result";

type LocationFields = { timecode?: string; region?: string; action?: string; cueId?: string };
export type PreviewPageAnnotation = LocationFields & {
  type: typeof PAGE_ANNOTATION_TYPE;
  requestId?: string;
  mode: "insert" | "send";
  text: string;
  metadata?: LocationFields & {
    source?: string;
    location?: string;
    itemId?: string;
    revision?: string;
    batchId?: string;
    items?: Array<{ id?: string; at?: string; text: string; data?: Record<string, unknown> }>;
  };
};
export type PreviewPageAnnotationResult = {
  type: typeof PAGE_ANNOTATION_RESULT_TYPE;
  requestId?: string;
  ok: boolean;
  status: "inserted" | "submitted" | "invalid" | "denied";
  error?: string;
};
function record(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype
  );
}
function short(value: unknown, max = 256): value is string {
  return typeof value === "string" && value.length <= max && !!value.trim();
}
const locations = ["timecode", "region", "action", "cueId"];
function fields(value: Record<string, unknown>, strings: string[], other: string[]) {
  return Object.keys(value).every(
    (key) => other.includes(key) || (strings.includes(key) && short(value[key])),
  );
}
export function annotationRequestId(value: unknown) {
  return record(value) && short(value.requestId) ? value.requestId : undefined;
}
export function isPreviewPageAnnotation(value: unknown): value is PreviewPageAnnotation {
  if (
    !record(value) ||
    value.type !== PAGE_ANNOTATION_TYPE ||
    !short(value.text, 4000) ||
    (value.mode !== "send" && value.mode !== "insert") ||
    !fields(value, ["requestId", ...locations], ["type", "mode", "text", "metadata"])
  )
    return false;
  const m = value.metadata;
  if (m === undefined) return true;
  if (
    !record(m) ||
    !fields(m, [...locations, "source", "location", "itemId", "revision", "batchId"], ["items"])
  )
    return false;
  if (
    m.items !== undefined &&
    (!Array.isArray(m.items) ||
      m.items.length > 256 ||
      !m.items.every(
        (item: unknown) =>
          record(item) &&
          fields(item, ["id", "at"], ["text", "data"]) &&
          short(item.text, 4000) &&
          (item.data === undefined || record(item.data)),
      ))
  )
    return false;
  try {
    const json = JSON.stringify(m, (_key, item: unknown) => {
      if (item !== null && typeof item === "object" && !Array.isArray(item) && !record(item))
        throw new TypeError("Expected JSON metadata");
      return item;
    });
    return json.length <= 65536 && new TextEncoder().encode(json).length <= 65536;
  } catch {
    return false;
  }
}
export function annotationResult(
  status: PreviewPageAnnotationResult["status"],
  requestId?: string,
): PreviewPageAnnotationResult {
  return {
    type: PAGE_ANNOTATION_RESULT_TYPE,
    status,
    ok: status === "submitted" || status === "inserted",
    ...(requestId ? { requestId } : {}),
  };
}
export function isPreviewPageAnnotationResult(
  value: unknown,
): value is PreviewPageAnnotationResult {
  return (
    record(value) &&
    value.type === PAGE_ANNOTATION_RESULT_TYPE &&
    fields(value, ["error", "requestId"], ["type", "status", "ok"]) &&
    (value.status === "submitted" ||
      value.status === "inserted" ||
      value.status === "invalid" ||
      value.status === "denied") &&
    value.ok === annotationResult(value.status).ok
  );
}
export function formatPreviewAnnotation(input: PreviewPageAnnotation) {
  const m = input.metadata;
  return [
    [
      m?.location,
      input.timecode ?? m?.timecode,
      input.region ?? m?.region,
      input.action ?? m?.action,
      input.cueId ?? m?.cueId,
    ]
      .filter(Boolean)
      .join(" · "),
    input.text.trim(),
  ]
    .filter(Boolean)
    .join("\n");
}
export function isTrustedPreviewOrigin(origin: string, configured: readonly string[] = []) {
  const url = URL.parse(origin);
  return (
    !!url &&
    url.origin === origin &&
    ["https:", "http:"].includes(url.protocol) &&
    (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      configured.some((item) => URL.parse(item)?.origin === origin))
  );
}
