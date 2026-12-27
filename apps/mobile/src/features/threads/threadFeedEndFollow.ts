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
