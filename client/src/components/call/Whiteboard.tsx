// Shared whiteboard (Excalidraw). Loaded only when opened: the library is large.
// Live sync: changed elements go to everyone over a LiveKit text stream; Excalidraw's reconcileElements merges
// edits by version. Someone opening the board says "hello" and everyone with it open answers with the whole drawing.
// The server keeps the latest drawing for late joiners (nobody else has it open) and the notes page.
import { useCallback, useEffect, useRef } from "react";
import { useRoomContext } from "@livekit/components-react";
import { CaptureUpdateAction, Excalidraw, reconcileElements, restoreElements } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { RemoteExcalidrawElement } from "@excalidraw/excalidraw/data/reconcile";
import { X } from "lucide-react";
import { toast } from "sonner";
import { meetingsApi } from "@/lib/api";
import { WHITEBOARD_OPEN_TOPIC, WHITEBOARD_TOPIC } from "./whiteboardTopics";
const SEND_EVERY_MS = 80; // batch strokes so a drag isn't hundreds of messages
const SAVE_AFTER_MS = 3000; // save once drawing pauses

type Msg = { t: "up" | "full"; elements: unknown[] } | { t: "hello" };

export default function Whiteboard({ roomCode, participantId, onClose }: { roomCode: string; participantId: string; onClose: () => void }) {
  const room = useRoomContext();
  const api = useRef<ExcalidrawImperativeAPI | null>(null);
  const shared = useRef(new Map<string, number>()); // element id -> newest version everyone already has
  const sendTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ready = useRef(false); // until the saved drawing is loaded, don't save (would wipe it)
  // Last known drawing. Saving reads this, not Excalidraw: when the board closes, Excalidraw may already be
  // gone and report an empty scene, which would wipe the saved drawing.
  const latest = useRef<readonly unknown[]>([]);

  const send = useCallback(
    (msg: Msg, to?: string[]) => room.localParticipant.sendText(JSON.stringify(msg), { topic: WHITEBOARD_TOPIC, destinationIdentities: to }).catch(() => {}),
    [room],
  );

  /** Merge elements from someone else (or the server) into the board. */
  const apply = useCallback((incoming: unknown[]) => {
    const a = api.current;
    if (!a || !Array.isArray(incoming) || incoming.length === 0) return;
    const remote = restoreElements(incoming as never, null) as RemoteExcalidrawElement[]; // repairs / drops bad elements
    for (const e of remote) shared.current.set(e.id, Math.max(shared.current.get(e.id) ?? 0, e.version));
    const merged = reconcileElements(a.getSceneElementsIncludingDeleted(), remote, a.getAppState());
    a.updateScene({ elements: merged, captureUpdate: CaptureUpdateAction.NEVER });
    latest.current = merged;
  }, []);

  const save = useCallback(function save() {
    saveTimer.current = null;
    // never drawn on = nothing to save (a cleared board still has its elements, marked deleted)
    if (!ready.current || latest.current.length === 0) return;
    meetingsApi.saveWhiteboard(roomCode, participantId, latest.current).catch(() => {
      toast.error("Couldn't save the whiteboard. It's still shared live; trying again.", { id: "wb-save" });
      saveTimer.current ??= setTimeout(save, 10_000);
    });
  }, [roomCode, participantId]);

  /** Local change: send what's new (debounced) and save a bit later. */
  const onChange = useCallback(() => {
    const now = api.current?.getSceneElementsIncludingDeleted();
    if (now?.length) latest.current = now; // up to date even if the board closes before the send below runs
    if (sendTimer.current) return;
    sendTimer.current = setTimeout(() => {
      sendTimer.current = null;
      const a = api.current;
      if (!a) return;
      const all = a.getSceneElementsIncludingDeleted();
      const changed = all.filter((e) => e.version > (shared.current.get(e.id) ?? 0));
      if (changed.length === 0) return; // selection / scroll / our own merge: nothing to share
      latest.current = all;
      for (const e of changed) shared.current.set(e.id, e.version);
      void send({ t: "up", elements: changed as unknown[] });
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(save, SAVE_AFTER_MS);
    }, SEND_EVERY_MS);
  }, [send, save]);

  useEffect(() => {
    room.registerTextStreamHandler(WHITEBOARD_TOPIC, async (reader, from) => {
      try {
        const msg = JSON.parse(await reader.readAll()) as Msg;
        if (msg.t === "hello") {
          const all = api.current?.getSceneElementsIncludingDeleted() ?? [];
          if (all.length) void send({ t: "full", elements: all as unknown[] }, [from.identity]);
        } else apply(msg.elements);
      } catch {
        /* ignore malformed messages */
      }
    });
    // others: "X opened the whiteboard"
    room.localParticipant.publishData(new TextEncoder().encode("{}"), { reliable: true, topic: WHITEBOARD_OPEN_TOPIC }).catch(() => {});
    return () => {
      room.unregisterTextStreamHandler(WHITEBOARD_TOPIC);
      const unsent = !!sendTimer.current;
      if (sendTimer.current) clearTimeout(sendTimer.current);
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (unsent || saveTimer.current) save(); // closing the board with unsaved strokes (uses `latest`)
    };
  }, [room, send, apply, save]);

  const onApi = useCallback(
    (a: ExcalidrawImperativeAPI) => {
      api.current = a;
      meetingsApi
        .whiteboard(roomCode, { "x-participant-id": participantId })
        .then((wb) => apply(wb.elements))
        .catch(() => {})
        .finally(() => {
          ready.current = true;
          void send({ t: "hello" }); // anyone with the board open sends what they have
        });
    },
    [roomCode, participantId, apply, send],
  );

  return (
    <div className="relative h-full w-full overflow-hidden rounded-3xl border border-white/[0.08]">
      <Excalidraw
        excalidrawAPI={onApi}
        onChange={onChange}
        theme="dark"
        isCollaborating
        UIOptions={{ tools: { image: false }, canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: false } }}
      />
      <button
        type="button"
        onClick={onClose}
        aria-label="Close whiteboard"
        className="absolute top-3 right-3 z-10 flex size-9 items-center justify-center rounded-xl bg-ink-950/80 text-white hover:bg-ink-800 focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
      >
        <X className="size-5" />
      </button>
    </div>
  );
}
