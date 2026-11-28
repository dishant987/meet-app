-- CreateTable
CREATE TABLE "MeetingTodo" (
    "id" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "task" TEXT NOT NULL,
    "owner" TEXT,
    "due" TEXT,
    "addedById" TEXT NOT NULL,
    "addedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MeetingTodo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MeetingTodo_meetingId_idx" ON "MeetingTodo"("meetingId");

-- AddForeignKey
ALTER TABLE "MeetingTodo" ADD CONSTRAINT "MeetingTodo_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;
