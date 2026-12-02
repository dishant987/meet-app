import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareOnDevice, translateOnDevice } from "./onDeviceTranslate.ts";

test("on-device translation: null without the browser API, used when the model is there, downloads only after a click", async () => {
  assert.equal(await translateOnDevice("hello", "en", "hi"), null, "no Translator in this browser");

  let state = "downloadable";
  const created: string[] = [];
  (globalThis as Record<string, unknown>).Translator = {
    availability: async () => state,
    create: async (p: { sourceLanguage: string; targetLanguage: string }) => {
      created.push(`${p.sourceLanguage}>${p.targetLanguage}`);
      state = "available";
      return { translate: async (t: string) => `[${p.targetLanguage}] ${t}` };
    },
  };
  assert.equal(await translateOnDevice("hello", "en", "hi"), null, "model not downloaded: the server translates");
  assert.deepEqual(created, [], "no download without a click");

  prepareOnDevice(["en", "en", "hi"], "hi");
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(created, ["en>hi"], "one download per pair, none for the same language");
  assert.equal(await translateOnDevice("hello", "en", "hi"), "[hi] hello");
  assert.equal(await translateOnDevice("namaste", "hi", "hi"), "namaste");

  // an API that never answers must not hold the caption: null within ~1.5 s, then no new wait for a minute
  (globalThis as Record<string, unknown>).Translator = { availability: () => new Promise(() => {}), create: () => new Promise(() => {}) };
  let t0 = Date.now();
  assert.equal(await translateOnDevice("hello", "en", "fr"), null);
  assert.ok(Date.now() - t0 < 2500, "gave up quickly");
  await new Promise((r) => setTimeout(r, 0));
  t0 = Date.now();
  assert.equal(await translateOnDevice("again", "en", "fr"), null);
  assert.ok(Date.now() - t0 < 100, "remembered the miss");
  delete (globalThis as Record<string, unknown>).Translator;
});
