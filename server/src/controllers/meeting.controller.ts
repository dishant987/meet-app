import type { Request, Response } from "express";
import * as meetingService from "../services/meeting.service.js";
import * as askService from "../services/ask.service.js";
import * as searchService from "../services/search.service.js";
import * as translateService from "../services/translate.service.js";
import * as actionsService from "../services/actions.service.js";
import * as pollService from "../services/poll.service.js";
import * as whiteboardService from "../services/whiteboard.service.js";
import * as recapService from "../services/recap.service.js";
import * as todoService from "../services/todo.service.js";
import * as followUpService from "../services/followup.service.js";
import * as askAllService from "../services/askall.service.js";
import * as notesTranslateService from "../services/notesTranslate.service.js";
import * as transcribeService from "../services/transcribe.service.js";
import { AppError } from "../utils/AppError.js";
import type { MyMeetingsQuery } from "../validators/meeting.validator.js";

// Express 5 forwards rejected promises to errorHandler, so no try/catch here.

/** Scheduling and invites (emails sent in your name): only from a confirmed account. */
function assertCanInvite(req: Request, invitees?: string[], scheduledFor?: string) {
  if ((invitees?.length || scheduledFor) && !req.user?.emailVerified)
    throw new AppError(403, "EMAIL_NOT_VERIFIED", "Confirm your email first to schedule and send invites. Check your inbox for our link.");
}

export async function create(req: Request, res: Response) {
  const { title, scheduledFor, durationMin, invitees, timeZone, repeat, repeatCount, teamId } = req.body;
  // scheduling and invites need an account (so emails can't be sent anonymously)
  if ((scheduledFor || invitees?.length) && !req.user)
    throw new AppError(401, "SIGN_IN_TO_SCHEDULE", "Sign in to schedule meetings and send invites");
  assertCanInvite(req, invitees, scheduledFor);
  const meeting = await meetingService.createMeeting({ title, scheduledFor, durationMin, invitees, timeZone, repeat, repeatCount, teamId }, req.user?.id);
  res.status(201).json({ success: true, data: meeting });
}

export async function getByCode(req: Request<{ roomCode: string }>, res: Response) {
  const meeting = await meetingService.getMeeting(req.params.roomCode);
  res.json({ success: true, data: meeting });
}

export async function joinToken(req: Request<{ roomCode: string }>, res: Response) {
  const data = await meetingService.joinMeeting(req.params.roomCode, req.body.name, req.user?.id, req.body.hostKey);
  res.json({ success: true, data });
}

export async function saveTranscript(req: Request<{ roomCode: string }>, res: Response) {
  const data = await meetingService.saveTranscript(req.params.roomCode, req.body.participantId, req.body.lines);
  res.status(201).json({ success: true, data });
}

// Who is asking: the host key (body or header) or a participant id (header) saved by the browser at join time.
const access = (req: Request): meetingService.Access => ({
  hostKey: (req.body?.hostKey as string | undefined) ?? req.get("x-host-key") ?? undefined,
  participantId: req.get("x-participant-id") ?? undefined,
  userId: req.user?.id,
});

export async function end(req: Request<{ roomCode: string }>, res: Response) {
  res.json({ success: true, data: await meetingService.endMeeting(req.params.roomCode, access(req)) });
}

export async function getNotes(req: Request<{ roomCode: string }>, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await meetingService.getNotes(req.params.roomCode, access(req)) });
}

export async function regenerateNotes(req: Request<{ roomCode: string }>, res: Response) {
  res.status(202).json({ success: true, data: await meetingService.regenerateNotes(req.params.roomCode, access(req)) });
}

export async function updateNotes(req: Request<{ roomCode: string }>, res: Response) {
  res.json({ success: true, data: await meetingService.updateNotes(req.params.roomCode, access(req), req.body.notes) });
}

export async function translate(req: Request<{ roomCode: string }>, res: Response) {
  res.json({ success: true, data: await translateService.translateCaption(req.params.roomCode, req.body.participantId, req.body.text, req.body.to) });
}

export async function saveChat(req: Request<{ roomCode: string }>, res: Response) {
  res.status(201).json({ success: true, data: await meetingService.saveChat(req.params.roomCode, req.body.participantId, req.body.text) });
}

