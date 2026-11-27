import { useEffect, useState, type FormEvent } from "react";
import { Check, Loader2, Plus, X } from "lucide-react";
import { cn } from "cn";
import type { Poll } from "@/lib/api";
import type { PollsState } from "./usePolls";

const pct = (n: number, total: number) => (total ? Math.round((n / total) * 100) : 0);

function PollCard({ poll, polls }: { poll: Poll; polls: PollsState }) {
  const [busy, setBusy] = useState(false);
  const open = !poll.closedAt;
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await fn();
    setBusy(false);
  };
  return (
    <li className="rounded-2xl bg-ink-950 p-3">
      <div className="mb-2 flex items-start justify-between gap-2">
        <p className="font-medium">{poll.question}</p>
        <span className={cn("shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-semibold", open ? "bg-brand/20 text-brand" : "bg-ink-800 text-ink-300")}>
          {open ? "Open" : "Closed"}
        </span>
      </div>
      <div role="radiogroup" aria-label={poll.question} className="space-y-1.5">
        {poll.options.map((o, i) => {
          const mine = poll.myVote === i;
          return (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={mine}
              disabled={!open || busy}
              onClick={() => void act(() => polls.vote(poll.id, i))}
              className={cn(
                "relative flex w-full items-center gap-2 overflow-hidden rounded-xl border px-3 py-2 text-left text-sm transition focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none",
                mine ? "border-brand" : "border-white/[0.08]",
                open && "hover:border-brand/60",
                "disabled:cursor-default",
              )}
            >
              <span className="absolute inset-y-0 left-0 bg-brand/15 transition-[width] duration-500" style={{ width: `${pct(poll.counts[i] ?? 0, poll.total)}%` }} aria-hidden />
              <span className={cn("relative flex size-4 shrink-0 items-center justify-center rounded-full border", mine ? "border-brand bg-brand text-ink-950" : "border-ink-500")}>
                {mine && <Check className="size-3" strokeWidth={3} aria-hidden />}
              </span>
              <span className="relative min-w-0 flex-1 break-words">{o}</span>
              <span className="relative shrink-0 text-xs text-ink-300 tabular-nums">
                {poll.counts[i] ?? 0} · {pct(poll.counts[i] ?? 0, poll.total)}%
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex items-center justify-between text-xs text-ink-300">
        <span>
          {poll.total} {poll.total === 1 ? "vote" : "votes"}
          {open && poll.myVote !== null && " · tap another to change"}
        </span>
        {polls.isHost && open && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void act(() => polls.close(poll.id))}
            className="rounded-lg px-2 py-1 font-medium text-white hover:bg-white/[0.06] focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
          >
            Close poll
          </button>
        )}
      </div>
    </li>
  );
}

function NewPollForm({ polls, onDone }: { polls: PollsState; onDone: () => void }) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const field =
    "w-full rounded-xl border border-white/[0.08] bg-ink-950 px-3 py-2 text-sm text-white placeholder:text-ink-500 focus-visible:border-brand focus-visible:outline-none";

  async function submit(e: FormEvent) {
    e.preventDefault();
    const opts = options.map((o) => o.trim()).filter(Boolean);
    if (!question.trim()) return setError("Write a question");
    if (opts.length < 2) return setError("Add at least 2 options");
    if (new Set(opts.map((o) => o.toLowerCase())).size !== opts.length) return setError("Options must be different");
    setError("");
    setSaving(true);
    const ok = await polls.create(question.trim(), opts);
    setSaving(false);
    if (ok) onDone();
  }

  return (
    <form onSubmit={submit} className="space-y-2 rounded-2xl bg-ink-950 p-3">
      <label htmlFor="poll-q" className="text-xs font-medium text-ink-300">
        Question
      </label>
      <input id="poll-q" autoFocus className={field} value={question} maxLength={300} placeholder="e.g. Which day works for the launch?" onChange={(e) => setQuestion(e.target.value)} />
      <p className="pt-1 text-xs font-medium text-ink-300">Options</p>
      {options.map((o, i) => (
        <div key={i} className="flex gap-1.5">
          <input
            aria-label={`Option ${i + 1}`}
            className={field}
            value={o}
            maxLength={100}
            placeholder={`Option ${i + 1}`}
            onChange={(e) => setOptions((all) => all.map((x, j) => (j === i ? e.target.value : x)))}
          />
          {options.length > 2 && (
            <button
              type="button"
              aria-label={`Remove option ${i + 1}`}
              onClick={() => setOptions((all) => all.filter((_, j) => j !== i))}
              className="flex size-9 shrink-0 items-center justify-center rounded-xl text-ink-300 hover:bg-white/[0.06] hover:text-white focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
      ))}
      {options.length < 6 && (
        <button
          type="button"
          onClick={() => setOptions((all) => [...all, ""])}
          className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-brand hover:bg-white/[0.06] focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
        >
          <Plus className="size-3.5" /> Add option
        </button>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onDone} className="rounded-xl px-3 py-2 text-sm text-ink-300 hover:text-white focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none">
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="flex items-center gap-2 rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-ink-950 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none disabled:opacity-60"
        >
          {saving && <Loader2 className="size-4 animate-spin" />} Start poll
        </button>
      </div>
    </form>
  );
}

/** Side panel tab: the host's "New poll" form and every poll with live results. */
export function PollsPanel({ polls }: { polls: PollsState }) {
  const [creating, setCreating] = useState(false);
  const { refresh } = polls;
  useEffect(() => {
    void refresh(); // catch up when the tab opens
  }, [refresh]);
  const list = [...polls.polls].reverse(); // newest first
  return (
    <div className="flex-1 space-y-3 overflow-y-auto px-3 pb-3">
      {polls.isHost &&
        (creating ? (
          <NewPollForm polls={polls} onDone={() => setCreating(false)} />
        ) : (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-white/[0.15] py-3 text-sm font-medium text-white hover:border-brand focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
          >
            <Plus className="size-4" /> New poll
          </button>
        ))}
      {list.length === 0 ? (
        <p className="px-2 py-6 text-center text-sm text-ink-300">
          {polls.isHost ? "Ask everyone a quick question. Results show live and go into the meeting notes." : "No polls yet. The host can start one."}
        </p>
      ) : (
        <ul className="space-y-3">
          {list.map((p) => (
            <PollCard key={p.id} poll={p} polls={polls} />
          ))}
        </ul>
      )}
    </div>
  );
}
