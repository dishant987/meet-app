import { z } from "zod";
import { TRANSLATE_LANGUAGES, type TranslateLang } from "../services/translate.service.js";

export const roomCodeParams = z.object({
  roomCode: z.string().regex(/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/, "Invalid meeting code"),
});

export const createMeetingBody = z
  .object({
    title: z.string().trim().max(100).optional(),
    // scheduling (optional): start time with its UTC offset, e.g. 2026-11-12T10:00:00.000Z
    scheduledFor: z.iso.datetime({ offset: true }).optional(),
    durationMin: z.number().int().min(5).max(480).optional(),
    invitees: z.array(z.string().trim().toLowerCase().pipe(z.email("Enter valid email addresses"))).max(20, "Invite up to 20 people").optional(),
    timeZone: z.string().max(60).optional(), // host's zone, only for writing the time in the email
    // recurring: daily or weekly, this many meetings in total
    repeat: z.enum(["DAILY", "WEEKLY"]).optional(),
    teamId: z.string().min(1).max(40).optional(),
    repeatCount: z.number().int().min(2, "Repeat at least 2 times").max(12, "Repeat at most 12 times").optional(),
  })
  .refine((b) => !b.repeat || b.scheduledFor, { path: ["repeat"], message: "Pick a date and time to repeat a meeting" })
  .refine((b) => !b.invitees?.length || b.scheduledFor, { path: ["invitees"], message: "Pick a date and time to send invites" })
  .refine((b) => !b.scheduledFor || b.title, { path: ["title"], message: "Give the meeting a title" })
  .refine((b) => !b.scheduledFor || new Date(b.scheduledFor).getTime() > Date.now() - 5 * 60_000, {
    path: ["scheduledFor"],
    message: "Pick a time in the future",
  })
  .refine((b) => !b.scheduledFor || new Date(b.scheduledFor).getTime() < Date.now() + 366 * 86_400_000, {
    path: ["scheduledFor"],
    message: "Pick a date within the next year",
  });

/** My meetings list: search, filters, sort and page (all done in the database). */
export const myMeetingsQuery = z.object({
  q: z.string().trim().max(100).default(""),
  status: z.enum(["all", "live", "upcoming", "ended"]).default("all"),
  role: z.enum(["all", "hosted", "joined", "invited", "team"]).default("all"),
  sort: z.enum(["newest", "oldest", "soonest"]).default("newest"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});
export type MyMeetingsQuery = z.infer<typeof myMeetingsQuery>;

export const joinTokenBody = z.object({
  name: z.string().trim().min(1, "Name is required").max(50),
  hostKey: z.string().max(100).optional(), // the creator's browser: skips the waiting room
});
export const idParams = roomCodeParams.extend({ id: z.string().min(1).max(40) });
export const joinRequestBody = z.object({ ticket: z.string().min(1).max(100) });

export const translateBody = z.object({
  participantId: z.string().min(1).max(40),
  text: z.string().trim().min(1).max(1000),
  to: z.enum(Object.keys(TRANSLATE_LANGUAGES) as [TranslateLang, ...TranslateLang[]]),
});

export const actionParams = roomCodeParams.extend({
  index: z.coerce.number().int().min(0).max(49),
});
export const actionBody = z.object({ task: z.string().max(1000), done: z.boolean() });

export const pollParams = roomCodeParams.extend({ pollId: z.string().min(1).max(40) });
export const createPollBody = z.object({
  hostKey: z.string().max(100).optional(),
  question: z.string().trim().min(1, "Write a question").max(300),
  options: z
    .array(z.string().trim().min(1, "Options can't be empty").max(100))
    .min(2, "Add at least 2 options")
    .max(6, "Up to 6 options")
    .refine((o) => new Set(o.map((x) => x.toLowerCase())).size === o.length, "Options must be different"),
});
export const voteBody = z.object({ participantId: z.string().min(1).max(40), option: z.number().int().min(0).max(5) });

export const whiteboardBody = z.object({
  participantId: z.string().min(1).max(40),
  // Excalidraw elements: objects with a string id; anything else is refused
  elements: z.array(z.looseObject({ id: z.string().min(1).max(100), type: z.string().max(40) })).max(5000),
});

export const recapBody = z.object({
  participantId: z.string().min(1).max(40),
  mode: z.enum(["live", "catchup"]),
  timeZone: z.string().max(60).optional(), // times in the answer match what the person sees
});

export const todoDetectBody = z.object({ participantId: z.string().min(1).max(40), text: z.string().trim().min(8).max(500) });
export const todoAddBody = z.object({
  participantId: z.string().min(1).max(40),
  task: z.string().trim().min(3).max(200),
  owner: z.string().trim().max(80).nullish(),
  due: z.string().trim().max(60).nullish(),
});
export const todoParams = roomCodeParams.extend({ todoId: z.string().min(1).max(40) });

export const followUpSendBody = z.object({
  hostKey: z.string().max(100).optional(),
  subject: z.string().trim().min(3, "Write a subject").max(150),
  body: z.string().trim().min(10, "Write a message").max(5000),
  to: z.array(z.email().max(254)).min(1, "Pick at least one person").max(100),
  includeNotes: z.boolean().default(true),
});

export const askAllBody = z.object({
  question: z.string().trim().min(3, "Ask a question").max(500),
  timeZone: z.string().max(60).optional(),
});

export const notesTranslateBody = z.object({
  to: z.enum(Object.keys(TRANSLATE_LANGUAGES) as [TranslateLang, ...TranslateLang[]]),
});

export const chatBody = z.object({
  participantId: z.string().min(1).max(40),
  text: z.string().trim().min(1).max(1000),
});

export const transcriptBody = z.object({
  participantId: z.string().min(1).max(40),
  lines: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(1000),
        spokenAt: z.iso.datetime(),
      }),
    )
    .min(1)
    .max(50),
});

