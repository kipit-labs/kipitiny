import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { byDay, formatBytes, formatCpu, formatDate, formatDateTime, formatDuration, formatRate, liveState, serviceState, timeAgo, troubled } from "./format";

// vite.config.ts runs the tests in UTC and en-US; a test that needs another time zone sets it and this puts it back.
afterEach(() => {
  process.env.TZ = "UTC";
  vi.useRealTimers();
});

const NOW = "2026-10-01T12:00:00Z";
const ago = (seconds: number) => new Date(Date.parse(NOW) - seconds * 1000).toISOString();

describe("timeAgo", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  it("counts seconds under a minute", () => {
    expect(timeAgo(NOW)).toBe("0s ago");
    expect(timeAgo(ago(59))).toBe("59s ago");
  });

  it("rounds to minutes, then hours", () => {
    expect(timeAgo(ago(60))).toBe("1m ago");
    expect(timeAgo(ago(89))).toBe("1m ago");
    expect(timeAgo(ago(90))).toBe("2m ago");
    expect(timeAgo(ago(3600))).toBe("1h ago");
    expect(timeAgo(ago(5 * 3600))).toBe("5h ago");
  });

  it("gives the date from a day on", () => {
    expect(timeAgo(ago(86_400))).toBe("Sep 30, 2026");
  });

  it("never says 60m or 24h: it rounds before picking the unit", () => {
    expect(timeAgo(ago(3570))).toBe("1h ago");
    expect(timeAgo(ago(86_399))).toBe("Sep 30, 2026");
  });

  it("says 0s for a date a skewed clock puts in the future", () => {
    expect(timeAgo(ago(-30))).toBe("0s ago");
  });
});

describe("formatDate and formatDateTime", () => {
  it("write the month in letters", () => {
    expect(formatDate("2026-10-01T15:04:00Z")).toBe("Oct 1, 2026");
    expect(formatDateTime("2026-10-01T15:04:00Z")).toMatch(/^Oct 1, 2026, 3:04\sPM$/);
  });

  it("use the browser's time zone", () => {
    process.env.TZ = "Pacific/Auckland";
    expect(formatDate("2026-10-01T23:30:00Z")).toBe("Oct 2, 2026");
    expect(formatDateTime("2026-10-01T23:30:00Z")).toMatch(/^Oct 2, 2026, 12:30\sPM$/);
  });
});

describe("byDay", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  it("groups under Today, Yesterday, then the full date, keeping the order", () => {
    const items = [
      { id: 1, createdAt: "2026-10-01T11:00:00Z" },
      { id: 2, createdAt: "2026-10-01T00:00:00Z" },
      { id: 3, createdAt: "2026-09-30T23:59:59Z" },
      { id: 4, createdAt: "2026-09-28T08:00:00Z" },
      { id: 5, createdAt: "2026-09-28T07:00:00Z" },
    ];
    expect(byDay(items).map(([day, its]) => [day, its.map((i) => i.id)])).toEqual([
      ["Today", [1, 2]],
      ["Yesterday", [3]],
      ["Monday, September 28, 2026", [4, 5]],
    ]);
  });

  it("is empty without items", () => {
    expect(byDay([])).toEqual([]);
  });

  it("cuts days at the browser's midnight", () => {
    process.env.TZ = "Pacific/Auckland"; // NOW is Oct 2, 01:00 there
    expect(byDay([{ createdAt: "2026-10-01T13:00:00Z" }, { createdAt: "2026-10-01T10:30:00Z" }]).map(([day]) => day)).toEqual([
      "Today",
      "Yesterday",
    ]);
  });

  it("finds yesterday across a daylight saving change", () => {
    process.env.TZ = "Europe/Paris";
    vi.setSystemTime("2026-03-29T22:30:00Z"); // Mar 30, 00:30 there; Mar 29 had 23 hours
    expect(byDay([{ createdAt: "2026-03-29T10:00:00Z" }]).map(([day]) => day)).toEqual(["Yesterday"]);
  });
});

