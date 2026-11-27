import { test } from "node:test";
import assert from "node:assert/strict";
import { isMine } from "./owner.ts";

test("isMine: AI owner names match my first or full name, case-insensitive", () => {
  assert.equal(isMine("Asha", "Asha Rao"), true);
  assert.equal(isMine("asha rao", "Asha Rao"), true);
  assert.equal(isMine("Asha R.", "Asha Rao"), true);
  assert.equal(isMine("Ashaan", "Asha Rao"), false);
  assert.equal(isMine("Ravi", "Asha Rao"), false);
  assert.equal(isMine(null, "Asha"), false);
  assert.equal(isMine("Asha", "  "), false);
});
