import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../lib/api";
import { STAGES, type RunEvent, type RunResult } from "../lib/run";
import { markRunStarted } from "../lib/useRunProgress";
import type { CaseRecord } from "../lib/types";
import { RunPage } from "./RunPage";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("shows the five original scenes once, even when the remaining results arrive together", async () => {
  vi.useFakeTimers();
  const log: RunEvent[] = [];
  const emit = (type: string, data: unknown, case_id: string | null = null) => {
    log.push({ seq: log.length + 1, at_utc: "2026-12-08T00:00:00Z", type, case_id, data });
  };
  const selected = ["T1", "T2"].map((transaction_id) => ({
    transaction_id, sender: "A", receiver: "B", amount: "100", currency: "INR", channel: "UPI",
  }));
  const model = { fraud_probability: 0.8, anomaly_score: 0.8, threshold_used: 0.5 };
  const views = {
    anomaly_detector: { combined_confidence: 0.8, drivers: [], xgboost: model, isolation_forest: model },
    evidence_gatherer: { providers: [{ name: "core_bank", status: "FOUND", source_mode: "MOCK" }] },
    network_analyser: { findings: [], nodes: [], edges: [], agent3_status: "COMPLETE", agent3_warnings: [] },
    risk_assessor: {
      signals: [], risk_score: 60, confidence: "HIGH", recommended_action: "ESCALATE",
      thresholds: { monitor_threshold: 25, escalate_threshold: 50, block_threshold: 75 },
    },
    explanation_generator: { sections: [{ title: "Summary", statements: [] }] },
    output_validator: { sections: [], checks: [], rejected: [], status: "VALIDATED" },
  };
  const nodes = STAGES.flatMap((stage) => stage.nodes);
  function finish(rank: number, from: number, to: number) {
    for (const node of nodes.slice(from, to)) {
      emit("agent.completed", { node, outcome: "OK", duration_ms: 5, view: views[node] }, `C${rank}`);
    }
  }
  const labels = () => within(screen.getByRole("list", { name: "The five agents" }))
    .getAllByRole("button").map((button) => button.querySelector("em")?.textContent);
  const report = () => screen.queryByRole("heading", { name: /2 suspicious transactions, fully investigated/ });
  const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const onlyDetectWorking = ["Working", "Waiting", "Waiting", "Waiting", "Waiting"];

  vi.spyOn(api, "getCase").mockResolvedValue({ analyst_decision: null } as CaseRecord);
  const getEvents = vi.spyOn(api, "getRunEvents").mockImplementation(async (_id, after) => ({
    status: log.at(-1)?.type === "run.completed" ? "COMPLETED" : "INVESTIGATING",
    events: log.slice(after), next: log.length, more: false,
  }));
  emit("run.queued", { dataset: { name: "Demo", kind: "DEMO", rejected_rows: 0 } });
  emit("screening.started", { total: 2 });
  emit("screening.completed", { flagged: 2, selected });
  emit("case.started", { rank: 1, transaction: selected[0] }, "C1");
  finish(1, 0, nodes.length);
  emit("case.completed", {}, "C1");
  await act(async () => { render(<RunPage runId="R1" />); });
  expect(labels()).toEqual(onlyDetectWorking);
  const detectScene = screen.getByText("What drove the score");
  expect(report()).toBeNull();

  emit("case.started", { rank: 2, transaction: selected[1] }, "C2");
  await advance(400);
  expect(labels()).toEqual(onlyDetectWorking);
  expect(screen.getByText("What drove the score")).toBe(detectScene);
  finish(2, 0, nodes.length);
  emit("case.completed", {}, "C2");
  const result: RunResult = {
    screened: 2, flagged: 2, investigated: 2, not_investigated: 0,
    by_action: { ESCALATE: 2 }, validated: 2, sar_recommended: 0, failed: 0,
  };
  emit("run.completed", { result });
  await advance(400);
  expect(screen.getByText("What drove the score")).toBe(detectScene);

  const nextScenes = [
    { hold: 1600, check: () => screen.getByText("Record found") },
    { hold: 1800, check: () => screen.getByRole("img", { name: /Money flow across/ }) },
    { hold: 2800, check: () => screen.getByText("High confidence") },
    { hold: 2200, check: () => screen.getByRole("heading", { name: "Output Validator" }) },
  ];
  for (const [i, next] of nextScenes.entries()) {
    expect(report()).toBeNull();
    expect(labels()).toEqual(STAGES.map((_, index) => index <= i ? "Done" : "Waiting"));
    await advance(next.hold);
    expect(next.check()).toBeTruthy();
    expect(screen.getByRole("button", { current: "step" }).querySelector("strong")?.textContent).toBe(STAGES[i + 1].name);
  }
  expect(report()).toBeNull();
  await advance(2200);
  expect(report()).toBeTruthy();
  expect(getEvents).toHaveBeenCalledTimes(3);

  cleanup();
  await act(async () => { render(<RunPage runId="R1" />); });
  expect(report()).toBeTruthy();

  cleanup();
  markRunStarted("R2");
  await act(async () => { render(<RunPage runId="R2" />); });
  expect(screen.getByText("What drove the score")).toBeTruthy();
  expect(report()).toBeNull();
});
