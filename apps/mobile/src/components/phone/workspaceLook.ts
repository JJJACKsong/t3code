import { SCRATCH_PROJECT_SCOPE_KEY } from "@t3tools/client-runtime/state/project-grouping";
import { Hct, hexFromArgb } from "@material/material-color-utilities";

import { lobedShape, shapePath } from "./expressiveShapes";

const pathOf = (lobes: number, amount: number) => {
  const shape = lobedShape(lobes, amount);
  return shapePath(shape, shape, 1);
};
const CIRCLE = pathOf(0, 0);
const SHAPES = [
  pathOf(9, 0.08),
  pathOf(4, 0.07),
  pathOf(6, 0.09),
  pathOf(8, 0.09),
  pathOf(5, 0.09),
  pathOf(3, 0.07),
];
const HUES = 24;
const SCRATCH_HUE = 165;

function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value = Math.imul(value ^ text.charCodeAt(index), 0x01000193) >>> 0;
  }
  // The low bits alone barely mix, and both choices below read them.
  return (value ^ (value >>> 15)) >>> 0;
}

export interface WorkspaceLook {
  readonly path: string;
  readonly fill: string;
  readonly text: string;
}

/** A filled shape in this hue and what is written on it. */
export function shapeColors(hue: number, dark: boolean) {
  const color = (chroma: number, tone: number) => hexFromArgb(Hct.from(hue, chroma, tone).toInt());
  return {
    fill: dark ? color(36, 40) : color(24, 85),
    text: dark ? color(16, 95) : color(20, 20),
  };
}

/** The shape and colors of a workspace without an icon. Its key alone decides them. */
export function workspaceLook(key: string, dark: boolean): WorkspaceLook {
  const scratch = key === SCRATCH_PROJECT_SCOPE_KEY;
  const code = hash(key);
  const hue = scratch ? SCRATCH_HUE : (code % HUES) * (360 / HUES);
  return {
    path: scratch ? CIRCLE : SHAPES[Math.floor(code / HUES) % SHAPES.length]!,
    ...shapeColors(hue, dark),
  };
}

/** A short code such as "T3" stays whole; any other name gives its first character. */
export function shapeLetters(name: string): string {
  const title = name.trim();
  const code = /^[A-Z][A-Z0-9](?![A-Za-z0-9])/.exec(title);
  if (code) return code[0];
  return (
    [...title].find((char) => /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(char)) ?? "·"
  ).toLocaleUpperCase();
}