describe("serviceState", () => {
  const c = (state: string, more: { status?: string; health?: string } = {}) => ({ state, ...more });

  it("is not deployed without containers", () => {
    expect(serviceState([])).toBe("not deployed");
  });

  it("puts unhealthy, then starting, before the running state", () => {
    expect(serviceState([c("running", { health: "starting" }), c("running", { health: "unhealthy" })])).toBe("unhealthy");
    expect(serviceState([c("running"), c("running", { health: "starting" })])).toBe("starting");
  });

  it("is running when all run, degraded when only some do", () => {
    expect(serviceState([c("running", { health: "healthy" }), c("running")])).toBe("running");
    expect(serviceState([c("running"), c("exited", { status: "Exited (1) 2 minutes ago" })])).toBe("degraded");
  });

  it("is completed when every container exited 0", () => {
    expect(serviceState([c("exited", { status: "Exited (0) 5 seconds ago" })])).toBe("completed");
    expect(serviceState([c("exited", { status: "Exited (0) 1s ago" }), c("exited", { status: "Exited (1) 1s ago" })])).toBe("exited");
    expect(serviceState([c("exited")])).toBe("exited");
  });

  it("is the first container's state otherwise", () => {
    expect(serviceState([c("created"), c("exited")])).toBe("created");
  });
});

describe("liveState", () => {
  const running = { state: "running" };

  it("says previews only, stopped or asleep before looking at containers", () => {
    expect(liveState({ stopped: true, preview: "only", containers: [running] })).toBe("previews only");
    expect(liveState({ stopped: true, sleeping: true, containers: [running] })).toBe("stopped");
    expect(liveState({ stopped: false, sleeping: true, containers: [running] })).toBe("asleep");
  });

  it("ignores retired containers", () => {
    expect(liveState({ stopped: false, containers: [running, { state: "exited", retired: true }] })).toBe("running");
    expect(liveState({ stopped: false, containers: [{ state: "running", retired: true }] })).toBe("not deployed");
  });
});

describe("troubled", () => {
  it("flags the states that need attention", () => {
    for (const s of ["unhealthy", "degraded", "failed", "dead", "exited"]) expect(troubled(s), s).toBe(true);
    for (const s of ["running", "completed", "starting", "stopped", "not deployed", ""]) expect(troubled(s), s).toBe(false);
  });
});

describe("formatBytes", () => {
  it("counts bytes under a kilobyte", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
  });

  it("uses 1024 steps, one decimal under 10", () => {
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(10 * 1024)).toBe("10 KB");
    expect(formatBytes(500.4 * 1024)).toBe("500 KB");
    expect(formatBytes(1024 ** 2)).toBe("1.0 MB");
    expect(formatBytes(1.5 * 1024 ** 3)).toBe("1.5 GB");
    expect(formatBytes(1024 ** 4)).toBe("1.0 TB");
  });

  it("rounds before picking the unit: never 1024 KB", () => {
    expect(formatBytes(1024 ** 2 - 1)).toBe("1.0 MB");
    expect(formatBytes(1024 ** 3 - 100)).toBe("1.0 GB");
  });

  it("stops at terabytes", () => {
    expect(formatBytes(2048 * 1024 ** 4)).toBe("2048 TB");
  });
});

describe("formatCpu", () => {
  it("keeps one decimal under 10%, none above", () => {
    expect(formatCpu(0)).toBe("0.0%");
    expect(formatCpu(0.44)).toBe("0.4%");
    expect(formatCpu(9.94)).toBe("9.9%");
    expect(formatCpu(10)).toBe("10%");
    expect(formatCpu(12.5)).toBe("13%");
    expect(formatCpu(250)).toBe("250%");
  });
});

describe("formatRate", () => {
  it("is a size per second, rounded to whole bytes", () => {
    expect(formatRate(0)).toBe("0 B/s");
    expect(formatRate(511.6)).toBe("512 B/s");
    expect(formatRate(2048)).toBe("2.0 KB/s");
  });
});

describe("formatDuration", () => {
  it("counts milliseconds under a second", () => {
    expect(formatDuration(0)).toBe("0 ms");
    expect(formatDuration(999)).toBe("999 ms");
  });

  it("counts seconds with one decimal under a minute", () => {
    expect(formatDuration(1000)).toBe("1.0 s");
    expect(formatDuration(1240)).toBe("1.2 s");
    expect(formatDuration(59_900)).toBe("59.9 s");
  });

  it("counts minutes and seconds from a minute on", () => {
    expect(formatDuration(60_000)).toBe("1m 0s");
    expect(formatDuration(90_000)).toBe("1m 30s");
    expect(formatDuration(3_600_000)).toBe("60m 0s");
  });

  it("rounds before picking the unit: never 60.0 s or 1m 60s", () => {
    expect(formatDuration(59_999)).toBe("1m 0s");
    expect(formatDuration(119_600)).toBe("2m 0s");
  });
});
