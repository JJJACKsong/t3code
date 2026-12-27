/** Which of the requests that wait have their card on the page. */
export interface RequestPage {
  readonly shown: ReadonlyArray<string>;
  /** Came up after what was there before it, and was not in view yet. */
  readonly next: string | null;
}

export const EMPTY_REQUEST_PAGE: RequestPage = { shown: [], next: null };

const sameKeys = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((key, index) => key === b[index]);

/**
 * One more card would move the one in view, maybe under a finger on its way to a button, and an
 * answer cannot be taken back. So while an unanswered card is in view the others stay off the
 * page, and once it is dealt with they come up one at a time.
 */
export function stepRequestPage(
  page: RequestPage,
  keys: ReadonlyArray<string>,
  is: {
    readonly inView: (key: string) => boolean;
    /** An answer is on its way, or arrived. */
    readonly answered: (key: string) => boolean;
  },
): RequestPage {
  const left = keys.filter((key) => page.shown.includes(key));
  const open = left.filter((key) => !is.answered(key));
  const next =
    page.next !== null && open.includes(page.next) && !is.inView(page.next) ? page.next : null;
  const held = keys.find((key) => !left.includes(key));
  const step =
    held === undefined || next !== null || open.some(is.inView)
      ? { shown: left, next }
      : page.shown.length > 0 && open.length === 0
        ? { shown: keys.filter((key) => key === held || left.includes(key)), next: held }
        : { shown: keys, next: null };
  return step.next === page.next && sameKeys(step.shown, page.shown) ? page : step;
}

/** Puts a request on the page because the user asked to see it. */
export const showOnRequestPage = (page: RequestPage, key: string): RequestPage =>
  page.shown.includes(key) ? page : { shown: [...page.shown, key], next: key };
