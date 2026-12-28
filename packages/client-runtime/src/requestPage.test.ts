import { expect, it } from "vite-plus/test";

import { EMPTY_REQUEST_PAGE, showOnRequestPage, stepRequestPage } from "./requestPage.ts";

/** A page at whose end the cards stand, over a message box. */
function open(...asked: string[]) {
  let keys = asked;
  let inView: ReadonlyArray<string> = [];
  let answered: ReadonlyArray<string> = [];
  let page = EMPTY_REQUEST_PAGE;
  const step = () => {
    page = stepRequestPage(page, keys, {
      inView: (key) => inView.includes(key),
      answered: (key) => answered.includes(key),
    });
    return page.shown;
  };
  step();
  return {
    comes: (key: string) => ((keys = [...keys, key]), step()),
    goes: (key: string) => ((keys = keys.filter((other) => other !== key)), step()),
    see: (...cards: string[]) => ((inView = cards), step()),
    answer: (...cards: string[]) => ((answered = cards), step()),
    show: (key: string) => ((page = showOnRequestPage(page, key)), step()),
    /** Changes whenever a card that is on the page is moved by another. */
    under: (card: string) => page.shown.slice(page.shown.indexOf(card) + 1),
  };
}

it("does not move a card that is in view when another request comes", () => {
  const page = open("a");
  page.see("a");
  expect(page.under("a")).toEqual([]);
  expect(page.comes("b")).toEqual(["a"]);
  expect(page.comes("c")).toEqual(["a"]);
  expect(page.under("a")).toEqual([]);
});

it("adds a request at the end when no unanswered card is in view", () => {
  const page = open();
  expect(page.comes("a")).toEqual(["a"]);
  page.see("a");
  page.see();
  expect(page.comes("b")).toEqual(["a", "b"]);
});

it("brings up one at a time what came in the meantime", () => {
  const page = open("a");
  page.see("a");
  page.comes("b");
  page.comes("c");
  expect(page.answer("a")).toEqual(["a", "b"]);
  // Before the list has reported the new card as in view.
  expect(page.goes("a")).toEqual(["b"]);
  expect(page.see("b")).toEqual(["b"]);
  expect(page.goes("b")).toEqual(["c"]);
});

it("holds the others again while an answer that failed is to be given anew", () => {
  const page = open("a", "b");
  page.see("a", "b");
  page.answer("b");
  expect(page.comes("c")).toEqual(["a", "b"]);
  page.answer();
  expect(page.goes("a")).toEqual(["b"]);
});

it("shows the one the user goes to", () => {
  const page = open("a");
  page.see("a");
  page.comes("b");
  page.comes("c");
  expect(page.show("c")).toEqual(["a", "c"]);
});
