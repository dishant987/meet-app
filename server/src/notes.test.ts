// Notes flow with a pretend AI and pretend LiveKit (no real network). Needs the local database. Run: npm test
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";

// --- intercept outgoing calls to AI providers and LiveKit; let localhost through ---
const realFetch = globalThis.fetch;
const aiCalls: string[] = [];
const aiBodies: string[] = [];
let aiReply: (host: string) => Response = () => new Response("{}", { status: 500 });
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname === "localhost") return realFetch(input, init);
  if (url.hostname.endsWith("livekit.cloud")) return new Response(JSON.stringify({ participants: [] }), { status: 200 });
  aiCalls.push(url.hostname);
  aiBodies.push(String(init?.body ?? ""));
  return aiReply(url.hostname);
}) as typeof fetch;

const { app } = await import("./app.js");
const { prisma } = await import("./config/db.js");

const server = app.listen(0);
const base = `http://localhost:${(server.address() as AddressInfo).port}/api`;
after(async () => {
  server.close();
  await prisma.$disconnect();
});

const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  realFetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const json = async (r: Response) => (await r.json()) as any;

const NOTES = {
  title: "Launch planning",
  summary: "The team agreed on the launch date.",
  keyPoints: ["Launch date"],
  decisions: ["Launch on 15 Nov"],
  actionItems: [{ task: "Send the press release", owner: "Asha", dueDate: "Friday" }, { task: "Book the venue" }],
  openQuestions: [],
};
const chatAnswer = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { "content-type": "application/json" } });

async function meetingWithSpeech(lines: string[]) {
  const created = await json(await call("POST", "/meetings", {}));
  const { roomCode, hostKey } = created.data;
  const joined = await json(await call("POST", `/meetings/${roomCode}/token`, { name: "Asha" }));
  const participantId = joined.data.participantId;
  if (lines.length)
    await call("POST", `/meetings/${roomCode}/transcript`, {
      participantId,
      lines: lines.map((text) => ({ text, spokenAt: new Date().toISOString() })),
    });
  return { roomCode, hostKey, participantId, created };
}

