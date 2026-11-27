// Action item tracker: every to-do from the AI notes of meetings you can see, with a done checkbox.
// "done" lives on each item inside Notes.actionItems (JSON), so the notes page and the tracker share it.
import { prisma } from "../config/db.js";
import { AppError } from "../utils/AppError.js";
import { authorize, whereMine, type Access } from "./meeting.service.js";
import type { NotesContent } from "./notes.service.js";

type Item = NotesContent["actionItems"][number];

/** All action items from my meetings (hosted, joined, invited, team) whose notes are ready, newest meeting first. */
export async function listActions(userId: string) {
  const meetings = await prisma.meeting.findMany({
    where: { AND: [await whereMine(userId), { notes: { status: "READY" } }] },
    orderBy: { createdAt: "desc" },
    take: 300, // shortcut: newest 300 meetings with notes; page it if someone has more
    select: { roomCode: true, title: true, createdAt: true, startedAt: true, notes: { select: { title: true, actionItems: true } } },
  });
  return meetings.flatMap((m) =>
    ((m.notes?.actionItems ?? []) as Item[]).map((a, index) => ({
      roomCode: m.roomCode,
      meetingTitle: m.notes?.title || m.title,
      meetingAt: m.startedAt ?? m.createdAt,
      index,
      task: a.task,
      owner: a.owner ?? null,
      dueDate: a.dueDate ?? null,
      done: !!a.done,
    })),
  );
}

/** Tick / untick one item. Anyone who can read the notes may do it. `task` guards against the host having edited the list. */
export async function setActionDone(roomCode: string, access: Access, index: number, task: string, done: boolean) {
  const { meeting } = await authorize(roomCode, access, "member");
  const notes = await prisma.notes.findUnique({ where: { meetingId: meeting.id }, select: { status: true, actionItems: true } });
  if (!notes || notes.status !== "READY") throw new AppError(409, "NOTES_NOT_READY", "Notes aren't ready yet");
  const items = notes.actionItems as Item[];
  if (items[index]?.task !== task) throw new AppError(409, "NOTES_CHANGED", "The notes were changed. Reload to see the latest list.");
  items[index] = { ...items[index]!, done };
  await prisma.notes.update({ where: { meetingId: meeting.id }, data: { actionItems: items } });
  return { index, done };
}
