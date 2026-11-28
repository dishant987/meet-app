/**
 * Cheap first check before asking the AI: does this sentence sound like someone taking on (or handing out) a task?
 * English + common Hindi/Hinglish forms. False positives are fine (the AI says no); misses just mean no suggestion.
 */
const PATTERN =
  /\b(i'?ll|i will|i'?m going to|i can|let me|we'?ll|we will|will you|can you|could you|would you|please|make sure|take care of|assign|by (monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|today|eod|end of|next|the end)|karunga|karungi|kar dunga|kar dungi|kar dena|kar do|bhej dunga|bhej dungi|bhej do|dekh lunga|dekh lungi)\b/i;

// quick checks about the call itself are never tasks
const CALL_CHATTER = /\b(hear me|see me|see my screen|see the screen|hear us|you there|mute|unmute|camera on|share (my|your) screen|you'?re on mute|join(ed)? now)\b/i;

export function soundsLikeTask(text: string) {
  const t = text.trim();
  return t.length >= 12 && t.split(/\s+/).length >= 3 && PATTERN.test(t) && !CALL_CHATTER.test(t);
}
