// AI recap during a call: a running summary (decisions, open questions, to-dos heard so far) and
// "Catch me up" for people who joined late. Reads the captions saved so far, the chat and the polls.
import { z } from "zod";
import { prisma } from "../config/db.js";
import { AppError } from "../utils/AppError.js";
import { askAI } from "./ai.service.js";
import { clock } from "./ask.service.js";
import { pollLines } from "./poll.service.js";

const MAX_CONTEXT = 18_000; // characters; Groq's free plan (8K tokens/min) is the one that answers fastest
const REUSE_MS = 45_000; // everyone in the call shares one summary for this long unless nothing new was said

const list = (max: number) => z.array(z.string().trim().min(1).max(400)).max(max).catch([]);
const liveReply = z.object({
  summary: list(5),
  decisions: list(8),
  openQuestions: list(6),
  todos: z
    .array(z.object({ task: z.string().trim().min(1).max(300), owner: z.string().trim().max(80).nullish().transform((v) => v || null) }))
    .max(10)
    .catch([]),
});
const catchupReply = z.object({ points: list(4) });

const LIVE_PROMPT = `You follow a meeting that is still going on, from its live captions, chat and polls.
Write, in plain English:
- summary: 2-5 short bullet sentences: what the meeting is about and where it stands now.
- decisions: things clearly agreed so far (none if nothing was agreed).
- openQuestions: questions someone in the meeting raised and nobody answered yet. Never add your own questions.
- todos: tasks someone took on, with the owner's name when it was said.
Use only what is in the text. Never invent names, dates or numbers. Captions can have speech-to-text mistakes: read them sensibly.
A goal or plan that was only mentioned ("today we want to decide X") is not a decision: say what is still to be decided.
Reply only as JSON: {"summary":[],"decisions":[],"openQuestions":[],"todos":[{"task":"","owner":null}]}`;

const CATCHUP_PROMPT = `Someone just joined a meeting late. From the captions, chat and polls before they joined, tell them
what they missed in 2-4 short bullet sentences: the main points, anything decided and anything asked of others.
Use only what is in the text. Never invent anything. A goal that was only mentioned is not a decision.
Reply only as JSON: {"points":[]}`;

function parseJson<T>(schema: z.ZodType<T>) {
  return (text: string) => {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end < start) throw new Error("no JSON in the answer");
    return schema.parse(JSON.parse(text.slice(start, end + 1)));
  };
}

/** Newest part of a long text, cut at a line start. */
function tail(text: string, max: number) {
  if (text.length <= max) return text;
  const cut = text.slice(-max);
  return "(earlier part left out)\n" + cut.slice(cut.indexOf("\n") + 1);
}

// shortcut: in-memory, per server instance (each instance makes its own AI call); move to Redis if that costs too much
const cache = new Map<string, { at: number; size: number; job: Promise<unknown> }>();

async function inCall(roomCode: string, participantId: string) {
  const p = await prisma.participant.findFirst({
    where: { id: participantId, meeting: { roomCode }, status: "ADMITTED" },
    select: { joinedAt: true, meeting: { select: { id: true, title: true, status: true, startedAt: true } } },
  });
  if (!p) throw new AppError(403, "NOT_IN_MEETING", "You are not a participant of this meeting");
  if (p.meeting.status === "ENDED") throw new AppError(409, "MEETING_ENDED", "This meeting has ended. Open its notes instead.");
  return p;
}

/** Captions, chat and polls of a meeting (optionally only before `until`) as prompt text. */
async function context(meetingId: string, title: string, hhmm: (d: Date) => string, until?: Date) {
  const time = until ? { lt: until } : undefined;
  const [lines, chat, polls] = await Promise.all([
    prisma.transcript.findMany({ where: { meetingId, spokenAt: time }, orderBy: { spokenAt: "asc" }, select: { speakerName: true, text: true, spokenAt: true } }),
    prisma.chatMessage.findMany({ where: { meetingId, sentAt: time }, orderBy: { sentAt: "asc" }, select: { senderName: true, text: true, sentAt: true } }),
    until ? Promise.resolve([] as string[]) : pollLines(meetingId),
  ]);
  const body = [
    lines.length ? `Captions:\n${lines.map((l) => `[${hhmm(l.spokenAt)}] ${l.speakerName}: ${l.text}`).join("\n")}` : "",
    chat.length ? `Chat:\n${chat.map((c) => `[${hhmm(c.sentAt)}] ${c.senderName}: ${c.text}`).join("\n")}` : "",
    polls.length ? `Polls:\n${polls.join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  return { size: lines.length + chat.length + polls.length, text: `Meeting: ${title}\n\n${tail(body, MAX_CONTEXT)}` };
}

async function ask<T>(prompt: string, text: string, schema: z.ZodType<T>) {
  try {
    const { result } = await askAI(
      [
        { role: "system", content: prompt },
        { role: "user", content: text },
      ],
      parseJson(schema),
      { timeoutMs: 20_000, attempts: 1, first: "groq" },
    );
    return result;
  } catch {
    throw new AppError(503, "AI_UNAVAILABLE", "The AI recap didn't answer right now. Try again in a minute.");
  }
}

/** Running summary of the call so far. Shared by everyone in the call (see REUSE_MS). */
export async function liveSummary(roomCode: string, participantId: string, timeZone?: string) {
  const p = await inCall(roomCode, participantId);
  const { size, text } = await context(p.meeting.id, p.meeting.title, clock(timeZone));
  if (size === 0) return { status: "EMPTY" as const };
  // times in the text follow the asker's zone, so the cache is per zone
  const key = `live|${p.meeting.id}|${timeZone ?? ""}`;
  const hit = cache.get(key);
  if (hit && (hit.size === size || Date.now() - hit.at < REUSE_MS)) return hit.job as Promise<ReturnType<typeof liveShape>>;
  const job = ask(LIVE_PROMPT, text, liveReply).then((r) => liveShape(r, size));
  cache.set(key, { at: Date.now(), size, job });
  job.catch(() => cache.delete(key));
  return job;
}
const liveShape = (r: z.infer<typeof liveReply>, size: number) => ({ status: "READY" as const, ...r, basedOn: size, updatedAt: new Date().toISOString() });

/** What was said before this participant joined. */
export async function catchUp(roomCode: string, participantId: string, timeZone?: string) {
  const p = await inCall(roomCode, participantId);
  const { size, text } = await context(p.meeting.id, p.meeting.title, clock(timeZone), p.joinedAt);
  if (size === 0) return { status: "EMPTY" as const };
  const key = `catchup|${participantId}`; // one per person: their join time never changes
  const hit = cache.get(key);
  if (hit) return hit.job as Promise<{ status: "READY"; points: string[] }>;
  const job = ask(CATCHUP_PROMPT, text, catchupReply).then((r) => ({ status: "READY" as const, points: r.points }));
  cache.set(key, { at: Date.now(), size, job });
  job.catch(() => cache.delete(key));
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return job;
}
