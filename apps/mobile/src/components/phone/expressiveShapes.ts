const POINTS = 144;

/** A circle whose edge rises and falls `lobes` times; `amount` 0 is the plain circle. */
export function lobedShape(lobes: number, amount: number, radius = 50): ReadonlyArray<number> {
  return Array.from(
    { length: POINTS },
    (_, index) => radius * (1 + amount * Math.cos((lobes * index * 2 * Math.PI) / POINTS)),
  );
}

/** The outline part way from one shape to another; `progress` may overshoot 1. */
export function shapePath(
  from: ReadonlyArray<number>,
  to: ReadonlyArray<number>,
  progress: number,
): string {
  "worklet";
  let path = "";
  for (let index = 0; index < from.length; index += 1) {
    const radius = from[index]! + (to[index]! - from[index]!) * progress;
    const angle = (index / from.length) * 2 * Math.PI;
    const x = (radius * Math.sin(angle)).toFixed(2);
    const y = (-radius * Math.cos(angle)).toFixed(2);
    path += `${index === 0 ? "M" : "L"}${x} ${y}`;
  }
  return `${path}Z`;
}

export const WAITING_SHAPE = lobedShape(9, 0.075);
export const CLEAR_SHAPE = lobedShape(8, 0.11);
export const BURST_SHAPE = lobedShape(12, 0.17, 53);

const ROOM_AVATAR = lobedShape(9, 0.09, 54);
const THREAD_AVATAR = lobedShape(4, 0, 54);
export const ROOM_AVATAR_PATH = shapePath(ROOM_AVATAR, ROOM_AVATAR, 1);
export const THREAD_AVATAR_PATH = shapePath(THREAD_AVATAR, THREAD_AVATAR, 1);

const WAVE_STRETCH = 4.2;
/** How far the wave travels to look the same again. */
export const WAVE_PERIOD = 2 * Math.PI * WAVE_STRETCH;
export const WAVE_WIDTH = 52;

/** The wave after it traveled `shift`. Its ends stay put, so both keep their round caps. */
export function wavePath(shift: number, width: number): string {
  "worklet";
  let path = "";
  for (let x = 2; x <= width - 2; x += 2) {
    path += `${x === 2 ? "M" : "L"}${x} ${(7 + 3.4 * Math.sin((x + shift) / WAVE_STRETCH)).toFixed(2)}`;
  }
  return path;
}
