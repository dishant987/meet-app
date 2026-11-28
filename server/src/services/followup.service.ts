// Host's follow-up email after a meeting: the AI drafts a short, friendly message from the notes; the host edits
// it, picks who gets it (only people who were in the meeting or invited) and sends it, with the notes underneath.
import { z } from "zod";
import { prisma } from "../config/db.js";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";
import { askAI } from "./ai.service.js";
import { authorize, type Access } from "./meeting.service.js";
import { notesContent, type NotesContent } from "./notes.service.js";
import { followUpEmail, sendEmails } from "./email.service.js";

const draftReply = z.object({ subject: z.string().trim().min(3).max(150), body: z.string().trim().min(20).max(3000) });

const PROMPT = `Write the follow-up email a meeting host sends to everyone after the meeting, from the notes given.
- Friendly, clear and short (120-220 words), plain text, no markdown, no emojis.
- Start with "Hi all," then one line thanking people, then what was decided, then who does what by when (one line per person: "Aman: write the release notes by Wednesday"), then open questions if any.
- End with "Thanks," and, if the host's name is given, their first name on the next line (if it says "unknown", end with "Thanks," only).
- Use only what is in the notes. Never invent names, dates or tasks.
Reply only as JSON: {"subject": "...", "body": "..."}  (subject like "Follow-up: <meeting title>")`;

type Recipient = { email: string; name: string | null; how: "joined" | "invited" };

async function hostMeeting(roomCode: string, access: Access) {
  const { meeting } = await authorize(roomCode, access, "host");
  const m = await prisma.meeting.findUniqueOrThrow({
    where: { id: meeting.id },
    select: {
      id: true,
      title: true,
      roomCode: true,
      startedAt: true,
      createdAt: true,
      notes: true,
      host: { select: { name: true, email: true, emailVerifiedAt: true } },
      participants: {
        where: { status: { in: ["ADMITTED", "REMOVED"] } },
        orderBy: { joinedAt: "asc" },
        select: { name: true, isHost: true, user: { select: { email: true, emailVerifiedAt: true } } },
      },
      invites: { select: { email: true } },
    },
  });
  if (!m.notes || m.notes.status !== "READY") throw new AppError(409, "NOTES_NOT_READY", "The notes aren't ready yet. Try again when they are.");
  const hostName = m.host?.name || m.participants.find((p) => p.isHost)?.name || null; // null: meeting started without an account
  // Who may get it: people who joined with a confirmed account, and the guests the host invited. Never the host.
  const seen = new Set([m.host?.email?.toLowerCase()].filter(Boolean));
  const recipients: Recipient[] = [];
  for (const p of m.participants)
    if (p.user?.emailVerifiedAt && !seen.has(p.user.email.toLowerCase())) {
      seen.add(p.user.email.toLowerCase());
      recipients.push({ email: p.user.email, name: p.name, how: "joined" });
    }
  for (const i of m.invites)
    if (!seen.has(i.email.toLowerCase())) {
      seen.add(i.email.toLowerCase());
      recipients.push({ email: i.email, name: null, how: "invited" });
    }
  return { m, notes: notesContent.parse(m.notes), hostName, recipients };
}

/** Used when the AI can't answer: a plain draft from the notes, so the host always has something to edit. */
function templateDraft(title: string, n: NotesContent, hostName: string | null) {
  const lines = ["Hi all,", "", "Thanks for joining today. Here's a quick follow-up."];
  if (n.decisions.length) lines.push("", "What we decided:", ...n.decisions.map((d) => `- ${d}`));
  if (n.actionItems.length)
    lines.push("", "Next steps:", ...n.actionItems.map((a) => `- ${a.owner ? `${a.owner}: ` : ""}${a.task}${a.dueDate ? ` (${a.dueDate})` : ""}`));
  if (n.openQuestions.length) lines.push("", "Still open:", ...n.openQuestions.map((q) => `- ${q}`));
  lines.push("", "Thanks,", ...(hostName ? [hostName.split(/\s+/)[0]!] : []));
  return { subject: `Follow-up: ${n.title || title}`, body: lines.join("\n") };
}

export async function draft(roomCode: string, access: Access) {
  const { m, notes, hostName, recipients } = await hostMeeting(roomCode, access);
  const facts = [
    `Meeting: ${notes.title || m.title}`,
    `Host: ${hostName ?? "unknown"}`,
    `Summary: ${notes.summary}`,
    `Decisions: ${JSON.stringify(notes.decisions)}`,
    `Action items: ${JSON.stringify(notes.actionItems)}`,
    `Open questions: ${JSON.stringify(notes.openQuestions)}`,
  ].join("\n");
  let written = templateDraft(m.title, notes, hostName);
  let ai = false;
  try {
    const { result } = await askAI(
      [
        { role: "system", content: PROMPT },
        { role: "user", content: facts },
      ],
      (raw) => draftReply.parse(JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1))),
      { timeoutMs: 20_000, attempts: 1, first: "groq" },
    );
    written = result;
    ai = true;
  } catch {
    /* keep the template */
  }
  return { ...written, ai, recipients };
}

export async function send(roomCode: string, access: Access, input: { subject: string; body: string; to: string[]; includeNotes: boolean }) {
  const { m, notes, hostName, recipients } = await hostMeeting(roomCode, access);
  const allowed = new Map(recipients.map((r) => [r.email.toLowerCase(), r.email]));
  const to = [...new Set(input.to.map((e) => e.toLowerCase()))];
  // only people from this meeting: the endpoint must never become a way to email anyone
  const outside = to.filter((e) => !allowed.has(e));
  if (outside.length) throw new AppError(400, "NOT_A_RECIPIENT", "You can only send this to people who were in the meeting or invited.");
  if (to.length === 0) throw new AppError(400, "NO_RECIPIENTS", "Pick at least one person.");
  const date = (m.startedAt ?? m.createdAt).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const email = followUpEmail(
    hostName ?? "The host",
    input.subject,
    input.body,
    input.includeNotes ? { dateLine: date, content: notes, link: `${env.CLIENT_URL}/m/${m.roomCode}/notes` } : null,
  );
  const replyTo = m.host?.emailVerifiedAt ? m.host.email : undefined;
  await sendEmails(to.map((e) => ({ to: allowed.get(e)!, replyTo, ...email })));
  await prisma.notes.update({ where: { meetingId: m.id }, data: { emailedAt: new Date() } });
  return { sent: to.length };
}
