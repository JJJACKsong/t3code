import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";
import { fleetTargets, routesFor, retryDelay, type Host } from "./targets.ts";
import { trend } from "./presentation.ts";
const host = (label: string): Host => ({
  label,
  id: EnvironmentId.make(label),
  enabled: true,
  connected: true,
  monitor: true,
  legacy: true,
  discover: true,
});
const a = host("a"),
  b = host("b"),
  c = host("c");
const lists = new Map(
  [a, b].map((h) => [h.id, [{ environmentId: c.id, label: "C via link", expired: false }]]),
);
it("deduplicates by environment, prefers direct, and keeps both single-hop hosts when disconnected", () => {
  const rows = fleetTargets([a, b, c], lists);
  expect(rows).toHaveLength(3);
  expect(routesFor(rows[2]!)).toEqual([c]);
  expect(routesFor(fleetTargets([a, b, { ...c, connected: false }], lists)[2]!)).toEqual([a, b]);
  expect(routesFor(fleetTargets([a, b, { ...c, enabled: false }], lists)[2]!)).toEqual([]);
});
it("skips unsupported relays and expired targets without probing them", () => {
  expect(routesFor(fleetTargets([{ ...a, monitor: false }, b], lists)[2]!)).toEqual([b]);
  const row = fleetTargets(
    [a],
    new Map([[a.id, [{ environmentId: c.id, label: "C", expired: true }]]]),
  )[1]!;
  expect(row.expired).toBe(true);
  expect(routesFor(row)).toEqual([]);
  expect([0, 1, 2, 9].map(retryDelay)).toEqual([15000, 30000, 60000, 300000]);
});
it("renders gaps without turning missing data into zero or connecting across sleep", () => {
  const point = { at: 1, cpu: 0, memory: null, busyTurns: 0, swap: null };
  expect(
    trend([point, { ...point, at: 1500001, cpu: 0.7 }], 30, "cpu", 3).map((point) => point.ratio),
  ).toEqual([0, null, 0.7]);
});
