import { useEffect, useMemo, useState } from "react";
import { ApiError, api } from "./api";
import { prefersReducedMotion } from "./motion";
import { deriveRun, runStageProgress, STAGES, type LiveRun, type Run, type RunEvent } from "./run";

const TERMINAL = ["COMPLETED", "FAILED"];
const SCENE_HOLD_MS = [1600, 1800, 2800, 2200, 2200];
const scenePositions = new Map<string, number>();

export function markRunStarted(runId: string) {
  scenePositions.set(runId, 0);
}

/** Give each finished scene time to play once, even when several phases arrive in one poll. */
export function useRunScenes(runId: string, run: LiveRun, failed: boolean) {
  const [position, setPosition] = useState(() => scenePositions.get(runId) ?? null);
  // Opening a finished run goes straight to its report. A run opened live starts at Detect.
  const stage = position ?? (run.phase === "investigating" ? 0 : null);
  const showing = !failed && run.cases.length > 0 && stage !== null && stage < STAGES.length;
  const states = STAGES.map((_, i) => runStageProgress(run, i).state);
  const settled = showing && states[stage] !== "running";

  useEffect(() => {
    if (!showing) return;
    if (position === null) {
      scenePositions.set(runId, stage);
      setPosition(stage);
      return;
    }
    if (!settled) return;
    const timer = window.setTimeout(() => {
      scenePositions.set(runId, stage + 1);
      setPosition(stage + 1);
    }, prefersReducedMotion() ? 0 : SCENE_HOLD_MS[stage]);
    return () => window.clearTimeout(timer);
  }, [position, runId, settled, showing, stage]);

  return { stage: showing ? stage : null, states };
}

/** Polls a run's event log and displays the latest available state. */
export function useRunProgress(runId: string) {
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [status, setStatus] = useState<Run["status"] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let after = 0;
    let timer: number | undefined;
    async function poll() {
      try {
        const page = await api.getRunEvents(runId, after);
        if (!alive) return;
        after = page.next;
        setError(null);
        if (!page.more) setStatus(page.status);
        if (page.events.length) setEvents((prev) => [...prev, ...page.events]);
        if (!TERMINAL.includes(page.status) || page.more) timer = window.setTimeout(poll, page.more ? 0 : 400);
      } catch (e) {
        if (!alive || (e instanceof ApiError && e.status === 401)) return;
        if (e instanceof ApiError && e.status === 404) {
          setError("This investigation was not found.");
          return;
        }
        setError("Connection lost. Reconnecting…");
        timer = window.setTimeout(poll, 2000);
      }
    }
    poll();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [runId]);

  const run = useMemo(() => deriveRun(events), [events]);

  return { run, error, failed: run.phase === "failed" || status === "FAILED" };
}