async function waitForNotes(roomCode: string, headers: Record<string, string>) {
  for (let i = 0; i < 40; i++) {
    const { data } = await json(await call("GET", `/meetings/${roomCode}/notes`, undefined, headers));
    if (data.notes && data.notes.status !== "PENDING") return data;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("notes never finished");
}

test("host key: only returned on create, never on GET", async () => {
  const { roomCode, created } = await meetingWithSpeech([]);
  assert.ok(created.data.hostKey.length >= 30);
  const got = await json(await call("GET", `/meetings/${roomCode}`));
  assert.equal(got.data.hostKey, undefined);
});

test("end meeting → AI notes ready; only members can read; meeting closed to new joins", async () => {
  aiReply = (host) => (host === "api.mistral.ai" ? chatAnswer("```json\n" + JSON.stringify(NOTES) + "\n```") : new Response("", { status: 500 }));
  const { roomCode, hostKey, participantId } = await meetingWithSpeech(["We launch on 15 Nov", "Asha sends the press release by Friday"]);

  assert.equal((await json(await call("POST", `/meetings/${roomCode}/end`, { hostKey: "wrong" }))).error.code, "HOST_ONLY");
  assert.equal((await call("POST", `/meetings/${roomCode}/end`, { hostKey })).status, 200);

  const stranger = await call("GET", `/meetings/${roomCode}/notes`);
  assert.equal(stranger.status, 403);

  const data = await waitForNotes(roomCode, { "x-participant-id": participantId });
  assert.equal(data.notes.status, "READY");
  assert.equal(data.notes.provider, "mistral");
  assert.equal(data.notes.title, "Launch planning");
  assert.deepEqual(data.notes.actionItems[1], { task: "Book the venue", owner: null, dueDate: null });
  assert.deepEqual(data.attendees, ["Asha"]);
  assert.equal(data.isHost, false);
  assert.equal(data.meeting.hostKey, undefined);

  const late = await call("POST", `/meetings/${roomCode}/token`, { name: "Late" });
  assert.equal(late.status, 410);

  const transcript = await json(await call("GET", `/meetings/${roomCode}/transcript`, undefined, { "x-host-key": hostKey }));
  assert.equal(transcript.data.length, 2);
});

test("falls back to the next AI when one fails (Mistral 400 → Gemini)", async () => {
  aiCalls.length = 0;
  aiReply = (host) =>
    host === "api.mistral.ai" ? new Response("bad request", { status: 400 }) : chatAnswer(JSON.stringify({ ...NOTES, title: "From Gemini" }));
  const { roomCode, hostKey } = await meetingWithSpeech(["Some talk"]);
  await call("POST", `/meetings/${roomCode}/end`, { hostKey });
  const data = await waitForNotes(roomCode, { "x-host-key": hostKey });
  assert.equal(data.notes.provider, "gemini");
  assert.equal(data.notes.title, "From Gemini");
  assert.equal(data.isHost, true);
  assert.deepEqual(aiCalls.slice(0, 2), ["api.mistral.ai", "generativelanguage.googleapis.com"]);
});

test("all AIs fail → FAILED with a reason; transcript kept; host can retry", async () => {
  aiReply = () => new Response("nope", { status: 401 });
  const { roomCode, hostKey } = await meetingWithSpeech(["Hello"]);
  await call("POST", `/meetings/${roomCode}/end`, { hostKey });
  const failed = await waitForNotes(roomCode, { "x-host-key": hostKey });
  assert.equal(failed.notes.status, "FAILED");
  assert.match(failed.notes.error, /mistral/);
  assert.equal(failed.lineCount, 1);

  aiReply = () => chatAnswer(JSON.stringify(NOTES));
  assert.equal((await call("POST", `/meetings/${roomCode}/notes/regenerate`, { hostKey })).status, 202);
  assert.equal((await waitForNotes(roomCode, { "x-host-key": hostKey })).notes.status, "READY");
});

test("nothing was said → EMPTY, no AI call", async () => {
  aiCalls.length = 0;
  const { roomCode, hostKey } = await meetingWithSpeech([]);
  await call("POST", `/meetings/${roomCode}/end`, { hostKey });
  assert.equal((await waitForNotes(roomCode, { "x-host-key": hostKey })).notes.status, "EMPTY");
  assert.equal(aiCalls.length, 0);
});

test("everyone left without pressing End → opening notes ends the meeting and writes them", async () => {
  aiReply = () => chatAnswer(JSON.stringify(NOTES));
  const { roomCode, participantId } = await meetingWithSpeech(["Bye all"]);
  const data = await waitForNotes(roomCode, { "x-participant-id": participantId }); // pretend LiveKit says the room is empty
  assert.equal(data.notes.status, "READY");
  assert.equal(data.meeting.status, "ENDED");
});

test("host edits notes; others can't", async () => {
  aiReply = () => chatAnswer(JSON.stringify(NOTES));
  const { roomCode, hostKey, participantId } = await meetingWithSpeech(["Hi"]);
  await call("POST", `/meetings/${roomCode}/end`, { hostKey });
  await waitForNotes(roomCode, { "x-host-key": hostKey });

  const edited = { ...NOTES, summary: "Edited by host" };
  const ok = await json(await call("PATCH", `/meetings/${roomCode}/notes`, { hostKey, notes: edited }));
  assert.equal(ok.data.summary, "Edited by host");
  assert.equal(ok.data.edited, true);

  const notHost = await call("PATCH", `/meetings/${roomCode}/notes`, { hostKey: participantId, notes: edited });
  assert.equal(notHost.status, 403);
  const bad = await call("PATCH", `/meetings/${roomCode}/notes`, { hostKey, notes: { actionItems: "oops" } });
  assert.equal(bad.status, 400);
});

test("AI answers are cleaned: code fences and **bold** markdown removed, missing lists default to []", async () => {
  const { parseNotes } = await import("./services/notes.service.js");
  const n = parseNotes('Here you go:\n```json\n{"title":"T","summary":"Launch on **15 Nov** with __2 lakh__","keyPoints":["**Venue** booked"]}\n```');
  assert.equal(n.summary, "Launch on 15 Nov with 2 lakh");
  assert.deepEqual(n.keyPoints, ["Venue booked"]);
  assert.deepEqual(n.decisions, []);
});

test("translated captions: only people in the call, known languages, one AI call per line and language", async () => {
  aiReply = () => chatAnswer(JSON.stringify({ text: "हम 15 नवंबर को लॉन्च करेंगे" }));
  const { roomCode, participantId } = await meetingWithSpeech([]);
  const line = `We launch on 15 Nov ${Date.now()}`; // unique, so the cache from other runs can't answer

  const before = aiCalls.length;
  const first = await json(await call("POST", `/meetings/${roomCode}/translate`, { participantId, text: line, to: "hi" }));
  assert.equal(first.data.text, "हम 15 नवंबर को लॉन्च करेंगे");
  const again = await json(await call("POST", `/meetings/${roomCode}/translate`, { participantId, text: line, to: "hi" }));
  assert.equal(again.data.text, first.data.text);
  assert.equal(aiCalls.length - before, 1, "second viewer is served from the cache");

  assert.equal((await call("POST", `/meetings/${roomCode}/translate`, { participantId: "nobody", text: line, to: "hi" })).status, 403);
  assert.equal((await call("POST", `/meetings/${roomCode}/translate`, { participantId, text: line, to: "xx" })).status, 400);

  aiReply = () => new Response("", { status: 400 }); // every provider refuses
  const failed = await call("POST", `/meetings/${roomCode}/translate`, { participantId, text: line + " again", to: "hi" });
  assert.equal(failed.status, 503);
});

test("polls: host asks, members vote once (can change), host closes, results reach the AI notes", async () => {
  const { roomCode, hostKey, participantId } = await meetingWithSpeech(["Let's pick a day"]);
  const other = (await json(await call("POST", `/meetings/${roomCode}/token`, { name: "Ravi" }))).data.participantId;
  const asMember = (id: string) => ({ "x-participant-id": id });

  const notHost = await call("POST", `/meetings/${roomCode}/polls`, { hostKey: "wrong", question: "Day?", options: ["Mon", "Tue"] });
  assert.equal(notHost.status, 403);
  assert.equal((await call("POST", `/meetings/${roomCode}/polls`, { hostKey, question: "Day?", options: ["Mon"] })).status, 400);
  assert.equal((await call("POST", `/meetings/${roomCode}/polls`, { hostKey, question: "Day?", options: ["Mon", "mon"] })).status, 400);
  const created = await json(await call("POST", `/meetings/${roomCode}/polls`, { hostKey, question: "Which day?", options: ["Monday", "Tuesday"] }));
  const pollId = created.data.id;

  const vote = (id: string, option: number) => call("POST", `/meetings/${roomCode}/polls/${pollId}/vote`, { participantId: id, option });
  assert.equal((await vote(participantId, 0)).status, 200);
  assert.equal((await vote(other, 0)).status, 200);
  assert.equal((await vote(other, 1)).status, 200, "changing a vote");
  assert.equal((await vote(other, 2)).status, 400, "no such option");
  assert.equal((await vote("stranger", 0)).status, 403);

  const list = await json(await call("GET", `/meetings/${roomCode}/polls`, undefined, asMember(other)));
  assert.deepEqual(list.data.map((p: any) => [p.question, p.counts, p.total, p.myVote, p.closedAt]), [["Which day?", [1, 1], 2, 1, null]]);
  assert.equal((await call("GET", `/meetings/${roomCode}/polls`)).status, 403, "outsiders can't read polls");

  assert.equal((await call("POST", `/meetings/${roomCode}/polls/${pollId}/close`, { hostKey: participantId })).status, 403);
  assert.equal((await call("POST", `/meetings/${roomCode}/polls/${pollId}/close`, { hostKey })).status, 200);
  assert.equal((await vote(participantId, 1)).status, 409, "closed");

  aiReply = () => chatAnswer(JSON.stringify(NOTES));
  aiBodies.length = 0;
  await call("POST", `/meetings/${roomCode}/end`, { hostKey });
  await waitForNotes(roomCode, { "x-host-key": hostKey });
  assert.ok(aiBodies.some((b) => b.includes("Poll: Which day? -> Monday 1, Tuesday 1 (2 votes)")), "poll results in the AI prompt");
  assert.equal((await call("POST", `/meetings/${roomCode}/polls`, { hostKey, question: "Late?", options: ["a", "b"] })).status, 409, "meeting ended");
});

test("whiteboard: participants save (bigger bodies allowed), members load, outsiders and junk refused", async () => {
  const { roomCode, participantId } = await meetingWithSpeech([]);
  const empty = await json(await call("GET", `/meetings/${roomCode}/whiteboard`, undefined, { "x-participant-id": participantId }));
  assert.deepEqual(empty.data, { elements: [], updatedAt: null });

  // ~300 KB: over the normal 100 KB limit, under the whiteboard's 1 MB
  const points = Array.from({ length: 6000 }, (_, i) => [i, i * 2]);
  const elements = [{ id: "a1", type: "freedraw", version: 3, points }, { id: "b2", type: "rectangle", version: 1, isDeleted: true }];
  const saved = await call("PUT", `/meetings/${roomCode}/whiteboard`, { participantId, elements });
  assert.equal(saved.status, 200);
  const loaded = await json(await call("GET", `/meetings/${roomCode}/whiteboard`, undefined, { "x-participant-id": participantId }));
  assert.deepEqual(loaded.data.elements.map((e: any) => [e.id, e.version, e.points?.length ?? 0]), [["a1", 3, 6000], ["b2", 1, 0]]);

  assert.equal((await call("GET", `/meetings/${roomCode}/whiteboard`)).status, 403);
  assert.equal((await call("PUT", `/meetings/${roomCode}/whiteboard`, { participantId: "nobody", elements })).status, 403);
  assert.equal((await call("PUT", `/meetings/${roomCode}/whiteboard`, { participantId, elements: [{ type: "x" }] })).status, 400, "no id");
  const huge = Array.from({ length: 100_000 }, (_, i) => [i, i]); // ~1.4 MB
  assert.equal((await call("PUT", `/meetings/${roomCode}/whiteboard`, { participantId, elements: [{ id: "h", type: "freedraw", points: huge }] })).status, 413);
  assert.equal((await call("POST", `/meetings/${roomCode}/chat`, { participantId, text: "x".repeat(200_000) })).status, 413, "other routes keep 100 KB");
});

test("AI recap: live summary shared per meeting, catch-up covers only before you joined, guarded", async () => {
  const LIVE = { summary: ["Planning the launch."], decisions: ["Launch on Thursday"], openQuestions: ["Who books the venue?"], todos: [{ task: "Send the press release", owner: "Asha" }] };
  aiReply = (host) => chatAnswer(JSON.stringify(aiBodies.at(-1)?.includes("joined a meeting late") ? { points: ["They agreed to launch on Thursday."] } : LIVE));
  const { roomCode: emptyRoom, participantId: emptyP } = await meetingWithSpeech([]);
  assert.equal((await json(await call("POST", `/meetings/${emptyRoom}/recap`, { participantId: emptyP, mode: "live" }))).data.status, "EMPTY");

  const { roomCode, hostKey, participantId } = await meetingWithSpeech(["We launch on Thursday", "Asha sends the press release"]);
  const late = (await json(await call("POST", `/meetings/${roomCode}/token`, { name: "Ravi" }))).data.participantId;

  const before = aiCalls.length;
  const live = await json(await call("POST", `/meetings/${roomCode}/recap`, { participantId, mode: "live", timeZone: "Asia/Kolkata" }));
  assert.equal(live.data.status, "READY");
  assert.deepEqual(live.data.decisions, ["Launch on Thursday"]);
  assert.deepEqual(live.data.todos, [{ task: "Send the press release", owner: "Asha" }]);
  assert.match(aiBodies.at(-1)!, /\] Asha: We launch on Thursday/);
  const again = await json(await call("POST", `/meetings/${roomCode}/recap`, { participantId: late, mode: "live", timeZone: "Asia/Kolkata" }));
  assert.equal(again.data.updatedAt, live.data.updatedAt, "second person gets the shared summary");
  assert.equal(aiCalls.length - before, 1);

  const caught = await json(await call("POST", `/meetings/${roomCode}/recap`, { participantId: late, mode: "catchup" }));
  assert.deepEqual(caught.data, { status: "READY", points: ["They agreed to launch on Thursday."] });
  assert.match(aiBodies.at(-1)!, /We launch on Thursday/);
  const fresh = await json(await call("POST", `/meetings/${roomCode}/recap`, { participantId, mode: "catchup" }));
  assert.equal(fresh.data.status, "EMPTY", "nothing was said before the first person joined");

  assert.equal((await call("POST", `/meetings/${roomCode}/recap`, { participantId: "nobody", mode: "live" })).status, 403);
  assert.equal((await call("POST", `/meetings/${roomCode}/recap`, { participantId, mode: "other" })).status, 400);

  aiReply = () => new Response("", { status: 400 });
  const { roomCode: r2, participantId: p2 } = await meetingWithSpeech(["Hello there"]);
  assert.equal((await call("POST", `/meetings/${r2}/recap`, { participantId: p2, mode: "live" })).status, 503);

  aiReply = () => chatAnswer(JSON.stringify(NOTES));
  await call("POST", `/meetings/${roomCode}/end`, { hostKey });
  await waitForNotes(roomCode, { "x-host-key": hostKey });
  assert.equal((await call("POST", `/meetings/${roomCode}/recap`, { participantId, mode: "live" })).status, 409);
});

