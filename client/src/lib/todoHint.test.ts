import { test } from "node:test";
import assert from "node:assert/strict";
import { soundsLikeTask } from "./todoHint.ts";

test("soundsLikeTask: commitments and requests in English and Hinglish, not chit-chat", () => {
  for (const yes of ["I'll send the deck by Friday", "Aman, can you write the release notes?", "main kal report bhej dunga", "Please book the venue for Thursday", "We will ship it by end of month"])
    assert.equal(soundsLikeTask(yes), true, yes);
  for (const no of ["I think the design looks nice", "That was a good meeting", "ok", "Can you?", "The API was slow yesterday", "Can you see my screen now?", "Can you hear me clearly?", "Please unmute yourself Ravi"])
    assert.equal(soundsLikeTask(no), false, no);
});
