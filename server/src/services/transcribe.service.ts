// "Improve with the recording": Groq Whisper re-listens to the meeting's audio (saved next to the video while
// recording) and writes a more accurate transcript. Live captions stay as they were (never overwritten); speaker
// names come from the caption said closest in time. The notes use this transcript for the part it covers.
import { waitUntil } from "@vercel/functions";
import { z } from "zod";
import { prisma } from "../config/db.js";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";
import { logger } from "../utils/logger.js";
import { authorize, type Access } from "./meeting.service.js";
import { downloadUrl } from "./storage.service.js";

const MAX_BYTES = 25 * 1024 * 1024; // Groq takes files up to 25 MB; its free plan also allows ~2 hours of audio an hour
const SPEAKER_WINDOW_MS = 15_000; // a caption within 15 s of a sentence names its speaker
const STALE_MS = 6 * 60_000; // a job that's been PENDING this long died with its function (the limit is 300 s)
const GENERIC_ERROR = "Something went wrong. Try again in a minute.";

export type Segment = { start: number; end: number; text: string; speaker: string | null };
type Line = { speakerName: string; text: string; spokenAt: Date };

/** A message we can show people; anything else (provider replies, network errors) stays in the logs. */
class Friendly extends Error {}

const whisperReply = z.object({
  segments: z.array(z.object({ start: z.number(), end: z.number(), text: z.string() })).default([]),
});

/** When the recording started: it's saved when it stops, `durationSec` before that. */
const recordingStart = (r: { createdAt: Date; durationSec: number }) => r.createdAt.getTime() - r.durationSec * 1000;

/** A PENDING job that never finished counts as failed, so the host can try again. */
const status = (r: { transcriptStatus: string | null; transcriptAt: Date | null }) =>
  r.transcriptStatus === "PENDING" && (!r.transcriptAt || Date.now() - r.transcriptAt.getTime() > STALE_MS) ? "FAILED" : r.transcriptStatus;