test("to-dos in calls: detect a commitment, add once, only adder or host removes, always reach the notes", async () => {
  const { roomCode, hostKey, participantId } = await meetingWithSpeech(["Aman, can you write the release notes by Wednesday?"]);
  const aman = (await json(await call("POST", `/meetings/${roomCode}/token`, { name: "Aman" }))).data.participantId;

  aiReply = () => chatAnswer(JSON.stringify({ todo: { task: "Write the release notes", owner: "Aman", due: "Wednesday" } }));
  const found = await json(await call("POST", `/meetings/${roomCode}/todos/detect`, { participantId, text: "Aman, can you write the release notes by Wednesday?" }));
  assert.deepEqual(found.data.todo, { task: "Write the release notes", owner: "Aman", due: "Wednesday" });
  aiReply = () => chatAnswer(JSON.stringify({ todo: null }));
  assert.equal((await json(await call("POST", `/meetings/${roomCode}/todos/detect`, { participantId, text: "I think the design looks nice" }))).data.todo, null);
  aiReply = () => new Response("", { status: 500 });
  assert.equal((await json(await call("POST", `/meetings/${roomCode}/todos/detect`, { participantId, text: "I'll book the venue tomorrow" }))).data.todo, null, "AI down: no suggestion, no error");

  const added = await json(await call("POST", `/meetings/${roomCode}/todos`, { participantId, task: "Write the release notes", owner: "Aman", due: "Wednesday" }));
  const twice = await json(await call("POST", `/meetings/${roomCode}/todos`, { participantId: aman, task: "write the release notes" }));
  assert.equal(twice.data.id, added.data.id, "same task stays one");
  const other = await json(await call("POST", `/meetings/${roomCode}/todos`, { participantId: aman, task: "Book the venue" }));

  const list = await json(await call("GET", `/meetings/${roomCode}/todos`, undefined, { "x-participant-id": aman }));
  assert.deepEqual(list.data.map((t: any) => [t.task, t.owner, t.due, t.addedBy]), [["Write the release notes", "Aman", "Wednesday", "Asha"], ["Book the venue", null, null, "Aman"]]);
  assert.equal((await call("GET", `/meetings/${roomCode}/todos`)).status, 403);
  assert.equal((await call("POST", `/meetings/${roomCode}/todos`, { participantId: "nobody", task: "Sneak in" })).status, 403);

  assert.equal((await call("DELETE", `/meetings/${roomCode}/todos/${added.data.id}`, undefined, { "x-participant-id": aman })).status, 403, "not the adder");
  assert.equal((await call("DELETE", `/meetings/${roomCode}/todos/${other.data.id}`, undefined, { "x-participant-id": aman })).status, 200, "adder removes");
  assert.equal((await call("POST", `/meetings/${roomCode}/todos`, { participantId: aman, task: "Book the venue" })).status, 201);

  // the AI's notes leave out "Book the venue": it is added anyway; the release notes item isn't doubled
  assert.equal((await call("POST", `/meetings/${roomCode}/todos`, { participantId, task: "Write release notes by Wednesday" })).status, 201);
  aiReply = () => chatAnswer(JSON.stringify({ ...NOTES, actionItems: [{ task: "Write the release notes.", owner: "Aman", dueDate: null }] }));
  aiBodies.length = 0;
  await call("POST", `/meetings/${roomCode}/end`, { hostKey });
  const notes = await waitForNotes(roomCode, { "x-host-key": hostKey });
  // "Write release notes by Wednesday" is the same task: not doubled, and it fills in the missing due date
  assert.deepEqual(notes.notes.actionItems.map((a: any) => [a.task, a.dueDate]), [["Write the release notes.", "Wednesday"], ["Book the venue", null]]);
  const { sameTask } = await import("./services/todo.service.js");
  assert.equal(sameTask("Finish invite API by Wednesday evening", "Finish the invite API"), true);
  assert.equal(sameTask("Book the venue", "Book the flights"), false);
  assert.ok(aiBodies.some((b) => b.includes("To-dos people confirmed during the meeting")));
  assert.equal((await call("POST", `/meetings/${roomCode}/todos`, { participantId, task: "Too late" })).status, 409);
});

