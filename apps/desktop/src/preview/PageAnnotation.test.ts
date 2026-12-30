import { it, expect, vi } from "vite-plus/test";
import { pageAnnotationReceiver } from "./PageAnnotation.ts";
it("accepts only the same top window, rejects malformed messages and bounds bursts", () => {
  const origin = "http://localhost:4000";
  const view = { location: { origin }, performance: { now: () => 0 } } as Window;
  Object.assign(view, { top: view });
  const forward = vi.fn(),
    reply = vi.fn();
  const receive = pageAnnotationReceiver(view, forward, reply);
  const data = { type: "t3:preview-annotation", text: "note", mode: "insert" };
  const emit = (patch: Partial<MessageEvent>) =>
    receive({ source: view, origin, data, ...patch } as MessageEvent);
  emit({ source: null });
  emit({ origin: "null" });
  expect(forward).not.toHaveBeenCalled();
  emit({ data: { ...data, text: "" } });
  expect(reply).toHaveBeenCalledWith(origin, expect.objectContaining({ status: "invalid" }));
  for (let i = 0; i < 10; i++) emit({});
  expect(forward).toHaveBeenCalledTimes(9);
  expect(reply).toHaveBeenLastCalledWith(origin, expect.objectContaining({ status: "denied" }));
});
