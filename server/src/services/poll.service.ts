// In-call polls: the host asks, everyone in the call votes (one vote each, can change it), results are live.
import { prisma } from "../config/db.js";
import { AppError } from "../utils/AppError.js";
import { authorize, type Access } from "./meeting.service.js";

const MAX_POLLS = 20; // per meeting
// shortcut: one vote per participant record; leaving and rejoining makes a new record that can vote again.
// Dedupe by userId for signed-in people if this matters.

async function admitted(roomCode: string, participantId: string) {
  const p = await prisma.participant.findFirst({
    where: { id: participantId, meeting: { roomCode }, status: "ADMITTED" },
    select: { id: true, meetingId: true },
  });
  if (!p) throw new AppError(403, "NOT_IN_MEETING", "You are not a participant of this meeting");
  return p;
}

/** Polls of a meeting with vote counts; `myVote` for the asking participant (null if they haven't voted). */
export async function listPolls(roomCode: string, access: Access) {
  const { meeting } = await authorize(roomCode, access, "member");
  const polls = await prisma.poll.findMany({
    where: { meetingId: meeting.id },
    orderBy: { createdAt: "asc" },
    select: { id: true, question: true, options: true, createdAt: true, closedAt: true, votes: { select: { participantId: true, option: true } } },
  });
  return polls.map(({ votes, options, ...p }) => {
    const labels = options as string[];
    const counts = labels.map((_, i) => votes.filter((v) => v.option === i).length);
    const mine = access.participantId ? votes.find((v) => v.participantId === access.participantId) : undefined;
    return { ...p, options: labels, counts, total: votes.length, myVote: mine?.option ?? null };
  });
}

export async function createPoll(roomCode: string, access: Access, question: string, options: string[]) {
  const { meeting } = await authorize(roomCode, access, "host");
  if (meeting.status === "ENDED") throw new AppError(409, "MEETING_ENDED", "This meeting has ended");
  if ((await prisma.poll.count({ where: { meetingId: meeting.id } })) >= MAX_POLLS)
    throw new AppError(409, "TOO_MANY_POLLS", `A meeting can have up to ${MAX_POLLS} polls`);
  const poll = await prisma.poll.create({ data: { meetingId: meeting.id, question, options }, select: { id: true } });
  return poll;
}

export async function vote(roomCode: string, pollId: string, participantId: string, option: number) {
  const p = await admitted(roomCode, participantId);
  const poll = await prisma.poll.findFirst({ where: { id: pollId, meetingId: p.meetingId }, select: { options: true, closedAt: true } });
  if (!poll) throw new AppError(404, "POLL_NOT_FOUND", "This poll doesn't exist");
  if (poll.closedAt) throw new AppError(409, "POLL_CLOSED", "This poll is closed");
  if (option >= (poll.options as string[]).length) throw new AppError(400, "BAD_OPTION", "Pick one of the poll's options");
  await prisma.pollVote.upsert({
    where: { pollId_participantId: { pollId, participantId } },
    create: { pollId, participantId, option },
    update: { option },
  });
  return { pollId, option };
}

export async function closePoll(roomCode: string, access: Access, pollId: string) {
  const { meeting } = await authorize(roomCode, access, "host");
  const { count } = await prisma.poll.updateMany({ where: { id: pollId, meetingId: meeting.id, closedAt: null }, data: { closedAt: new Date() } });
  if (count === 0 && !(await prisma.poll.findFirst({ where: { id: pollId, meetingId: meeting.id }, select: { id: true } })))
    throw new AppError(404, "POLL_NOT_FOUND", "This poll doesn't exist");
  return { pollId, closed: true };
}

/** "Poll: Which day? Monday 3, Tuesday 1 (4 votes)" lines for the AI notes prompt. */
export async function pollLines(meetingId: string) {
  const polls = await prisma.poll.findMany({ where: { meetingId }, orderBy: { createdAt: "asc" }, select: { question: true, options: true, votes: { select: { option: true } } } });
  return polls.map((p) => {
    const labels = p.options as string[];
    const results = labels.map((l, i) => `${l} ${p.votes.filter((v) => v.option === i).length}`).join(", ");
    return `Poll: ${p.question} -> ${results} (${p.votes.length} votes)`;
  });
}