test("notes in another language: members only, same item count as the original, shared per language", async () => {
  aiReply = () => chatAnswer(JSON.stringify(NOTES));
  const { roomCode, hostKey, participantId } = await meetingWithSpeech(["We launch on 15 Nov"]);
  await call("POST", `/meetings/${roomCode}/end`, { hostKey });
  await waitForNotes(roomCode, { "x-host-key": hostKey });
  const member = { "x-participant-id": participantId };

  const HI = {
    title: "लॉन्च योजना",
    summary: "टीम लॉन्च की तारीख पर सहमत हुई।",
    keyPoints: ["लॉन्च की तारीख"],
    decisions: ["15 नवंबर को लॉन्च"],
    openQuestions: [],
    tasks: ["प्रेस रिलीज़ भेजें", "वेन्यू बुक करें"],
    dues: ["शुक्रवार", null],
  };
  aiReply = () => chatAnswer(JSON.stringify(HI));
  const before = aiCalls.length;
  const t = await json(await call("POST", `/meetings/${roomCode}/notes/translate`, { to: "hi" }, member));
  assert.deepEqual(t.data, HI);
  const again = await json(await call("POST", `/meetings/${roomCode}/notes/translate`, { to: "hi" }, { "x-host-key": hostKey }));
  assert.deepEqual(again.data, HI);
  assert.equal(aiCalls.length - before, 1, "shared");

  aiReply = () => chatAnswer(JSON.stringify({ ...HI, tasks: ["सिर्फ़ एक"] }));
  assert.equal((await call("POST", `/meetings/${roomCode}/notes/translate`, { to: "gu" }, member)).status, 503, "items must line up");
  assert.equal((await call("POST", `/meetings/${roomCode}/notes/translate`, { to: "hi" })).status, 403);
  assert.equal((await call("POST", `/meetings/${roomCode}/notes/translate`, { to: "xx" }, member)).status, 400);
});