// Optional: a signed-in host is recognised by their session instead.
export const hostBody = z.object({ hostKey: z.string().max(100).optional() });

export const startRecordingBody = hostBody.extend({
  mimeType: z.string().regex(/^video\/(webm|mp4)(;.*)?$/, "Only WebM or MP4 video"),
  durationSec: z.number().int().min(0).max(24 * 3600),
  // the small audio-only copy for "Improve with the recording" (browsers that can't make one leave it out)
  audioMimeType: z.string().regex(/^audio\/webm(;.*)?$/, "Only WebM audio").optional(), // stored and sent to Whisper as .webm
});
export const recordingParams = roomCodeParams.extend({ id: z.string().min(1).max(40) });

export const answerBody = hostBody.extend({ admit: z.boolean() });
export const settingsBody = hostBody
  .extend({ waitingRoom: z.boolean().optional(), locked: z.boolean().optional() })
  .refine((b) => b.waitingRoom !== undefined || b.locked !== undefined, "Nothing to change");

const futureTime = z.iso.datetime({ offset: true }).refine((t) => new Date(t).getTime() > Date.now() - 5 * 60_000, "Pick a time in the future");

/** Host changes a meeting that hasn't started. `invitees` is the whole new guest list. */
export const updateScheduleBody = hostBody
  .extend({
    title: z.string().trim().min(1, "Give the meeting a title").max(100).optional(),
    scheduledFor: futureTime.optional(),
    durationMin: z.number().int().min(5).max(480).optional(),
    invitees: z.array(z.string().trim().toLowerCase().pipe(z.email("Enter valid email addresses"))).max(20, "Invite up to 20 people").optional(),
    timeZone: z.string().max(60).optional(),
  })
  .refine((b) => b.title !== undefined || b.scheduledFor !== undefined || b.durationMin !== undefined || b.invitees !== undefined, "Nothing to change");

export const cancelBody = hostBody.extend({
  timeZone: z.string().max(60).optional(),
  scope: z.enum(["one", "series"]).default("one"), // a recurring meeting: just this one, or all upcoming
});

export const rsvpBody = z.object({
  token: z.string().min(20).max(1000),
  answer: z.enum(["YES", "MAYBE", "NO"]).optional(), // left out: just read the current answer
});

export const askBody = z.object({
  question: z.string().trim().min(3, "Ask a full question").max(500, "Keep the question under 500 characters"),
  timeZone: z.string().max(60).optional(), // asker's zone: times in the answer match what their page shows
});
export const searchQuery = z.object({ q: z.string().trim().min(2, "Type at least 2 letters").max(100) });

/** Calendar range (what the month or week view shows), at most about two months at once. */
export const calendarQuery = z
  .object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) })
  .refine((q) => new Date(q.to) > new Date(q.from), { path: ["to"], message: "The end must be after the start" })
  .refine((q) => new Date(q.to).getTime() - new Date(q.from).getTime() <= 62 * 86_400_000, { path: ["to"], message: "Ask for at most 62 days" });

export const seriesParams = z.object({ seriesId: z.string().regex(/^[\w-]{8,40}$/) });
