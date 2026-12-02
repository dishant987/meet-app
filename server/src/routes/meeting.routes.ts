import { Router } from "express";
import * as meeting from "../controllers/meeting.controller.js";
import { validate } from "../middlewares/validate.js";
import { inviteLimiter, limit } from "../middlewares/rateLimit.js";
import { requireConfirmed } from "../middlewares/auth.js";
import {
  createMeetingBody,
  answerBody,
  cancelBody,
  updateScheduleBody,
  hostBody,
  idParams,
  joinRequestBody,
  joinTokenBody,
  myMeetingsQuery,
  settingsBody,
  recordingParams,
  roomCodeParams,
  startRecordingBody,
  transcriptBody,
  chatBody,
  translateBody,
  actionParams,
  actionBody,
  pollParams,
  createPollBody,
  voteBody,
  whiteboardBody,
  recapBody,
  todoDetectBody,
  todoAddBody,
  todoParams,
  followUpSendBody,
  askAllBody,
  notesTranslateBody,
  rsvpBody,
  askBody,
  calendarQuery,
  searchQuery,
  seriesParams,
} from "../validators/meeting.validator.js";
import { notesContent } from "../services/notes.service.js";

export const meetingRoutes = Router();

meetingRoutes.post("/", limit(20), validate({ body: createMeetingBody }), inviteLimiter, meeting.create);
// before "/:roomCode" so "mine" / "stats" aren't read as codes
meetingRoutes.get("/mine", requireConfirmed, limit(120), validate({ query: myMeetingsQuery }), meeting.mine);
meetingRoutes.get("/stats", requireConfirmed, limit(60), meeting.stats);
meetingRoutes.get("/calendar", requireConfirmed, limit(120), validate({ query: calendarQuery }), meeting.calendar);
meetingRoutes.get("/actions", requireConfirmed, limit(60), meeting.actions);
// one question across all my meetings (Search page); counts toward the daily AI questions
meetingRoutes.post("/ask-all", requireConfirmed, limit(10), validate({ body: askAllBody }), meeting.askAll);
meetingRoutes.get("/search", requireConfirmed, limit(60), validate({ query: searchQuery }), meeting.search);
meetingRoutes.post("/rsvp", limit(30), validate({ body: rsvpBody }), meeting.rsvp);
meetingRoutes.get("/series/:seriesId/current", limit(60), validate({ params: seriesParams }), meeting.seriesCurrent);
meetingRoutes.get("/:roomCode", validate({ params: roomCodeParams }), meeting.getByCode);
meetingRoutes.post(
  "/:roomCode/token",
  limit(30),
  validate({ params: roomCodeParams, body: joinTokenBody }),
  meeting.joinToken,
);
meetingRoutes.post(
  "/:roomCode/transcript",
  limit(120),
  validate({ params: roomCodeParams, body: transcriptBody }),
  meeting.saveTranscript,
);
meetingRoutes.post("/:roomCode/end", limit(20), validate({ params: roomCodeParams, body: hostBody }), meeting.end);
meetingRoutes.get("/:roomCode/notes", limit(60), validate({ params: roomCodeParams }), meeting.getNotes);
meetingRoutes.post(
  "/:roomCode/notes/regenerate",
  limit(5),
  validate({ params: roomCodeParams, body: hostBody }),
  meeting.regenerateNotes,
);
meetingRoutes.patch(
  "/:roomCode/notes",
  limit(30),
  validate({ params: roomCodeParams, body: hostBody.extend({ notes: notesContent }) }),
  meeting.updateNotes,
);
// ~1 finished line every few seconds per speaker; 120/min per viewer covers a busy call
meetingRoutes.post("/:roomCode/translate", limit(120), validate({ params: roomCodeParams, body: translateBody }), meeting.translate);
meetingRoutes.patch("/:roomCode/actions/:index", limit(60), validate({ params: actionParams, body: actionBody }), meeting.setActionDone);
meetingRoutes.get("/:roomCode/polls", limit(120), validate({ params: roomCodeParams }), meeting.polls);
meetingRoutes.post("/:roomCode/polls", limit(20), validate({ params: roomCodeParams, body: createPollBody }), meeting.createPoll);
meetingRoutes.post("/:roomCode/polls/:pollId/vote", limit(60), validate({ params: pollParams, body: voteBody }), meeting.vote);
meetingRoutes.post("/:roomCode/polls/:pollId/close", limit(20), validate({ params: pollParams, body: hostBody }), meeting.closePoll);
meetingRoutes.get("/:roomCode/whiteboard", limit(60), validate({ params: roomCodeParams }), meeting.getWhiteboard);
// saved a few seconds after drawing stops, by whoever drew
meetingRoutes.put("/:roomCode/whiteboard", limit(60), validate({ params: roomCodeParams, body: whiteboardBody }), meeting.saveWhiteboard);
// AI recap in the call; answers are shared per meeting for 45 s, so this stays cheap
meetingRoutes.post("/:roomCode/recap", limit(20), validate({ params: roomCodeParams, body: recapBody }), meeting.recap);
// to-dos during the call; detect is called only for sentences that sound like a commitment
meetingRoutes.post("/:roomCode/todos/detect", limit(30), validate({ params: roomCodeParams, body: todoDetectBody }), meeting.detectTodo);
meetingRoutes.get("/:roomCode/todos", limit(120), validate({ params: roomCodeParams }), meeting.todos);
meetingRoutes.post("/:roomCode/todos", limit(30), validate({ params: roomCodeParams, body: todoAddBody }), meeting.addTodo);
meetingRoutes.delete("/:roomCode/todos/:todoId", limit(30), validate({ params: todoParams }), meeting.removeTodo);
// the host's follow-up email after the meeting: AI draft, then send (same limit as emailing the notes)
meetingRoutes.post("/:roomCode/follow-up/draft", limit(10, 15 * 60_000), validate({ params: roomCodeParams, body: hostBody }), meeting.followUpDraft);
meetingRoutes.post("/:roomCode/follow-up/send", limit(3, 15 * 60_000), validate({ params: roomCodeParams, body: followUpSendBody }), meeting.followUpSend);
// notes page "Read in …": anyone who can read the notes; shared per meeting + language for an hour
meetingRoutes.post("/:roomCode/notes/translate", limit(10), validate({ params: roomCodeParams, body: notesTranslateBody }), meeting.translateNotes);
// "Improve with the recording" (Groq Whisper): host starts it, members read it; Whisper's free plan has daily limits
meetingRoutes.post("/:roomCode/transcript/improve", limit(10, 15 * 60_000), validate({ params: roomCodeParams, body: hostBody }), meeting.improveTranscript);
meetingRoutes.get("/:roomCode/transcript/improved", limit(60), validate({ params: roomCodeParams }), meeting.improvedTranscript);
meetingRoutes.post("/:roomCode/chat", limit(60), validate({ params: roomCodeParams, body: chatBody }), meeting.saveChat);
meetingRoutes.get("/:roomCode/chat", limit(30), validate({ params: roomCodeParams }), meeting.getChat);
meetingRoutes.post("/:roomCode/ask", requireConfirmed, limit(10), validate({ params: roomCodeParams, body: askBody }), meeting.ask);
meetingRoutes.get("/:roomCode/ask", requireConfirmed, limit(60), validate({ params: roomCodeParams }), meeting.questions);
meetingRoutes.get("/:roomCode/transcript", limit(30), validate({ params: roomCodeParams }), meeting.getTranscript);
meetingRoutes.post("/:roomCode/recordings", limit(10), validate({ params: roomCodeParams, body: startRecordingBody }), meeting.startRecording);
meetingRoutes.post(
  "/:roomCode/recordings/:id/complete",
  limit(10),
  validate({ params: recordingParams, body: hostBody }),
  meeting.completeRecording,
);
meetingRoutes.get("/:roomCode/recordings", limit(30), validate({ params: roomCodeParams }), meeting.listRecordings);
meetingRoutes.post("/:roomCode/notes/email", limit(3, 15 * 60_000), validate({ params: roomCodeParams, body: hostBody }), meeting.emailNotes);

