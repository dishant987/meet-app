// Notes in another language: the notes page's "Read in …" menu. One AI call per meeting + language + notes text,
// shared by everyone reading it. Names stay as they are; list lengths must match so items line up with the original.
import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "../config/db.js";
import { AppError } from "../utils/AppError.js";
import { askAI } from "./ai.service.js";
import { authorize, type Access } from "./meeting.service.js";
import { notesContent } from "./notes.service.js";
import { TRANSLATE_LANGUAGES, type TranslateLang } from "./translate.service.js";

const KEEP_MS = 60 * 60_000;
// shortcut: in-memory per server instance (each may make its own call); store translations in the DB if this gets costly
const cache = new Map<string, { at: number; job: Promise<Translated> }>();

const text = z.string().trim().max(5000);
const shape = z.object({
  title: text,
  summary: text,
  keyPoints: z.array(text),
  decisions: z.array(text),
  openQuestions: z.array(text),
  tasks: z.array(text),
  dues: z.array(text.nullable()),
});
type Translated = z.infer<typeof shape>;

export async function translateNotes(roomCode: string, access: Access, to: TranslateLang) {
  const { meeting } = await authorize(roomCode, access, "member");
  const row = await prisma.notes.findUnique({ where: { meetingId: meeting.id } });
  if (!row || row.status !== "READY") throw new AppError(409, "NOTES_NOT_READY", "The notes aren't ready yet");
  const n = notesContent.parse(row);
  const source: Translated = {
    title: n.title,
    summary: n.summary,
    keyPoints: n.keyPoints,
    decisions: n.decisions,
    openQuestions: n.openQuestions,
    tasks: n.actionItems.map((a) => a.task),
    dues: n.actionItems.map((a) => a.dueDate),
  };

  // keyed on the text itself: ticking an action item changes the row, not the text, so no new translation
  const key = `${meeting.id}|${to}|${createHash("sha1").update(JSON.stringify(source)).digest("hex")}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.job;

  const lang = TRANSLATE_LANGUAGES[to];
  const job = askAI(
    [
      {
        role: "system",
        content: `Translate the values of this meeting-notes JSON into ${lang}, written in ${lang}'s own script. Keep people's names, product names and numbers as they are. Keep every array the same length and order, and null stays null. Reply only with the same JSON shape.`,
      },
      { role: "user", content: JSON.stringify(source) },
    ],
    (raw) => {
      const t = shape.parse(JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)));
      // items must line up with the original (ticks and owners are matched by position)
      for (const k of ["keyPoints", "decisions", "openQuestions", "tasks", "dues"] as const)
        if (t[k].length !== source[k].length) throw new Error(`${k}: ${t[k].length} items instead of ${source[k].length}`);
      return t;
    },
    { timeoutMs: 30_000, attempts: 1, first: "groq" },
  )
    .then((r) => r.result)
    .catch(() => {
      throw new AppError(503, "TRANSLATE_FAILED", "Couldn't translate the notes right now. Try again in a minute.");
    });
  cache.set(key, { at: Date.now(), job });
  job.catch(() => cache.delete(key));
  if (cache.size > 300) cache.delete(cache.keys().next().value!);
  return job;
}
