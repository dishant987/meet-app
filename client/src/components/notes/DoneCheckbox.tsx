import { Check } from "lucide-react";
import { cn } from "cn";

/** Round "done" tick for an action item (notes page + Action items page). */
export function DoneCheckbox({ done, task, onChange, disabled }: { done: boolean; task: string; onChange: (done: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={`${done ? "Mark not done" : "Mark done"}: ${task}`}
      disabled={disabled}
      onClick={() => onChange(!done)}
      className={cn(
        "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border transition focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none disabled:opacity-60",
        done ? "border-brand bg-brand text-ink-950" : "border-border hover:border-brand",
      )}
    >
      {done && <Check className="size-3.5" strokeWidth={3} aria-hidden />}
    </button>
  );
}
