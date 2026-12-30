import {
  annotationResult,
  annotationRequestId,
  isPreviewPageAnnotation,
  type PreviewPageAnnotation,
  type PreviewPageAnnotationResult,
} from "@t3tools/client-runtime/preview-annotation";

type Receiver = (
  origin: string,
  page: PreviewPageAnnotation,
) => PreviewPageAnnotationResult["status"];
const receivers = new Map<string, Receiver>();
export function subscribePageAnnotations(tab: string, receiver: Receiver) {
  receivers.set(tab, receiver);
  return () => {
    if (receivers.get(tab) === receiver) receivers.delete(tab);
  };
}

export function deliverPageAnnotation(tab: string, url: string, origin: unknown, value: unknown) {
  const id = annotationRequestId(value);
  if (!isPreviewPageAnnotation(value)) return annotationResult("invalid", id);
  const actual = URL.parse(url);
  if (
    typeof origin !== "string" ||
    !actual ||
    !["https:", "http:"].includes(actual.protocol) ||
    actual.origin !== origin
  )
    return annotationResult("denied", id);
  const status = receivers.get(tab)?.(origin, value) ?? "denied";
  return annotationResult(status, id);
}