export async function getChat(req: Request<{ roomCode: string }>, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await meetingService.getChat(req.params.roomCode, access(req)) });
}

export async function getTranscript(req: Request<{ roomCode: string }>, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await meetingService.getTranscript(req.params.roomCode, access(req)) });
}

export async function mine(req: Request, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await meetingService.listMyMeetings(req.user!.id, req.query as unknown as MyMeetingsQuery) });
}

export async function calendar(req: Request, res: Response) {
  res.set("cache-control", "no-store");
  const { from, to } = req.query as { from: string; to: string };
  res.json({ success: true, data: await meetingService.calendarMeetings(req.user!.id, new Date(from), new Date(to)) });
}

export async function stats(req: Request, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await meetingService.myStats(req.user!.id) });
}

export async function startRecording(req: Request<{ roomCode: string }>, res: Response) {
  const { mimeType, durationSec, audioMimeType } = req.body;
  res.status(201).json({ success: true, data: await meetingService.startRecordingUpload(req.params.roomCode, access(req), { mimeType, durationSec, audioMimeType }) });
}

export async function completeRecording(req: Request<{ roomCode: string; id: string }>, res: Response) {
  res.json({ success: true, data: await meetingService.completeRecordingUpload(req.params.roomCode, access(req), req.params.id) });
}

export async function listRecordings(req: Request<{ roomCode: string }>, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await meetingService.listRecordings(req.params.roomCode, access(req)) });
}

export async function emailNotes(req: Request<{ roomCode: string }>, res: Response) {
  res.json({ success: true, data: await meetingService.emailNotesAgain(req.params.roomCode, access(req)) });
}

export async function checkJoinRequest(req: Request<{ roomCode: string; id: string }>, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await meetingService.checkJoinRequest(req.params.roomCode, req.params.id, req.body.ticket) });
}

export async function listWaiting(req: Request<{ roomCode: string }>, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await meetingService.listWaiting(req.params.roomCode, access(req)) });
}

export async function answerJoinRequest(req: Request<{ roomCode: string; id: string }>, res: Response) {
  res.json({ success: true, data: await meetingService.answerJoinRequest(req.params.roomCode, access(req), req.params.id, req.body.admit) });
}

export async function updateSettings(req: Request<{ roomCode: string }>, res: Response) {
  const { waitingRoom, locked } = req.body;
  res.json({ success: true, data: await meetingService.updateSettings(req.params.roomCode, access(req), { waitingRoom, locked }) });
}

export async function muteParticipant(req: Request<{ roomCode: string; id: string }>, res: Response) {
  res.json({ success: true, data: await meetingService.muteParticipant(req.params.roomCode, access(req), req.params.id) });
}

export async function removeParticipant(req: Request<{ roomCode: string; id: string }>, res: Response) {
  res.json({ success: true, data: await meetingService.removeParticipant(req.params.roomCode, access(req), req.params.id) });
}

export async function getSchedule(req: Request<{ roomCode: string }>, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await meetingService.getSchedule(req.params.roomCode, access(req)) });
}

export async function updateSchedule(req: Request<{ roomCode: string }>, res: Response) {
  const { title, scheduledFor, durationMin, invitees, timeZone } = req.body;
  assertCanInvite(req, invitees);
  res.json({ success: true, data: await meetingService.updateSchedule(req.params.roomCode, access(req), { title, scheduledFor, durationMin, invitees, timeZone }) });
}

export async function cancel(req: Request<{ roomCode: string }>, res: Response) {
  res.json({ success: true, data: await meetingService.cancelMeeting(req.params.roomCode, access(req), req.body.timeZone, req.body.scope) });
}

/** A guest answers Yes / Maybe / No from the link in their invite (no sign-in). */
export async function rsvp(req: Request, res: Response) {
  res.json({ success: true, data: await meetingService.answerInvite(req.body.token, req.body.answer) });
}

/** Series link: which meeting to open now. */
export async function seriesCurrent(req: Request<{ seriesId: string }>, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await meetingService.currentInSeries(req.params.seriesId) });
}

export async function ask(req: Request<{ roomCode: string }>, res: Response) {
  res.status(201).json({ success: true, data: await askService.askAboutMeeting(req.params.roomCode, req.user!.id, req.body.question, req.body.timeZone) });
}

