// Shared whiteboard: browsers sync live over LiveKit; this keeps the latest drawing for late joiners and the notes page.
import { prisma } from "../config/db.js";
import { Prisma } from "../generated/prisma/client.js";
import { AppError } from "../utils/AppError.js";
import { authorize, type Access } from "./meeting.service.js";

const SAVE_AFTER_END_MS = 5 * 60_000; // last saves from people leaving can arrive just after the meeting ends

export async function getWhiteboard(roomCode: string, access: Access) {
  const { meeting } = await authorize(roomCode, access, "member");
  const wb = await prisma.whiteboard.findUnique({ where: { meetingId: meeting.id }, select: { elements: true, updatedAt: true } });
  return wb ?? { elements: [], updatedAt: null };
}

/**
 * Any admitted participant may save (everyone holds the same merged drawing, so the newest save wins).
 * `elements` is only shape-checked here; the browser runs them through Excalidraw's restore before drawing.
 */
export async function saveWhiteboard(roomCode: string, participantId: string, elements: Prisma.InputJsonValue[]) {
  const p = await prisma.participant.findFirst({
    where: { id: participantId, meeting: { roomCode }, status: "ADMITTED" },
    select: { meetingId: true, meeting: { select: { endedAt: true } } },
  });
  if (!p) throw new AppError(403, "NOT_IN_MEETING", "You are not a participant of this meeting");
  if (p.meeting.endedAt && Date.now() - p.meeting.endedAt.getTime() > SAVE_AFTER_END_MS)
    throw new AppError(409, "MEETING_ENDED", "This meeting has ended");
  await prisma.whiteboard.upsert({
    where: { meetingId: p.meetingId },
    create: { meetingId: p.meetingId, elements },
    update: { elements },
  });
  return { saved: elements.length };
}
