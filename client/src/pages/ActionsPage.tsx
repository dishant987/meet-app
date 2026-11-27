import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { AlertTriangle, Calendar, ListChecks } from "lucide-react";
import { cn } from "cn";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { Skeleton } from "@/components/ui/skeleton";
import { DoneCheckbox } from "@/components/notes/DoneCheckbox";
import { ApiError, errorMessage, meetingsApi, type TrackedAction } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { isMine } from "@/lib/owner";

type Show = "open" | "done" | "all";
const SHOWS: { value: Show; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "done", label: "Done" },
  { value: "all", label: "All" },
];
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Every action item from the notes of meetings I can see, with a done tick. Filters live in the URL. */
export function ActionsPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const show = (["open", "done", "all"].includes(params.get("show") ?? "") ? params.get("show") : "open") as Show;
  const mineOnly = params.get("mine") === "1";
  const [items, setItems] = useState<TrackedAction[] | null>(null);
  const [error, setError] = useState("");

  const load = () =>
    meetingsApi
      .actions()
      .then((a) => {
        setItems(a);
        setError("");
      })
      .catch((e) => setError(errorMessage(e)));
  useEffect(() => {
    void load();
  }, []);

  const setFilter = (key: "show" | "mine", value: string | null) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value === null) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );

  const counts = useMemo(() => {
    const pool = (items ?? []).filter((a) => !mineOnly || isMine(a.owner, user?.name ?? ""));
    return { open: pool.filter((a) => !a.done).length, done: pool.filter((a) => a.done).length, all: pool.length, pool };
  }, [items, mineOnly, user?.name]);
  const visible = counts.pool.filter((a) => (show === "all" ? true : show === "done" ? a.done : !a.done));

  // grouped by meeting, keeping the newest-meeting-first order from the server
  const groups = useMemo(() => {
    const map = new Map<string, TrackedAction[]>();
    for (const a of visible) map.set(a.roomCode, [...(map.get(a.roomCode) ?? []), a]);
    return [...map.values()];
  }, [visible]);

  async function toggle(a: TrackedAction, done: boolean) {
    const set = (value: boolean) =>
      setItems((all) => all?.map((x) => (x.roomCode === a.roomCode && x.index === a.index ? { ...x, done: value } : x)) ?? all);
    set(done);
    try {
      await meetingsApi.setActionDone(a.roomCode, a.index, a.task, done);
      if (done) toast.success("Marked done", { action: { label: "Undo", onClick: () => void toggle({ ...a, done }, false) } });
    } catch (e) {
      set(!done);
      toast.error(errorMessage(e));
      if (e instanceof ApiError && e.status === 409) void load();
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-6 px-4 py-8 sm:px-6 lg:px-10">
      <div className="space-y-3">
        <Breadcrumbs items={[{ label: "Home", to: "/dashboard" }, { label: "Action items" }]} />
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Action items</h1>
          <p className="text-muted-foreground">Every to-do from your meetings' AI notes. Tick them off as they get done.</p>
        </div>
      </div>

      <div className="flex max-w-3xl flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="Show" className="flex rounded-xl border border-border bg-card p-1">
          {SHOWS.map((s) => (
            <button
              key={s.value}
              type="button"
              role="radio"
              aria-checked={show === s.value}
              onClick={() => setFilter("show", s.value === "open" ? null : s.value)}
              className={cn(
                "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none",
                show === s.value ? "bg-brand text-ink-950" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {s.label}
              {items && <span className={cn("text-xs", show === s.value ? "text-ink-950/70" : "text-muted-foreground")}>{counts[s.value]}</span>}
            </button>
          ))}
        </div>
        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setFilter("mine", e.target.checked ? "1" : null)} className="size-4 accent-brand" />
          Assigned to me
        </label>
      </div>

      {error ? (
        <div role="alert" className="flex max-w-3xl items-center gap-2 rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertTriangle className="size-4" /> {error}
        </div>
      ) : !items ? (
        <div role="status" aria-label="Loading action items" className="max-w-3xl space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-32 rounded-3xl" />
          ))}
        </div>
      ) : groups.length === 0 ? (
        <div className="flex max-w-3xl flex-col items-center gap-2 rounded-3xl border border-border bg-card p-10 text-center">
          <ListChecks className="size-8 text-muted-foreground" />
          <p className="font-semibold">
            {items.length === 0 ? "No action items yet" : show === "open" ? "All done here" : show === "done" ? "Nothing ticked off yet" : "Nothing here"}
          </p>
          <p className="text-sm text-muted-foreground">
            {items.length === 0
              ? "Turn on captions in a meeting; the AI notes list the to-dos when it ends."
              : mineOnly
                ? `Only items whose owner is “${user?.name.split(/\s+/)[0] ?? "you"}” are shown.`
                : "Change the filter to see other items."}
          </p>
        </div>
      ) : (
        <ul className="max-w-3xl space-y-3">
          {groups.map((g) => (
            <li key={g[0]!.roomCode} className="rounded-3xl border border-border bg-card p-4 sm:p-5">
              <Link to={`/m/${g[0]!.roomCode}/notes`} className="group block focus-visible:outline-none">
                <p className="truncate text-lg font-semibold group-hover:underline group-focus-visible:underline">{g[0]!.meetingTitle}</p>
                <p className="text-sm text-muted-foreground">{fmtDay(g[0]!.meetingAt)}</p>
              </Link>
              <ul className="mt-3 divide-y divide-border">
                {g.map((a) => (
                  <li key={a.index} className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:gap-4">
                    <span className="flex flex-1 gap-3">
                      <DoneCheckbox done={a.done} task={a.task} onChange={(done) => void toggle(a, done)} />
                      <span className={cn("min-w-0 break-words", a.done && "text-muted-foreground line-through")}>{a.task}</span>
                    </span>
                    <span className="flex shrink-0 flex-wrap gap-2 pl-8 text-xs sm:pl-0">
                      <span className={cn("rounded-lg px-2 py-1", a.owner ? "bg-brand/25 font-medium" : "bg-muted text-muted-foreground")}>
                        {a.owner ?? "No owner"}
                      </span>
                      {a.dueDate && (
                        <span className="flex items-center gap-1 rounded-lg bg-muted px-2 py-1">
                          <Calendar className="size-3" aria-hidden /> {a.dueDate}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
