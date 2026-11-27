import { useCallback, useEffect, useRef, useState } from "react";
import { useDataChannel } from "@livekit/components-react";
import { toast } from "sonner";
import { errorMessage, meetingsApi, type Poll } from "@/lib/api";
import { getHostKey } from "@/lib/meetingAccess";

const ping = new TextEncoder().encode("{}");

/**
 * Polls in a call. The server keeps them; a "poll" data message tells everyone to reload after any change,
 * so people see new polls and live results at once. Late joiners load them on arrival.
 */
export function usePolls(roomCode: string, participantId: string, isHost: boolean, openPanel: () => void) {
  const hostKey = isHost ? getHostKey(roomCode) : undefined;
  const [polls, setPolls] = useState<Poll[]>([]);
  const seen = useRef<Set<string> | null>(null); // null until the first load, so old polls don't pop up
  const openRef = useRef(openPanel);
  useEffect(() => {
    openRef.current = openPanel;
  }, [openPanel]);

  const refresh = useCallback(async () => {
    try {
      const headers: Record<string, string> = { "x-participant-id": participantId, ...(hostKey ? { "x-host-key": hostKey } : {}) };
      const list = await meetingsApi.polls(roomCode, headers);
      if (seen.current) {
        for (const p of list)
          if (!seen.current.has(p.id) && !p.closedAt && !isHost)
            toast(`New poll: ${p.question}`, { id: `poll-${p.id}`, duration: 15_000, action: { label: "Vote", onClick: () => openRef.current() } });
      }
      seen.current = new Set(list.map((p) => p.id));
      setPolls(list);
    } catch {
      /* next change or panel open tries again */
    }
  }, [roomCode, participantId, hostKey, isHost]);

  const { send } = useDataChannel("poll", () => void refresh());
  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Run a change, then reload and tell everyone. Errors become a toast; returns false on failure. */
  const change = useCallback(
    async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        await refresh();
        send(ping, { reliable: true }).catch(() => {});
        return true;
      } catch (err) {
        toast.error(errorMessage(err));
        void refresh();
        return false;
      }
    },
    [refresh, send],
  );

  return {
    polls,
    refresh,
    /** open polls I haven't answered yet (dock badge) */
    unanswered: polls.filter((p) => !p.closedAt && p.myVote === null).length,
    create: (question: string, options: string[]) => change(() => meetingsApi.createPoll(roomCode, hostKey, question, options)),
    vote: (pollId: string, option: number) => change(() => meetingsApi.vote(roomCode, pollId, participantId, option)),
    close: (pollId: string) => change(() => meetingsApi.closePoll(roomCode, pollId, hostKey)),
    isHost,
  };
}
export type PollsState = ReturnType<typeof usePolls>;
