import {
  annotationRequestId,
  annotationResult,
  isPreviewPageAnnotation,
  PAGE_ANNOTATION_TYPE,
  type PreviewPageAnnotation,
  type PreviewPageAnnotationResult,
} from "@t3tools/client-runtime/preview-annotation";

export function pageAnnotationReceiver(
  view: Window,
  forward: (origin: string, payload: PreviewPageAnnotation) => void,
  reply: (origin: string, result: PreviewPageAnnotationResult) => void,
) {
  let recent: number[] = [];
  return (event: MessageEvent) => {
    if (
      view !== view.top ||
      event.source !== view ||
      event.origin !== view.location.origin ||
      event.data?.type !== PAGE_ANNOTATION_TYPE
    )
      return;
    if (!/^https?:\/\//.test(event.origin)) return;
    const now = view.performance.now();
    recent = recent.filter((t) => now - t < 5000);
    if (recent.length >= 10)
      return reply(event.origin, annotationResult("denied", annotationRequestId(event.data)));
    recent.push(now);
    if (!isPreviewPageAnnotation(event.data))
      return reply(event.origin, annotationResult("invalid", annotationRequestId(event.data)));
    forward(event.origin, event.data);
  };
}