/** The newest finished recording that has an audio copy: the one everything here works on. */
const newestWithAudio = (meetingId: string) =>
  prisma.recording.findFirst({
    where: { meetingId, status: "READY", audioKey: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { id: true, createdAt: true, durationSec: true, transcript: true, transcriptStatus: true, transcriptError: true, transcriptAt: true },
  });

/** Speaker of each sentence = whoever had a live caption closest to when it ended (none within 15 s: unknown). */
export function nameSpeakers(segments: { start: number; end: number; text: string }[], startMs: number, captions: { speakerName: string; spokenAt: Date }[]): Segment[] {
  return segments
    .map((s) => ({ ...s, text: s.text.trim() }))
    .filter((s) => s.text)
    .map((s) => {
      // a live caption is saved when its sentence ends, so compare with the end of the sentence
      const at = startMs + s.end * 1000;
      let best: { speakerName: string; d: number } | null = null;
      for (const c of captions) {
        const d = Math.abs(c.spokenAt.getTime() - at);
        if (d <= SPEAKER_WINDOW_MS && (!best || d < best.d)) best = { speakerName: c.speakerName, d };
      }
      return { start: s.start, end: s.end, text: s.text, speaker: best?.speakerName ?? null };
    });
}

async function transcribe(recordingId: string) {
  const rec = await prisma.recording.findUniqueOrThrow({ where: { id: recordingId }, select: { audioKey: true, meetingId: true, createdAt: true, durationSec: true } });
  if (!rec.audioKey) throw new Friendly("This recording has no audio copy.");

  const audio = await fetch(await downloadUrl(rec.audioKey), { signal: AbortSignal.timeout(60_000) });
  if (!audio.ok) throw new Error(`Couldn't read the recording's audio (${audio.status})`);
  const tooLong = new Friendly("The recording is too long to improve (over about 2 hours).");
  if (Number(audio.headers.get("content-length") ?? 0) > MAX_BYTES) throw tooLong; // don't download what we'd reject
  const bytes = await audio.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) throw tooLong;

  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "audio/webm" }), "meeting.webm");
  form.append("model", "whisper-large-v3-turbo");
  form.append("response_format", "verbose_json");
  form.append("temperature", "0");
  const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: { authorization: `Bearer ${env.GROQ_API_KEY}` },
    body: form,
    signal: AbortSignal.timeout(180_000),
  });
  if (res.status === 429) throw new Friendly("The transcription service is busy. Try again in an hour.");
  if (!res.ok) throw new Error(`Whisper said ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const { segments } = whisperReply.parse(await res.json());

  const captions = await prisma.transcript.findMany({ where: { meetingId: rec.meetingId }, select: { speakerName: true, spokenAt: true } });
  const named = nameSpeakers(segments, recordingStart(rec), captions);
  await prisma.recording.update({ where: { id: recordingId }, data: { transcript: named, transcriptStatus: "READY", transcriptError: null } });
  logger.info({ recordingId, segments: named.length }, "Recording transcript ready");
}

/** Host: start improving the transcript from the newest recording that has an audio copy. Runs in the background. */
export async function improveTranscript(roomCode: string, access: Access) {
  const { meeting } = await authorize(roomCode, access, "host");
  if (!env.GROQ_API_KEY) throw new AppError(503, "NOT_CONFIGURED", "Improving transcripts isn't set up on this server.");
  const rec = await newestWithAudio(meeting.id);
  if (!rec) throw new AppError(409, "NO_AUDIO", "There's no recording to improve from. Recordings made from now on can be used.");
  const current = status(rec);
  if (current === "PENDING" || current === "READY") return { status: current }; // each run spends the free audio quota

  // claim it in one statement, so a double click can't start two jobs
  const stale = new Date(Date.now() - STALE_MS);
  const claimed = await prisma.recording.updateMany({
    where: { id: rec.id, OR: [{ transcriptStatus: null }, { transcriptStatus: { not: "PENDING" } }, { transcriptAt: null }, { transcriptAt: { lt: stale } }] },
    data: { transcriptStatus: "PENDING", transcriptError: null, transcriptAt: new Date() },
  });
  if (claimed.count === 0) return { status: "PENDING" as const };

  const job = transcribe(rec.id).catch(async (err) => {
    logger.error({ err, recordingId: rec.id }, "Recording transcript failed");
    const message = err instanceof Friendly ? err.message : GENERIC_ERROR;
    await prisma.recording.update({ where: { id: rec.id }, data: { transcriptStatus: "FAILED", transcriptError: message } }).catch(() => {});
  });
  waitUntil(job); // keep the Vercel function alive until it's done (up to its time limit)
  return { status: "PENDING" as const };
}

/** The improved transcript (members), with times as clock times; `canImprove` = a recording with audio exists. */
export async function improvedTranscript(roomCode: string, access: Access) {
  const { meeting } = await authorize(roomCode, access, "member");
  const rec = env.GROQ_API_KEY ? await newestWithAudio(meeting.id) : null;
  if (!rec) return { canImprove: false, status: null, error: null, lines: [] };
  const current = status(rec);
  const start = recordingStart(rec);
  const lines = ((rec.transcript as Segment[] | null) ?? []).map((s, i) => ({
    id: `r${i}`,
    speakerName: s.speaker ?? "Someone",
    text: s.text,
    spokenAt: new Date(start + s.start * 1000).toISOString(),
  }));
  const error = current === "FAILED" ? (rec.transcriptStatus === "PENDING" ? "It took too long. Try again." : rec.transcriptError) : null;
  return { canImprove: true, status: current, error, lines: current === "READY" ? lines : [] };
}

/**
 * For the notes: the recording's transcript for the time it covers, live captions for the rest of the meeting.
 * Falls back to the captions alone when most sentences couldn't be matched to a speaker (e.g. clocks far apart).
 */
export async function withRecording(meetingId: string, captions: Line[]): Promise<Line[]> {
  const rec = await newestWithAudio(meetingId);
  const segs = rec?.transcriptStatus === "READY" ? ((rec.transcript as Segment[] | null) ?? []) : [];
  if (!rec || segs.length === 0) return captions;
  const start = recordingStart(rec);
  const end = start + rec.durationSec * 1000;
  const outside = captions.filter((c) => c.spokenAt.getTime() < start || c.spokenAt.getTime() > end);
  // only fall back when there are captions for that time to fall back to (none at all: the recording is all we have)
  const captionsInside = captions.length - outside.length;
  if (captionsInside > 0 && segs.filter((s) => !s.speaker).length > segs.length / 2) return captions;
  const recorded = segs.map((s) => ({ speakerName: s.speaker ?? "Someone", text: s.text, spokenAt: new Date(start + s.start * 1000) }));
  return [...outside, ...recorded].sort((a, b) => a.spokenAt.getTime() - b.spokenAt.getTime());
}