export async function questions(req: Request<{ roomCode: string }>, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await askService.myQuestions(req.params.roomCode, req.user!.id) });
}

export async function actions(req: Request, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await actionsService.listActions(req.user!.id) });
}

export async function setActionDone(req: Request<{ roomCode: string; index: string }>, res: Response) {
  const index = Number(req.params.index);
  res.json({ success: true, data: await actionsService.setActionDone(req.params.roomCode, access(req), index, req.body.task, req.body.done) });
}

export async function polls(req: Request<{ roomCode: string }>, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await pollService.listPolls(req.params.roomCode, access(req)) });
}

export async function createPoll(req: Request<{ roomCode: string }>, res: Response) {
  res.status(201).json({ success: true, data: await pollService.createPoll(req.params.roomCode, access(req), req.body.question, req.body.options) });
}

export async function vote(req: Request<{ roomCode: string; pollId: string }>, res: Response) {
  res.json({ success: true, data: await pollService.vote(req.params.roomCode, req.params.pollId, req.body.participantId, req.body.option) });
}

export async function closePoll(req: Request<{ roomCode: string; pollId: string }>, res: Response) {
  res.json({ success: true, data: await pollService.closePoll(req.params.roomCode, access(req), req.params.pollId) });
}

export async function getWhiteboard(req: Request<{ roomCode: string }>, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await whiteboardService.getWhiteboard(req.params.roomCode, access(req)) });
}

export async function saveWhiteboard(req: Request<{ roomCode: string }>, res: Response) {
  res.json({ success: true, data: await whiteboardService.saveWhiteboard(req.params.roomCode, req.body.participantId, req.body.elements) });
}

export async function recap(req: Request<{ roomCode: string }>, res: Response) {
  const { participantId, mode, timeZone } = req.body;
  const data = mode === "catchup" ? await recapService.catchUp(req.params.roomCode, participantId, timeZone) : await recapService.liveSummary(req.params.roomCode, participantId, timeZone);
  res.set("cache-control", "no-store");
  res.json({ success: true, data });
}

export async function detectTodo(req: Request<{ roomCode: string }>, res: Response) {
  res.json({ success: true, data: await todoService.detect(req.params.roomCode, req.body.participantId, req.body.text) });
}

export async function todos(req: Request<{ roomCode: string }>, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await todoService.list(req.params.roomCode, access(req)) });
}

export async function addTodo(req: Request<{ roomCode: string }>, res: Response) {
  const { participantId, ...todo } = req.body;
  res.status(201).json({ success: true, data: await todoService.add(req.params.roomCode, participantId, todo) });
}

export async function removeTodo(req: Request<{ roomCode: string; todoId: string }>, res: Response) {
  res.json({ success: true, data: await todoService.remove(req.params.roomCode, req.params.todoId, access(req)) });
}

export async function followUpDraft(req: Request<{ roomCode: string }>, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await followUpService.draft(req.params.roomCode, access(req)) });
}

export async function followUpSend(req: Request<{ roomCode: string }>, res: Response) {
  const { hostKey: _k, ...input } = req.body;
  res.json({ success: true, data: await followUpService.send(req.params.roomCode, access(req), input) });
}

export async function askAll(req: Request, res: Response) {
  res.json({ success: true, data: await askAllService.askAllMeetings(req.user!.id, req.body.question, req.body.timeZone) });
}

export async function translateNotes(req: Request<{ roomCode: string }>, res: Response) {
  res.json({ success: true, data: await notesTranslateService.translateNotes(req.params.roomCode, access(req), req.body.to) });
}

export async function improveTranscript(req: Request<{ roomCode: string }>, res: Response) {
  const data = await transcribeService.improveTranscript(req.params.roomCode, access(req));
  res.status(data.status === "READY" ? 200 : 202).json({ success: true, data }); // READY: already done, nothing started
}

export async function improvedTranscript(req: Request<{ roomCode: string }>, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await transcribeService.improvedTranscript(req.params.roomCode, access(req)) });
}

export async function search(req: Request, res: Response) {
  res.set("cache-control", "no-store");
  res.json({ success: true, data: await searchService.search(req.user!.id, String(req.query.q)) });
}
