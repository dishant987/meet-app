import { useCallback, useRef } from "react";
import { useDataChannel } from "@livekit/components-react";
import { toast } from "sonner";
import { errorMessage, meetingsApi, type TodoSuggestion } from "@/lib/api";
import { soundsLikeTask } from "@/lib/todoHint";

export const TODOS_TOPIC = "todos"; // "the to-do list changed": AI tabs reload it

/**
 * Real-time to-dos: when *I* finish a sentence that sounds like a task, ask the AI and, if it is one,
 * show me (only me) "Add to-do?". Returns `onMyLine` for the captions and `add` for the AI tab.
 */
export function useTodoSuggestions(roomCode: string, participantId: string) {
  const { send } = useDataChannel(TODOS_TOPIC);
  const offered = useRef(new Set<string>()); // never offer the same task twice

  const add = useCallback(
    async (todo: TodoSuggestion) => {
      try {
        await meetingsApi.addTodo(roomCode, participantId, todo);
        send(new TextEncoder().encode("{}"), { reliable: true }).catch(() => {});
        window.dispatchEvent(new Event("meetapp:todos")); // my own AI tab (data messages don't come back to me)
        toast.success("Added to the meeting's to-dos", { id: "todo-added" });
      } catch (e) {
        toast.error(errorMessage(e));
      }
    },
    [roomCode, participantId, send],
  );

  const onMyLine = useCallback(
    (text: string) => {
      if (!soundsLikeTask(text)) return;
      meetingsApi
        .detectTodo(roomCode, participantId, text)
        .then((todo) => {
          if (!todo) return;
          const key = todo.task.toLowerCase();
          if (offered.current.has(key)) return;
          offered.current.add(key);
          toast(`Add to-do? ${todo.task}`, {
            id: `todo-${key}`,
            description: [todo.owner, todo.due].filter(Boolean).join(" · ") || undefined,
            duration: 12_000,
            action: { label: "Add", onClick: () => void add(todo) },
          });
        })
        .catch(() => {}); // no suggestion is fine
    },
    [roomCode, participantId, add],
  );

  return { onMyLine, add };
}
