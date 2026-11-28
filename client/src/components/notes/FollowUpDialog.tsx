import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { errorMessage, meetingsApi, type FollowUpDraft } from "@/lib/api";

const field =
  "w-full rounded-xl border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:border-brand focus-visible:outline-none";

/**
 * Host: one place to email people after the meeting. The AI drafts a short message from the notes (edit anything),
 * the host unticks anyone who shouldn't get it, and the notes can go underneath.
 */
export function FollowUpDialog({ roomCode, hostKey, open, onClose, onSent }: { roomCode: string; hostKey?: string; open: boolean; onClose: () => void; onSent: () => void }) {
  const [draft, setDraft] = useState<FollowUpDraft | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [to, setTo] = useState<Set<string>>(new Set());
  const [includeNotes, setIncludeNotes] = useState(true);
  const [drafting, setDrafting] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const write = useCallback(
    async (keepRecipients: boolean) => {
      setDrafting(true);
      setError("");
      try {
        const d = await meetingsApi.followUpDraft(roomCode, hostKey);
        setDraft(d);
        setSubject(d.subject);
        setBody(d.body);
        if (!keepRecipients) setTo(new Set(d.recipients.map((r) => r.email)));
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setDrafting(false);
      }
    },
    [roomCode, hostKey],
  );

  useEffect(() => {
    if (open && !draft) void write(false);
  }, [open, draft, write]);

  async function send() {
    if (!subject.trim() || !body.trim()) return setError("Write a subject and a message.");
    if (to.size === 0) return setError("Pick at least one person.");
    setSending(true);
    setError("");
    try {
      const { sent } = await meetingsApi.followUpSend(roomCode, hostKey, { subject, body, to: [...to], includeNotes });
      toast.success(`Follow-up sent to ${sent} ${sent === 1 ? "person" : "people"}`);
      onSent();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSending(false);
    }
  }

  const toggle = (email: string) =>
    setTo((all) => {
      const next = new Set(all);
      if (next.has(email)) next.delete(email);
      else next.add(email);
      return next;
    });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !sending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg" onInteractOutside={(e) => sending && e.preventDefault()}>
        <DialogTitle>Send a follow-up</DialogTitle>
        <DialogDescription>A short email to everyone from the meeting. Edit anything before you send it.</DialogDescription>

        {drafting && !draft ? (
          <div role="status" className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Writing a draft from the notes…
          </div>
        ) : draft ? (
          <div className="space-y-4">
            {/* who gets it */}
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">To</legend>
              {draft.recipients.length === 0 ? (
                <p className="rounded-xl bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
                  Nobody to send to yet. Only people who joined while signed in, or who you invited, can get it.
                </p>
              ) : (
                <ul className="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-border p-1.5">
                  {draft.recipients.map((r) => (
                    <li key={r.email}>
                      <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-muted">
                        <input type="checkbox" checked={to.has(r.email)} onChange={() => toggle(r.email)} className="size-4 accent-brand" />
                        <span className="min-w-0 flex-1 truncate">
                          {r.name ? (
                            <>
                              {r.name} <span className="text-muted-foreground">· {r.email}</span>
                            </>
                          ) : (
                            r.email
                          )}
                        </span>
                        {r.how === "invited" && <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">invited</span>}
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </fieldset>

            <div>
              <label htmlFor="fu-subject" className="mb-1.5 block text-sm font-medium">
                Subject
              </label>
              <input id="fu-subject" className={field} value={subject} maxLength={150} onChange={(e) => setSubject(e.target.value)} />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label htmlFor="fu-body" className="text-sm font-medium">
                  Message
                </label>
                <button
                  type="button"
                  onClick={() => void write(true)}
                  disabled={drafting}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none disabled:opacity-60"
                >
                  <RefreshCw className={drafting ? "size-3.5 animate-spin" : "size-3.5"} aria-hidden /> Write again
                </button>
              </div>
              <textarea id="fu-body" className={`${field} min-h-56 leading-relaxed`} value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} />
              <p className="mt-1 text-xs text-muted-foreground">
                {draft.ai ? "Drafted by AI from the notes. Check names and dates before sending." : "A starting point from the notes (the AI wasn't available)."}
              </p>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 text-sm">
              <input type="checkbox" checked={includeNotes} onChange={(e) => setIncludeNotes(e.target.checked)} className="size-4 accent-brand" />
              Add the meeting notes below the message
            </label>
          </div>
        ) : null}

        {error && (
          <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            className="h-10 rounded-xl px-4 text-sm font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void send()}
            disabled={!draft || sending || drafting || to.size === 0}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-ink-950 focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-50"
          >
            {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
            Send{to.size > 0 && ` to ${to.size}`}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
