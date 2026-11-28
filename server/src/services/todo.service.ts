// To-dos during a call. The speaker's browser sends sentences that sound like a commitment; the AI says whether
// it is a task (and whose, by when). People confirm with "Add"; confirmed to-dos always reach the notes.
import { z } from "zod";
import { prisma } from "../config/db.js";
import { AppError } from "../utils/AppError.js";
import { askAI } from "./ai.service.js";
import { authorize, type Access } from "./meeting.service.js";

const MAX_TODOS = 100; // per meeting

const detectReply = z.object({
  todo: z
    .object({
      task: z.string().trim().min(3).max(200),
      owner: z.string().trim().max(80).nullish().transform((v) => v || null),
      due: z.string().trim().max(60).nullish().transform((v) => v || null),
    })
    .nullable()
    .catch(null),
});

const DETECT_PROMPT = `You read one sentence said in a meeting (it can be English, Hindi or Hinglish; speech-to-text may have small mistakes).
Decide if it is a concrete task someone commits to or is asked to do ("I'll send the deck by Friday", "Aman, can you write the notes?", "main kal report bhej dunga").
Not a task: opinions, past events, questions about facts, vague wishes ("we should think about it"), and quick checks about the call itself ("can you hear me?", "can you see my screen?", "please mute").
If it is a task, write it as a short imperative in English ("Send the deck"), the owner's name (the speaker if they say I/me/main) and the due time in short English ("by Friday", "by tomorrow"), else null.
Reply only as JSON: {"todo": null} or {"todo": {"task": "...", "owner": "...", "due": "..."}}`;

async function admitted(roomCode: string, participantId: string) {
  const p = await prisma.participant.findFirst({
    where: { id: participantId, meeting: { roomCode }, status: "ADMITTED" },
    select: { id: true, name: true, meeting: { select: { id: true, status: true } } },
  });
  if (!p) throw new AppError(403, "NOT_IN_MEETING", "You are not a participant of this meeting");
  return p;
}

/** Is this sentence (said by this participant) a task? null when not, or when the AI can't tell right now. */
export async function detect(roomCode: string, participantId: string, text: string) {
  const p = await admitted(roomCode, participantId);
  if (p.meeting.status === "ENDED") return { todo: null };
  try {
    const { result } = await askAI(
      [
        { role: "system", content: DETECT_PROMPT },
        { role: "user", content: `Speaker: ${p.name}\nSentence: ${text}` },
      ],
      (raw) => detectReply.parse(JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1))),
      { timeoutMs: 8_000, attempts: 1, first: "groq" }, // a suggestion is only useful right after it's said
    );
    return result;
  } catch {
    return { todo: null }; // a missed suggestion is fine; never bother the speaker with an error
  }
}

export async function list(roomCode: string, access: Access) {
  const { meeting } = await authorize(roomCode, access, "member");
  return prisma.meetingTodo.findMany({
    where: { meetingId: meeting.id },
    orderBy: { createdAt: "asc" },
    select: { id: true, task: true, owner: true, due: true, addedBy: true, addedById: true, createdAt: true },
  });
}

export async function add(roomCode: string, participantId: string, todo: { task: string; owner?: string | null; due?: string | null }) {
  const p = await admitted(roomCode, participantId);
  if (p.meeting.status === "ENDED") throw new AppError(409, "MEETING_ENDED", "This meeting has ended");
  if ((await prisma.meetingTodo.count({ where: { meetingId: p.meeting.id } })) >= MAX_TODOS)
    throw new AppError(409, "TOO_MANY_TODOS", `A meeting can have up to ${MAX_TODOS} to-dos`);
  // the same task twice (two people pressing Add) stays one
  const same = await prisma.meetingTodo.findFirst({ where: { meetingId: p.meeting.id, task: { equals: todo.task, mode: "insensitive" } }, select: { id: true } });
  if (same) return same;
  return prisma.meetingTodo.create({
    data: { meetingId: p.meeting.id, task: todo.task, owner: todo.owner || null, due: todo.due || null, addedById: p.id, addedBy: p.name },
    select: { id: true },
  });
}

/** Whoever added it, or the host, can take it back. */
export async function remove(roomCode: string, todoId: string, access: Access) {
  const { meeting, isHost } = await authorize(roomCode, access, "member");
  const todo = await prisma.meetingTodo.findFirst({ where: { id: todoId, meetingId: meeting.id }, select: { addedById: true } });
  if (!todo) throw new AppError(404, "TODO_NOT_FOUND", "This to-do doesn't exist");
  if (!isHost && todo.addedById !== access.participantId) throw new AppError(403, "NOT_YOURS", "Only the person who added it or the host can remove it");
  await prisma.meetingTodo.delete({ where: { id: todoId } });
  return { removed: true };
}

type Item = { task: string; owner: string | null; dueDate: string | null };
// lower case, no punctuation, no "the/a", and no trailing due phrase ("by Wednesday evening")
const norm = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .replace(/\b(by|before|until|till|tomorrow|today|tonight)\b.*$/, "")
    .replace(/\b(the|a|an)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
/** Same task in other words? "Write the release notes" ~ "Write release notes by Wednesday". */
export function sameTask(a: string, b: string) {
  const x = norm(a);
  const y = norm(b);
  return !!x && !!y && (x === y || x.startsWith(y) || y.startsWith(x));
}

/** Confirmed to-dos the AI's action items don't already have are added (and fill in a missing owner / due date). */
export async function mergeIntoActionItems(meetingId: string, items: Item[]): Promise<Item[]> {
  const todos = await prisma.meetingTodo.findMany({ where: { meetingId }, orderBy: { createdAt: "asc" }, select: { task: true, owner: true, due: true } });
  const merged = items.map((i) => ({ ...i }));
  for (const t of todos) {
    const match = merged.find((i) => sameTask(i.task, t.task));
    if (match) {
      match.owner ??= t.owner;
      match.dueDate ??= t.due;
    } else merged.push({ task: t.task, owner: t.owner, dueDate: t.due });
  }
  return merged.slice(0, 50);
}

/** Lines for the notes prompt. */
export async function todoLines(meetingId: string) {
  const todos = await prisma.meetingTodo.findMany({ where: { meetingId }, orderBy: { createdAt: "asc" }, select: { task: true, owner: true, due: true } });
  return todos.map((t) => `- ${t.task}${t.owner ? ` (owner: ${t.owner})` : ""}${t.due ? ` (due: ${t.due})` : ""}`);
}
