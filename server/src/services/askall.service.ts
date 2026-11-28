// "Ask all my meetings": one question across every meeting you can see. Search finds the most relevant meetings;
// the AI answers only from their notes and the matching lines, and says which meetings it used.
import { z } from "zod";
import { prisma } from "../config/db.js";
import { AppError } from "../utils/AppError.js";
import { askAI } from "./ai.service.js";
import { clock } from "./ask.service.js";
import { assertCanAsk } from "./plan.service.js";
import { search } from "./search.service.js";

const MAX_MEETINGS = 6;

const SYSTEM = `You answer a question about the user's past meetings, using only the meeting extracts given (each starts with [M1], [M2], ...).
Rules:
- Answer in 1-4 short sentences, or a few lines starting with "- " for lists. Plain text, no markdown.
- Say which meeting and when, like "In Sprint planning (12 Nov) ...". Mention who when it matters.
- If the extracts don't answer it, say so plainly ("I couldn't find that in your meetings."). Never guess or use outside knowledge.
- sources: the labels of the meetings you actually used, e.g. ["M1","M3"] (empty if none).
Reply only as JSON: {"answer": "...", "sources": ["M1"]}`;

const reply = z.object({
  answer: z.string().trim().min(1).max(4000),
  sources: z.array(z.string()).max(MAX_MEETINGS).catch([]),
});
const plain = (s: string) => s.replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1").replace(/^#+\s*/gm, "");
const unmark = (s: string) => s.replace(/<<|>>/g, "");

export type AskAllSource = { roomCode: string; title: string; at: string };

export async function askAllMeetings(userId: string, question: string, timeZone?: string) {
  await assertCanAsk(userId);
  const { meetings } = await search(userId, question, { any: true });
  const top = meetings.slice(0, MAX_MEETINGS);
  // nothing matched: say so without spending an AI question
  if (top.length === 0) return { answer: "I couldn't find anything about that in your meetings. Try other words, like a project or a person's name.", sources: [] as AskAllSource[], ai: false };

  const rooms = top.map((m) => m.roomCode);
  const notes = await prisma.notes.findMany({
    where: { meeting: { roomCode: { in: rooms } }, status: "READY" },
    select: { meeting: { select: { roomCode: true } }, summary: true, decisions: true, actionItems: true },
  });
  const notesBy = new Map(notes.map((n) => [n.meeting.roomCode, n]));
  const hhmm = clock(timeZone);
  const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: timeZone || "UTC" });

  const extracts = top.map((m, i) => {
    const when = new Date(m.startedAt ?? m.scheduledFor ?? m.createdAt);
    const n = notesBy.get(m.roomCode);
    const said = m.hits
      .filter((h) => h.kind === "transcript" || h.kind === "chat")
      .map((h) => `${h.at ? `[${hhmm(new Date(h.at))}] ` : ""}${h.who ?? ""}: ${unmark(h.snippet)}`);
    return [
      `[M${i + 1}] ${m.title} (${day(when)})`,
      n ? `Summary: ${n.summary}\nDecisions: ${JSON.stringify(n.decisions)}\nAction items: ${JSON.stringify(n.actionItems)}` : "",
      said.length ? `Matching lines:\n${said.join("\n")}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  });

  let result: { provider: string; result: z.infer<typeof reply> };
  try {
    result = await askAI(
      [
        { role: "system", content: SYSTEM },
        { role: "user", content: `${extracts.join("\n\n")}\n\nQuestion: ${question}` },
      ],
      (raw) => reply.parse(JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1))),
      { timeoutMs: 20_000, attempts: 1, first: "groq" },
    );
  } catch {
    throw new AppError(503, "AI_UNAVAILABLE", "The AI didn't answer right now. Try again in a minute.");
  }
  const answer = plain(result.result.answer);
  const used = [...new Set(result.result.sources.map((s) => Number(s.replace(/\D/g, "")) - 1))].filter((i) => i >= 0 && i < top.length);
  const sources = used.map((i) => {
    const m = top[i]!;
    return { roomCode: m.roomCode, title: m.title, at: new Date(m.startedAt ?? m.scheduledFor ?? m.createdAt).toISOString() };
  });
  // counted against the daily AI-question limit, like questions about one meeting
  await prisma.aiQuestion.create({ data: { meetingId: null, userId, question, answer, provider: result.provider } });
  return { answer, sources, ai: true };
}
