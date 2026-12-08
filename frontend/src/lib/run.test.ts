import { describe, expect, it } from "vitest";
import { layoutFlow } from "../components/live/moneyFlowLayout";
import { providerOutcome } from "../components/live/Scenes";
import { fileProblem } from "../pages/HomePage";
import { fallbackNote } from "./format";
import { deriveRun, runStageProgress, stageState, type RunEvent } from "./run";
import type { NetworkView } from "./types";

let seq = 0;
const ev = (type: string, data: unknown, case_id: string | null = null): RunEvent =>
  ({ seq: ++seq, at_utc: "2026-11-22T00:00:00Z", type, case_id, data });

const events: RunEvent[] = [
  ev("run.queued", { dataset: { name: "Demo" } }),
  ev("screening.started", { total: 1000 }),
  ev("screening.progress", { screened: 500, flagged: 9, histogram: [1], flagged_histogram: [0], sample: [] }),
  ev("screening.completed", { flagged: 9, selected: [] }),
  ev("case.started", { rank: 1, transaction: { transaction_id: "T1" }, timestamp: null }, "C1"),
  ev("agent.started", { node: "anomaly_detector" }, "C1"),
  ev("agent.completed", { node: "anomaly_detector", outcome: "OK", duration_ms: 5, view: { status: "COMPLETE" } }, "C1"),
  ev("agent.started", { node: "evidence_gatherer" }, "C1"),
];

describe("live run", () => {
  it("derives the current screen from the events received", () => {
    expect(deriveRun(events.slice(0, 1)).phase).toBe("waiting");
    const mid = deriveRun(events.slice(0, 3));
    expect([mid.phase, mid.screening.screened, mid.cases.length]).toEqual(["screening", 500, 0]);
  });

  it("derives each stage's state from real events", () => {
    const c = deriveRun(events).cases[0];
    expect([0, 1, 2].map((i) => stageState(c, i))).toEqual(["done", "running", "idle"]);
  });

  it("marks a failed agent instead of showing it as done", () => {
    const c = deriveRun([...events, ev("agent.completed", { node: "evidence_gatherer", outcome: "ERROR", view: {} }, "C1")]).cases[0];
    expect(stageState(c, 1)).toBe("error");
  });

  it("waits for selected cases to reach a phase before marking it settled", () => {
    const log = [
      ...events.slice(0, 3),
      ev("screening.completed", { flagged: 2, selected: [{ transaction_id: "T1" }, { transaction_id: "T2" }] }),
      ...events.slice(4),
      ev("case.completed", {}, "C1"),
    ];
    expect(runStageProgress(deriveRun(log), 4)).toEqual({ state: "running", finished: 1 });

    log.push(ev("case.started", { rank: 2, transaction: { transaction_id: "T2" } }, "C2"));
    expect(runStageProgress(deriveRun(log), 4)).toEqual({ state: "running", finished: 1 });

    log.push(ev("case.completed", {}, "C2"));
    expect(runStageProgress(deriveRun(log), 0).state).toBe("done");
    expect(runStageProgress(deriveRun(log), 1).state).toBe("error");
    expect(runStageProgress(deriveRun(log), 4).state).toBe("skipped");
  });

  it("waits for the validator when report generation needs review", () => {
    const log = [
      ...events,
      ev("agent.completed", { node: "explanation_generator", outcome: "ERROR" }, "C1"),
      ev("agent.started", { node: "output_validator" }, "C1"),
    ];
    expect(runStageProgress(deriveRun(log), 4)).toEqual({ state: "running", finished: 0 });
    log.push(ev("agent.completed", { node: "output_validator", outcome: "OK", view: { status: "COMPLETE" } }, "C1"));
    expect(runStageProgress(deriveRun(log), 4)).toEqual({ state: "error", finished: 1 });
  });
});

describe("honest labels", () => {
  it("does not call a rate limit a validation failure", () => {
    expect(fallbackNote("LLM HTTP 429 rate_limit_exceeded", 0)).toContain("rate limit");
    expect(fallbackNote("LLM HTTP 429 rate_limit_exceeded", 0)).not.toContain("validation");
    expect(fallbackNote(null, 1)).toContain("failed validation");
  });

  it("separates not connected from not found", () => {
    expect(providerOutcome("PROVIDER_ERROR", "raised EvidenceSourceNotConnected.")[0]).toBe("Not connected");
    expect(providerOutcome("NOT_FOUND")[0]).toBe("No record");
  });
});

describe("upload checks", () => {
  it("accepts CSV and JSON only", () => {
    expect(fileProblem({ name: "a.CSV", size: 10 })).toBeNull();
    expect(fileProblem({ name: "a.xlsx", size: 10 })).toContain("CSV");
    expect(fileProblem({ name: "a.csv", size: 9 * 1024 * 1024 })).toContain("8 MB");
  });
});

describe("money flow layout", () => {
  it("draws only stored transfers, flowing left to right", () => {
    const edge = (source: string, target: string, investigated = false) =>
      ({ source, target, investigated, patterns: [] });
    const view = { sender_account_id: "S", receiver_account_id: "R", nodes: [],
      edges: [edge("S", "R", true), edge("U", "S"), edge("R", "D")] } as unknown as NetworkView;
    const { nodes, links } = layoutFlow(view);
    const x = (id: string) => nodes.find((n) => n.id === id)!.x;
    expect(x("U")).toBeLessThan(x("S"));
    expect(x("S")).toBeLessThan(x("R"));
    expect(x("R")).toBeLessThan(x("D"));
    expect(links).toHaveLength(3);
  });
});
