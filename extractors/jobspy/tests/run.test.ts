import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

const spawnMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({
  spawn: spawnMock,
  default: { spawn: spawnMock },
}));

import {
  deriveIsRemoteFlag,
  parseJobSpyProgressLine,
  runJobSpy,
  toPostedDate,
} from "../src/run";

type FakeChild = EventEmitter & {
  stdout: PassThrough;
  stderr: PassThrough;
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  kill: ReturnType<typeof vi.fn>;
};

// A Python child that never exits on its own; it only closes when killed.
function makeHangingChild(): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.signalCode = null;
  child.kill = vi.fn((signal: NodeJS.Signals = "SIGTERM") => {
    child.signalCode = signal;
    setImmediate(() => child.emit("close", null, signal));
    return true;
  });
  return child;
}

describe("parseJobSpyProgressLine", () => {
  it("parses term_start progress lines", () => {
    const event = parseJobSpyProgressLine(
      'JOBOPS_PROGRESS {"event":"term_start","termIndex":1,"termTotal":3,"searchTerm":"engineer"}',
    );

    expect(event).toEqual({
      type: "term_start",
      termIndex: 1,
      termTotal: 3,
      searchTerm: "engineer",
    });
  });

  it("parses term_complete progress lines", () => {
    const event = parseJobSpyProgressLine(
      'JOBOPS_PROGRESS {"event":"term_complete","termIndex":2,"termTotal":3,"searchTerm":"frontend","jobsFoundTerm":17}',
    );

    expect(event).toEqual({
      type: "term_complete",
      termIndex: 2,
      termTotal: 3,
      searchTerm: "frontend",
      jobsFoundTerm: 17,
    });
  });

  it("returns null for malformed payloads", () => {
    expect(parseJobSpyProgressLine("JOBOPS_PROGRESS {bad json")).toBeNull();
    expect(parseJobSpyProgressLine("JOBOPS_PROGRESS {}")).toBeNull();
  });

  it("returns null for non-progress lines", () => {
    expect(parseJobSpyProgressLine("Found 20 jobs")).toBeNull();
  });

  it("maps remote-only workplace types to isRemote", () => {
    expect(deriveIsRemoteFlag(["remote"])).toBe(true);
  });

  it("does not force JobSpy remote filtering for hybrid or onsite selections", () => {
    expect(deriveIsRemoteFlag(["hybrid"])).toBeUndefined();
    expect(deriveIsRemoteFlag(["onsite"])).toBeUndefined();
    expect(deriveIsRemoteFlag(["remote", "hybrid"])).toBeUndefined();
    expect(deriveIsRemoteFlag(["remote", "hybrid", "onsite"])).toBeUndefined();
  });
});

describe("toPostedDate", () => {
  it("converts JobSpy epoch-millisecond dates to YYYY-MM-DD", () => {
    // 2026-12-03T00:00:00Z, as emitted by JobSpy's JSON output.
    expect(toPostedDate(1796256000000)).toBe("2026-12-03");
  });

  it("keeps date strings that are already calendar dates", () => {
    expect(toPostedDate("2026-12-01")).toBe("2026-12-01");
  });

  it("returns undefined for missing or invalid values", () => {
    expect(toPostedDate(null)).toBeUndefined();
    expect(toPostedDate(undefined)).toBeUndefined();
    expect(toPostedDate("")).toBeUndefined();
    expect(toPostedDate(Number.NaN)).toBeUndefined();
  });
});

describe("runJobSpy cancellation", () => {
  afterEach(() => {
    spawnMock.mockReset();
  });

  it("kills the in-flight Python scrape when shouldCancel turns true", async () => {
    const child = makeHangingChild();
    spawnMock.mockReturnValue(child);

    let cancelRequested = false;
    const resultPromise = runJobSpy({
      sites: ["indeed"],
      searchTerms: ["engineer"],
      location: "Toronto",
      shouldCancel: () => cancelRequested,
    });

    // Let the run reach the spawn, then request cancellation mid-scrape.
    await vi.waitFor(() => expect(spawnMock).toHaveBeenCalledTimes(1));
    cancelRequested = true;

    const result = await resultPromise;

    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    expect(result).toEqual({ success: true, jobs: [] });
  });

  it("does not spawn a scrape when already cancelled", async () => {
    const result = await runJobSpy({
      sites: ["indeed"],
      searchTerms: ["engineer"],
      location: "Toronto",
      shouldCancel: () => true,
    });

    expect(spawnMock).not.toHaveBeenCalled();
    expect(result).toEqual({ success: true, jobs: [] });
  });

  it("stops after the cancelled term without spawning the next one", async () => {
    const child = makeHangingChild();
    spawnMock.mockReturnValue(child);

    let cancelRequested = false;
    const resultPromise = runJobSpy({
      sites: ["indeed"],
      searchTerms: ["engineer", "designer"],
      location: "Toronto",
      shouldCancel: () => cancelRequested,
    });

    await vi.waitFor(() => expect(spawnMock).toHaveBeenCalledTimes(1));
    cancelRequested = true;
    await resultPromise;

    expect(spawnMock).toHaveBeenCalledTimes(1);
  });
});
