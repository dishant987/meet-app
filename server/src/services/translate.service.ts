// Translated live captions: one finished caption line → the viewer's language, via the same AI providers as notes.
import { z } from "zod";
import { prisma } from "../config/db.js";
import { AppError } from "../utils/AppError.js";
import { askAI } from "./ai.service.js";

/** Languages a viewer can read captions in (code → name the AI understands). Keep in sync with the client list. */
export const TRANSLATE_LANGUAGES = {
  en: "English",
  hi: "Hindi",
  gu: "Gujarati",
  mr: "Marathi",
  ta: "Tamil",
  te: "Telugu",
  es: "Spanish",
  fr: "French",
  de: "German",
} as const;
export type TranslateLang = keyof typeof TRANSLATE_LANGUAGES;

const reply = z.object({ text: z.string().trim().min(1).max(2000) });

// Everyone reading in the same language shares one AI call per line.
// shortcut: in-memory, per server instance; move to Redis if several instances run.
const MAX_CACHE = 1000;
const cache = new Map<string, Promise<string>>();

function translateText(text: string, to: TranslateLang) {
  const key = `${to}|${text}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const job = askAI(
    [
      {
        role: "system",
        content: `Translate live meeting captions into ${TRANSLATE_LANGUAGES[to]}. The text is speech-to-text, so it may lack punctuation or mix languages (e.g. Hinglish). It may also be a language written in Latin letters (e.g. Hindi typed in English letters): translate the meaning. Write the result in ${TRANSLATE_LANGUAGES[to]}'s own script (e.g. Hindi and Marathi in Devanagari). Keep names, numbers and product words as they are. Reply only as JSON: {"text": "..."}`,
      },
      { role: "user", content: text },
    ],
    (raw) => reply.parse(JSON.parse(raw)).text,
    // a caption is useless after a few seconds: Groq first (fastest), skip any provider that stalls
    { timeoutMs: 5_000, attempts: 1, first: "groq" },
  ).then((r) => r.result);
  cache.set(key, job);
  job.catch(() => cache.delete(key)); // don't keep failures; the next viewer tries again
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!); // oldest first
  return job;
}

export async function translateCaption(roomCode: string, participantId: string, text: string, to: TranslateLang) {
  const participant = await prisma.participant.findFirst({
    where: { id: participantId, meeting: { roomCode }, status: "ADMITTED" },
    select: { id: true },
  });
  if (!participant) throw new AppError(403, "NOT_IN_MEETING", "You are not a participant of this meeting");
  try {
    return { text: await translateText(text, to) };
  } catch {
    throw new AppError(503, "TRANSLATE_FAILED", "Couldn't translate captions right now");
  }
}