// Host controls. The waiting person's browser polls /requests/:id every ~2 s; the host's polls /waiting every ~3 s.
meetingRoutes.post("/:roomCode/requests/:id", limit(90), validate({ params: idParams, body: joinRequestBody }), meeting.checkJoinRequest);
meetingRoutes.get("/:roomCode/waiting", limit(90), validate({ params: roomCodeParams }), meeting.listWaiting);
meetingRoutes.post("/:roomCode/waiting/:id", limit(60), validate({ params: idParams, body: answerBody }), meeting.answerJoinRequest);
meetingRoutes.patch("/:roomCode/settings", limit(30), validate({ params: roomCodeParams, body: settingsBody }), meeting.updateSettings);
meetingRoutes.post("/:roomCode/participants/:id/mute", limit(60), validate({ params: idParams, body: hostBody }), meeting.muteParticipant);
meetingRoutes.post("/:roomCode/participants/:id/remove", limit(30), validate({ params: idParams, body: hostBody }), meeting.removeParticipant);

// Scheduled meetings: the host edits or cancels them before they start (guests get calendar updates)
meetingRoutes.get("/:roomCode/schedule", limit(60), validate({ params: roomCodeParams }), meeting.getSchedule);
meetingRoutes.patch("/:roomCode/schedule", limit(20), validate({ params: roomCodeParams, body: updateScheduleBody }), inviteLimiter, meeting.updateSchedule);
meetingRoutes.post("/:roomCode/cancel", limit(20), validate({ params: roomCodeParams, body: cancelBody }), meeting.cancel);
