import { useEffect, useMemo, useState } from "react";
import { ApiError, api } from "./api";
import { deriveRun, type Run, type RunEvent } from "./run";

const TERMINAL = ["COMPLETED", "FAILED"];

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
