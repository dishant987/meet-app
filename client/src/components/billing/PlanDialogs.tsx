import { useEffect, useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { cn } from "cn";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { money, type Period } from "@/components/PlanCards";
import { billingApi, errorMessage, type CancelReason, type ChangePreview, type PaidPlan } from "@/lib/api";

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const btn =
  "flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-medium transition focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none disabled:opacity-60";

/** Switch plan inside MeetApp: shows Stripe's exact price for today, then charges the saved card on confirm. */
export function ChangePlanDialog({
  target,
  current,
  onClose,
  onDone,
}: {
  target: { plan: PaidPlan; interval: Period } | null;
  current: string;
  onClose: () => void;
  onDone: (p: ChangePreview) => Promise<void>;
}) {
  const [preview, setPreview] = useState<ChangePreview | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setPreview(null);
    setError("");
    if (!target) return;
    let stop = false;
    billingApi
      .changePreview(target.plan, target.interval)
      .then((p) => !stop && setPreview(p))
      .catch((err) => !stop && setError(errorMessage(err)));
    return () => {
      stop = true;
    };
  }, [target]);

  async function confirm() {
    if (!preview) return;
    setSaving(true);
    setError("");
    try {
      await billingApi.changePlan(preview.plan, preview.interval, preview.prorationDate);
      await onDone(preview);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const every = target?.interval === "year" ? "year" : "month";
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => saving && e.preventDefault()}>
        <DialogTitle>Switch to {target && (target.plan === "PRO" ? "Pro" : "Business")} {target?.interval === "year" ? "yearly" : "monthly"}</DialogTitle>
        <DialogDescription>The change happens right away. No need to leave MeetApp.</DialogDescription>

        {!preview && !error && (
          <div role="status" className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Working out the price…
          </div>
        )}

        {preview && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 rounded-2xl border border-border px-4 py-3 text-sm">
              <span className="text-muted-foreground">{current}</span>
              <ArrowRight className="size-4 text-muted-foreground" aria-hidden />
              <span className="font-semibold">
                {preview.planName} · {preview.interval === "year" ? "yearly" : "monthly"}
              </span>
            </div>
            <dl className="space-y-2 rounded-2xl bg-muted/50 px-4 py-3 text-sm">
              <div className="flex justify-between gap-3">
                <dt>{preview.dueToday > 0 ? "Charged today" : "Due today"}</dt>
                <dd className="font-semibold">{money(preview.dueToday, preview.currency)}</dd>
              </div>
              {preview.credit > 0 && (
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Credit for unused days</dt>
                  <dd className="text-emerald-700 dark:text-emerald-300">{money(preview.credit, preview.currency)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-3 text-muted-foreground">
                <dt>Then, from {day(preview.renewsAt)}</dt>
                <dd>
                  {money(preview.nextAmount, preview.currency)} / {every}
                </dd>
              </div>
            </dl>
            <p className="text-xs text-muted-foreground">
              {preview.dueToday > 0
                ? "You only pay the difference for the days left. It's charged to your saved card and the receipt comes by email."
                : preview.credit > 0
                  ? "What you already paid for the days left becomes credit, used on your next payments."
                  : "Nothing to pay today."}
            </p>
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={saving} className={cn(btn, "border border-border hover:border-brand")}>
            Keep current plan
          </button>
          <button type="button" onClick={confirm} disabled={!preview || saving} className={cn(btn, "bg-brand text-ink-950 hover:brightness-95")}>
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {preview && preview.dueToday > 0 ? `Pay ${money(preview.dueToday, preview.currency)} and switch` : "Switch plan"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const REASONS: { value: CancelReason; label: string }[] = [
  { value: "too_expensive", label: "Too expensive" },
  { value: "unused", label: "Not using it enough" },
  { value: "missing_features", label: "Missing features" },
  { value: "switched_service", label: "Moving to another app" },
  { value: "low_quality", label: "Call quality issues" },
  { value: "other", label: "Something else" },
];

/** Cancel inside MeetApp: the plan stays until the paid period ends. The reason is optional. */
export function CancelPlanDialog({
  open,
  plan,
  endsAt,
  onClose,
  onDone,
}: {
  open: boolean;
  plan: string;
  endsAt?: string | null;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [reason, setReason] = useState<CancelReason | null>(null);
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setReason(null);
      setComment("");
      setError("");
    }
  }, [open]);

  async function confirm() {
    setSaving(true);
    setError("");
    try {
      await billingApi.cancel(reason ?? undefined, comment.trim() || undefined);
      await onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => saving && e.preventDefault()}>
        <DialogTitle>Cancel {plan}?</DialogTitle>
        <DialogDescription>
          {endsAt
            ? `You keep ${plan} until ${day(endsAt)}. After that you move to Free and won't be charged again.`
            : `You move to Free at the end of this billing period and won't be charged again.`}{" "}
          You can renew any time before then.
        </DialogDescription>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">
            Why are you leaving? <span className="font-normal text-muted-foreground">(optional)</span>
          </legend>
          <div className="flex flex-wrap gap-2">
            {REASONS.map((r) => (
              <button
                key={r.value}
                type="button"
                aria-pressed={reason === r.value}
                onClick={() => setReason(reason === r.value ? null : r.value)}
                className={cn(
                  "rounded-xl border px-3 py-1.5 text-sm transition focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none",
                  reason === r.value ? "border-brand bg-brand/15 font-medium" : "border-border hover:border-brand/60",
                )}
              >
                {r.label}
              </button>
            ))}
          </div>
          <label className="sr-only" htmlFor="cancel-comment">
            Anything else?
          </label>
          <textarea
            id="cancel-comment"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={500}
            rows={2}
            placeholder="Anything we could do better? (optional)"
            className="w-full resize-none rounded-xl border border-border bg-transparent px-3 py-2 text-sm focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/30 focus-visible:outline-none"
          />
        </fieldset>

        {error && (
          <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={saving} className={cn(btn, "bg-brand text-ink-950 hover:brightness-95")}>
            Keep {plan}
          </button>
          <button type="button" onClick={confirm} disabled={saving} className={cn(btn, "border border-red-500/40 text-red-600 hover:border-red-500 dark:text-red-400")}>
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />} Cancel plan
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