test("improve with the recording: Whisper transcript with speakers from captions, used by the notes, host only", async () => {
  const { nameSpeakers } = await import("./services/transcribe.service.js");
  const t0 = Date.parse("2026-12-02T10:00:00Z");
  const named = nameSpeakers(
    [{ start: 10, end: 14, text: " We ship Thursday " }, { start: 100, end: 104, text: "Nobody captioned this" }, { start: 200, end: 201, text: "  " }],
    t0,
    [{ speakerName: "Asha", spokenAt: new Date(t0 + 13_000) }, { speakerName: "Ravi", spokenAt: new Date(t0 + 40_000) }],
  );
  assert.deepEqual(named, [
    { start: 10, end: 14, text: "We ship Thursday", speaker: "Asha" },
    { start: 100, end: 104, text: "Nobody captioned this", speaker: null },
  ]);

  aiReply = () => chatAnswer(JSON.stringify(NOTES));
  const { roomCode, hostKey, participantId } = await meetingWithSpeech(["we launch on thirsday"]);
  // said 10 minutes before the recording started: must stay in the notes
  await call("POST", `/meetings/${roomCode}/transcript`, { participantId, lines: [{ text: "first we review the agenda", spokenAt: new Date(Date.now() - 600_000).toISOString() }] });
  const meeting = await prisma.meeting.findUniqueOrThrow({ where: { roomCode } });
  assert.equal((await call("POST", `/meetings/${roomCode}/transcript/improve`, { hostKey })).status, 409, "no recording yet");
  await prisma.recording.create({
    data: { meetingId: meeting.id, storageKey: `test/${roomCode}.webm`, audioKey: `test/${roomCode}-audio.webm`, mimeType: "video/webm", durationSec: 60, status: "READY" },
  });
  const before = await json(await call("GET", `/meetings/${roomCode}/transcript/improved`, undefined, { "x-participant-id": participantId }));
  assert.deepEqual([before.data.canImprove, before.data.status, before.data.lines], [true, null, []]);

  // storage returns the audio, Whisper the sentences (the last seconds of a 60 s recording = when "Asha" spoke)
  aiReply = (host) =>
    host.includes("backblaze")
      ? new Response(new Uint8Array([1, 2, 3]), { status: 200 })
      : new Response(JSON.stringify({ segments: [{ start: 55, end: 58, text: " We launch on Thursday." }] }), { status: 200, headers: { "content-type": "application/json" } });
  assert.equal((await call("POST", `/meetings/${roomCode}/transcript/improve`, { hostKey: participantId })).status, 403, "host only");
  const started = await call("POST", `/meetings/${roomCode}/transcript/improve`, { hostKey });
  assert.equal(started.status, 202);
  let improved: any;
  for (let i = 0; i < 40; i++) {
    improved = (await json(await call("GET", `/meetings/${roomCode}/transcript/improved`, undefined, { "x-host-key": hostKey }))).data;
    if (improved.status !== "PENDING") break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(improved.status, "READY", improved.error ?? "");
  assert.deepEqual(improved.lines.map((l: any) => [l.speakerName, l.text]), [["Asha", "We launch on Thursday."]]);
  assert.equal((await call("GET", `/meetings/${roomCode}/transcript/improved`)).status, 403, "members only");

  // the notes are written from the improved transcript, not the caption with the typo
  aiReply = () => chatAnswer(JSON.stringify(NOTES));
  aiBodies.length = 0;
  await call("POST", `/meetings/${roomCode}/end`, { hostKey });
  await waitForNotes(roomCode, { "x-host-key": hostKey });
  const prompt = aiBodies.find((b) => b.includes("Transcript (UTC times)")) ?? "";
  assert.match(prompt, /Asha: We launch on Thursday\./);
  assert.doesNotMatch(prompt, /thirsday/);
  assert.match(prompt, /Asha: first we review the agenda/, "captions outside the recording are kept");

  // already improved: asking again doesn't spend the quota on a second run
  aiReply = () => {
    throw new Error("Whisper must not be called again");
  };
  assert.equal((await json(await call("POST", `/meetings/${roomCode}/transcript/improve`, { hostKey }))).data.status, "READY");

  // Whisper failing: FAILED with a reason, captions untouched
  const { roomCode: r2, hostKey: k2 } = await meetingWithSpeech(["hello"]);
  const m2 = await prisma.meeting.findUniqueOrThrow({ where: { roomCode: r2 } });
  await prisma.recording.create({ data: { meetingId: m2.id, storageKey: `test/${r2}.webm`, audioKey: `test/${r2}-audio.webm`, mimeType: "video/webm", durationSec: 5, status: "READY" } });
  aiReply = (host) => (host.includes("backblaze") ? new Response(new Uint8Array([1]), { status: 200 }) : new Response("busy", { status: 503 }));
  await call("POST", `/meetings/${r2}/transcript/improve`, { hostKey: k2 });
  let failed: any;
  for (let i = 0; i < 40; i++) {
    failed = (await json(await call("GET", `/meetings/${r2}/transcript/improved`, undefined, { "x-host-key": k2 }))).data;
    if (failed.status !== "PENDING") break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(failed.status, "FAILED");
  assert.equal(failed.error, "Something went wrong. Try again in a minute.", "provider replies stay in the logs");
  assert.equal(await prisma.transcript.count({ where: { meetingId: m2.id } }), 1, "captions kept");

  // no live captions at all: the notes come from the recording, even though nobody can be named
  aiReply = () => chatAnswer(JSON.stringify(NOTES));
  aiBodies.length = 0;
  const { roomCode: r3, hostKey: k3 } = await meetingWithSpeech([]);
  const m3 = await prisma.meeting.findUniqueOrThrow({ where: { roomCode: r3 } });
  await prisma.recording.create({
    data: { meetingId: m3.id, storageKey: `test/${r3}.webm`, audioKey: `test/${r3}-audio.webm`, mimeType: "video/webm", durationSec: 30, status: "READY", transcriptStatus: "READY", transcript: [{ start: 1, end: 3, text: "Budget is approved.", speaker: null }] },
  });
  await call("POST", `/meetings/${r3}/end`, { hostKey: k3 });
  await waitForNotes(r3, { "x-host-key": k3 });
  assert.match(aiBodies.find((b) => b.includes("Transcript (UTC times)")) ?? "", /Someone: Budget is approved./);

  // a job whose function died stays PENDING: after a few minutes it counts as failed and can be started again
  await prisma.recording.updateMany({ where: { meetingId: m2.id }, data: { transcriptStatus: "PENDING", transcriptAt: new Date(Date.now() - 10 * 60_000) } });
  const stuck = (await json(await call("GET", `/meetings/${r2}/transcript/improved`, undefined, { "x-host-key": k2 }))).data;
  assert.deepEqual([stuck.status, stuck.error], ["FAILED", "It took too long. Try again."]);
  assert.equal((await json(await call("POST", `/meetings/${r2}/transcript/improve`, { hostKey: k2 }))).data.status, "PENDING");
});
