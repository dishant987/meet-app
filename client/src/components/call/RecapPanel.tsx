import { useCallback, useEffect, useState } from "react";
import {
  CircleHelp,
  ListChecks,
  Loader2,
  RefreshCw,
  ScrollText,
  History,
  Check,
} from "lucide-react";
import {
  errorMessage,
  meetingsApi,
  type CatchUp,
  type LiveRecap,
} from "@/lib/api";

const REFRESH_MS = 60_000; // while the tab is open

function ago(iso: string, now: number) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  return s < 45
    ? "just now"
    : s < 3600
      ? `${Math.round(s / 60)} min ago`
      : "over an hour ago";
}

function List({
  title,
  items,
  icon,
}: {
  title: string;
  items: string[];
  icon: React.ReactNode;
}) {
  if (items.length === 0) return null;
  return (
    <section>
      <h3 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-ink-300 uppercase">
        {icon}
        {title}
      </h3>
      <ul className="space-y-1.5 text-sm">
        {items.map((t, i) => (
          <li key={i} className="flex gap-2">
            <span
              className="mt-2 size-1 shrink-0 rounded-full bg-brand"
              aria-hidden
            />
            <span>{t}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Side panel tab "AI": a recap of the call so far (refreshes every minute while open) and
 * "Catch me up" (what was said before you joined). Works from the captions, so someone needs captions on.
 */
export function RecapPanel({
  roomCode,
  participantId,
  joinedLate,
  startWithCatchUp,
}: {
  roomCode: string;
  participantId: string;
  /** others were already talking when I joined: only then is "Catch me up" shown */
  joinedLate: boolean;
  startWithCatchUp?: boolean;
}) {
  const [live, setLive] = useState<LiveRecap | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [catchUp, setCatchUp] = useState<CatchUp | null>(null);
  const [catching, setCatching] = useState(false);
  const [catchError, setCatchError] = useState("");
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setLive(await meetingsApi.recap(roomCode, participantId, "live"));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
      setNow(Date.now());
    }
  }, [roomCode, participantId]);

  const askCatchUp = useCallback(async () => {
    setCatching(true);
    setCatchError("");
    try {
      setCatchUp(await meetingsApi.recap(roomCode, participantId, "catchup"));
    } catch (e) {
      setCatchError(errorMessage(e));
    } finally {
      setCatching(false);
    }
  }, [roomCode, participantId]);

  useEffect(() => {
    void refresh();
    const t = setInterval(
      () => document.visibilityState === "visible" && void refresh(),
      REFRESH_MS,
    );
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      clearInterval(t);
      clearInterval(tick);
    };
  }, [refresh]);

  useEffect(() => {
    if (startWithCatchUp) void askCatchUp();
  }, [startWithCatchUp, askCatchUp]);

  const btn =
    "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none disabled:opacity-60";

  return (
    <div className="flex-1 space-y-4 overflow-y-auto px-3 pb-3 text-white">
      {/* catch me up: only for people who joined a meeting already in progress */}
      {joinedLate && (
        <div className="rounded-2xl bg-ink-950 p-3">
          {catchUp?.status === "READY" ? (
            <>
              <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-brand uppercase">
                <History className="size-3.5" aria-hidden /> Before you joined
              </p>
              <ul className="space-y-1.5 text-sm">
                {catchUp.points.map((t, i) => (
                  <li key={i} className="flex gap-2">
                    <span
                      className="mt-2 size-1 shrink-0 rounded-full bg-brand"
                      aria-hidden
                    />
                    {t}
                  </li>
                ))}
              </ul>
            </>
          ) : catchUp?.status === "EMPTY" ? (
            <p className="text-sm text-ink-300">
              Nothing was said in captions or chat before you joined.
            </p>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm text-ink-300">See what you missed</p>
              <button
                type="button"
                onClick={() => void askCatchUp()}
                disabled={catching}
                className={`${btn} bg-brand text-ink-950`}
              >
                {catching ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <History className="size-3.5" />
                )}{" "}
                Catch me up
              </button>
            </div>
          )}
          {catchError && (
            <p role="alert" className="mt-2 text-xs text-red-300">
              {catchError}
            </p>
          )}
        </div>
      )}

      {/* recap so far */}
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <ScrollText className="size-4 text-brand" aria-hidden /> Recap so far
        </h2>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className={`${btn} text-ink-300 hover:bg-white/[0.06] hover:text-white`}
          aria-label="Refresh the recap"
        >
          <RefreshCw
            className={loading ? "size-3.5 animate-spin" : "size-3.5"}
            aria-hidden
          />
          {live?.status === "READY" ? ago(live.updatedAt, now) : "Refresh"}
        </button>
      </div>

      <div aria-live="polite" aria-busy={loading} className="space-y-4">
        {error ? (
          <p
            role="alert"
            className="rounded-2xl bg-red-500/10 p-3 text-sm text-red-300"
          >
            {error}
          </p>
        ) : !live ? (
          <div
            className="space-y-2"
            role="status"
            aria-label="Writing the recap"
          >
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="block h-3 animate-pulse rounded-full bg-white/[0.06]"
                style={{ width: `${90 - i * 15}%` }}
              />
            ))}
          </div>
        ) : live.status === "EMPTY" ? (
          <p className="rounded-2xl bg-ink-950 p-3 text-sm text-ink-300">
            Nothing to recap yet. The AI follows the live captions, so turn on
            captions (the CC button) while you talk.
          </p>
        ) : (
          <>
            <ul className="space-y-1.5 text-sm leading-relaxed">
              {live.summary.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
            <List
              title="Decided"
              items={live.decisions}
              icon={<Check className="size-3.5 text-brand" aria-hidden />}
            />
            <List
              title="Open questions"
              items={live.openQuestions}
              icon={<CircleHelp className="size-3.5" aria-hidden />}
            />
            <List
              title="To-dos heard"
              items={live.todos.map((t) =>
                t.owner ? `${t.task} (${t.owner})` : t.task,
              )}
              icon={<ListChecks className="size-3.5" aria-hidden />}
            />
            <p className="text-[11px] text-ink-500">
              Written by AI from the captions so far. The full notes come after
              the meeting.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
