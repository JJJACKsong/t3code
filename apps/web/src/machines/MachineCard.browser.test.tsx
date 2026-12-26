import "~/index.css";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";
import type { MachineSnapshot } from "@t3tools/contracts/machineMonitor";
import { render } from "../../test/render";
import { MachineCard } from "./MachineCard";

it("keeps a disconnected machine readable and expands its details in Chinese", async () => {
  const row = {
    id: EnvironmentId.make("box"),
    label: "Studio",
    direct: null,
    via: [],
    expired: false,
    status: "offline" as const,
    basic: {
      sampledAt: 1000,
      cpuUtilization: 0.5,
      cpuCount: 12,
      totalMemoryBytes: 16384,
      availableMemoryBytes: 8192,
    },
  };
  await using screen = await render(<MachineCard row={row} />, { locale: "zh" });
  const toggle = screen.getByRole("button", { name: /Studio/ });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  await expect.element(screen.getByText("50%")).toBeVisible();
  await toggle.click();
  await expect.element(screen.getByText("逻辑核心")).toBeVisible();
  await toggle.click();
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
});

it("switches trend windows and shows provider concurrency and GPU details", async () => {
  const id = EnvironmentId.make("test");
  const point = { at: 1700000000000, cpu: 0.73, memory: 0.5, swap: null, busyTurns: 1 };
  const sample: MachineSnapshot = {
    environmentId: id,
    platform: { os: "linux", arch: "x64" },
    version: "1",
    sampledAt: point.at,
    uptime: 600,
    serverUptime: 320,
    rss: 512 * 1024 ** 2,
    cpu: point.cpu,
    cores: 12,
    load: 1.5,
    totalMemory: 32 * 1024 ** 3,
    availableMemory: 14 * 1024 ** 3,
    swapUsed: null,
    swapTotal: null,
    diskFree: 548 * 1024 ** 3,
    diskTotal: 1024 ** 4,
    pressure: "none",
    thermal: "unknown",
    gpus: [
      {
        name: "NVIDIA GeForce RTX 5060 Ti",
        utilization: 0.62,
        usedBytes: 8 * 1024 ** 3,
        totalBytes: 16 * 1024 ** 3,
        temperatureC: 54,
      },
    ],
    runtime: {
      sessions: 2,
      busyTurns: 1,
      subagents: 1,
      providers: [{ name: "codex", sessions: 2, busyTurns: 1 }],
    },
    recent: [point],
    day: Array.from({ length: 144 }, (_, i) => ({
      ...point,
      at: point.at - (143 - i) * 600000,
      cpu: (i % 13) / 13,
      memory: 0.5 + (i % 30) / 100,
    })),
  };
  await using page = await render(
    <MachineCard
      row={{ id, label: "Studio", direct: null, via: [], expired: false, status: "online", sample }}
    />,
  );
  await expect.element(page.getByText("73%")).toBeVisible();
  await page.getByText("73%").click();
  const day = page.getByRole("button", { name: "24 hours" });
  await day.click();
  await expect.element(day).toHaveAttribute("aria-pressed", "true");
  await expect.element(page.getByText("codex", { exact: true })).toBeVisible();
  await expect.element(page.getByText("NVIDIA GeForce RTX 5060 Ti")).toBeVisible();
  await expect.element(page.getByText("512 MiB")).toBeVisible();
});
