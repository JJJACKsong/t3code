export const THREAD_FEED_MAINTAIN_SCROLL_AT_END = {
  animated: false,
  on: { dataChange: true, itemLayout: true, layout: true },
} as const;

/** On a phone a request, or what the work changed, stands under the last row and grows as it loads. */
export const PHONE_THREAD_FEED_MAINTAIN_SCROLL_AT_END = {
  animated: false,
  on: { ...THREAD_FEED_MAINTAIN_SCROLL_AT_END.on, footerLayout: true },
} as const;

// Re-arm end following only at the end itself: a release short of it, such as pulling to
// load earlier activity, must not snap back to the end.
export const THREAD_FEED_MAINTAIN_SCROLL_AT_END_THRESHOLD = 0;

export const BACK_TO_LATEST_MIN_DISTANCE = 420;
export const BACK_TO_LATEST_VIEWPORT_RATIO = 0.75;

/** Require a meaningful scroll away from the end so small drags or a short keyboard viewport do not cover the latest rows. */
export function isAwayFromChatEnd(input: {
  readonly atEnd: boolean;
  readonly distanceFromEnd: number;
  readonly scrollLength: number;
}): boolean {
  if (input.atEnd || input.scrollLength <= 0) return false;
  return (
    input.distanceFromEnd >
    Math.max(input.scrollLength * BACK_TO_LATEST_VIEWPORT_RATIO, BACK_TO_LATEST_MIN_DISTANCE)
  );
}
