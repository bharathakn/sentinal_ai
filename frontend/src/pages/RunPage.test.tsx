import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../lib/api";
import { STAGES, type RunEvent, type RunResult } from "../lib/run";
import type { CaseRecord } from "../lib/types";
import { RunPage } from "./RunPage";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("tracks five phases across transactions and opens the report on the completion poll", async () => {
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
    evidence_gatherer: { providers: [] },
    network_analyser: { findings: [] },
    risk_assessor: { signals: [], risk_score: 60, confidence: "HIGH", recommended_action: "ESCALATE" },
    explanation_generator: { sections: [] },
    output_validator: { sections: [] },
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
  const poll = () => act(() => vi.advanceTimersByTimeAsync(400));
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
  expect(screen.getByRole("status").textContent).toContain("1 of 2 selected transactions through this phase");
  expect(report()).toBeNull();

  emit("case.started", { rank: 2, transaction: selected[1] }, "C2");
  await poll();
  expect(labels()).toEqual(onlyDetectWorking);

  for (let i = 0; i < STAGES.length - 1; i++) {
    finish(2, i, i + 1);
    await poll();
    expect(labels()).toEqual(STAGES.map((_, index) => index <= i ? "Done" : index === i + 1 ? "Working" : "Waiting"));
    expect(report()).toBeNull();
  }
  finish(2, nodes.length - 2, nodes.length - 1);
  await poll();
  expect(labels()).toEqual(["Done", "Done", "Done", "Done", "Working"]);
  expect(report()).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Detect/ }));
  expect(screen.getByText("What drove the score")).toBeTruthy();

  finish(2, nodes.length - 1, nodes.length);
  emit("case.completed", {}, "C2");
  const result: RunResult = {
    screened: 2, flagged: 2, investigated: 2, not_investigated: 0,
    by_action: { ESCALATE: 2 }, validated: 2, sar_recommended: 0, failed: 0,
  };
  emit("run.completed", { result });
  await poll();
  expect(report()).toBeTruthy();
  expect(getEvents).toHaveBeenCalledTimes(8);

  cleanup();
  await act(async () => { render(<RunPage runId="R1" />); });
  expect(report()).toBeTruthy();
});
