// Search, Ask AI, teams (+ admin settings), calendar feed and plan limits.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";

// rooms listed here look full to LiveKit (10 people)
const fullRooms = new Set<string>();
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname === "localhost") return realFetch(input, init);
  const body = String(init?.body ?? "");
  if (url.pathname.includes("livekit") || url.pathname.includes("twirp")) {
    const room = [...fullRooms].find((r) => body.includes(r));
    return new Response(JSON.stringify({ participants: room ? Array.from({ length: 10 }, (_, i) => ({ identity: `p${i}` })) : [] }), { status: 200 });
  }
  // AI: answers questions; anything else (notes) gets an empty object
  // across meetings ([M1] extracts): answer from the first one; one meeting: the Ask AI answer
  const content = body.includes("[M1]")
    ? JSON.stringify({ answer: "In **Pricing review** you set Pro to 499 rupees.", sources: ["M1", "M9"] })
    : body.includes("Question:")
      ? JSON.stringify({ answer: "Ravi books the venue [10:00]." })
      : "{}";
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
}) as typeof fetch;

process.env.SMTP_HOST = ""; // emails stay in the dev outbox
const { app } = await import("./app.js");
const { prisma } = await import("./config/db.js");
const { devOutbox } = await import("./services/email.service.js");
const { toPrefixQuery } = await import("./services/search.service.js");
const server = app.listen(0);
const base = `http://localhost:${(server.address() as AddressInfo).port}/api`;
after(async () => {
  server.close();
  await prisma.$disconnect();
});

function browser() {
  let cookie = "";
  const ip = `10.9.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
  return async (method: string, path: string, body?: unknown) => {
    const res = await realFetch(base + path, {
      method,
      headers: { "content-type": "application/json", "x-forwarded-for": ip, ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!;
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, body: json };
  };
}
const unique = () => `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
/** A signed-in, confirmed account. */
async function person(name: string) {
  const b = browser();
  const email = `${name.toLowerCase()}${unique()}@example.com`;
  await b("POST", "/auth/register", { name, email, password: "password-1" });
  await prisma.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } });
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  return Object.assign(b, { email, id: user.id });
}
async function meetingWithTalk(host: Awaited<ReturnType<typeof person>>, title: string) {
  const { roomCode, hostKey } = (await host("POST", "/meetings", { title })).body.data;
  const me = (await host("POST", `/meetings/${roomCode}/token`, { name: "Host", hostKey })).body.data;
  return { roomCode, participantId: me.participantId as string };
}

test("search: prefix words, only my meetings, snippets from transcript, chat and notes", async () => {
  assert.equal(toPrefixQuery("Budg Q4! (venue)"), "budg:* & q4:* & venue:*");
  assert.equal(toPrefixQuery("&|!:*"), "");

  const host = await person("Sia");
  const word = `zebra${unique().slice(-5)}`; // a word nobody else has said
  const { roomCode, participantId } = await meetingWithTalk(host, "Planning");
  await host("POST", `/meetings/${roomCode}/transcript`, { participantId, lines: [{ text: `The ${word} budget is fine`, spokenAt: new Date().toISOString() }] });
  await host("POST", `/meetings/${roomCode}/chat`, { participantId, text: `${word} sheet link` });

  const r = await host("GET", `/meetings/search?q=${word.slice(0, 7)}`);
  assert.equal(r.status, 200);
  const hit = r.body.data.meetings.find((m: any) => m.roomCode === roomCode);
  assert.ok(hit, "finds my meeting");
  const kinds = hit.hits.map((h: any) => h.kind).sort();
  assert.deepEqual(kinds, ["chat", "transcript"]);
  assert.match(hit.hits.find((h: any) => h.kind === "transcript").snippet, new RegExp(`<<${word}>>`));

  const stranger = await person("Tom");
  assert.equal((await stranger("GET", `/meetings/search?q=${word}`)).body.data.meetings.length, 0);
  assert.equal((await host("GET", "/meetings/search?q=a")).status, 400);
  assert.equal((await browser()("GET", `/meetings/search?q=${word}`)).status, 401);
});

test("ask AI: members only, answers from the meeting, saved, daily limit", async () => {
  const host = await person("Ana");
  const { roomCode, participantId } = await meetingWithTalk(host, "Launch");
  const empty = await host("POST", `/meetings/${roomCode}/ask`, { question: "Who books the venue?" });
  assert.equal(empty.status, 409); // nothing said yet
  await host("POST", `/meetings/${roomCode}/transcript`, { participantId, lines: [{ text: "Ravi will book the venue", spokenAt: new Date().toISOString() }] });

  const a = await host("POST", `/meetings/${roomCode}/ask`, { question: "Who books the venue?" });
  assert.equal(a.status, 201);
  assert.match(a.body.data.answer, /Ravi/);
  assert.equal((await host("GET", `/meetings/${roomCode}/ask`)).body.data.length, 1);
  assert.equal((await (await person("Out"))("POST", `/meetings/${roomCode}/ask`, { question: "Who books the venue?" })).status, 403);

  // free plan: 20 questions a day
  const meeting = await prisma.meeting.findUniqueOrThrow({ where: { roomCode } });
  await prisma.aiQuestion.createMany({ data: Array.from({ length: 19 }, () => ({ meetingId: meeting.id, userId: host.id, question: "q", answer: "a", provider: "test" })) });
  const over = await host("POST", `/meetings/${roomCode}/ask`, { question: "One more?" });
  assert.equal(over.status, 403);
  assert.equal(over.body.error.code, "PLAN_LIMIT");
});

test("teams: invite, accept, shared meetings and notes, roles, admin settings, plan limits", async () => {
  const owner = await person("Olga");
  const mate = await person("Max");
  const t = await owner("POST", "/teams", { name: "Design" });
  assert.equal(t.status, 201);
  const teamId = t.body.data.id;
  assert.equal((await owner("POST", "/teams", { name: "Second" })).body.error.code, "PLAN_LIMIT"); // free: 1 team

  const before = devOutbox.length;
  assert.equal((await owner("POST", `/teams/${teamId}/invites`, { emails: [mate.email] })).body.data.invited, 1);
  assert.ok(devOutbox.slice(before).some((m) => m.to === mate.email && m.subject.includes("Design")));
  const invites = (await mate("GET", "/teams")).body.data.invites;
  assert.equal(invites.length, 1);
  assert.equal((await mate("GET", `/teams/${teamId}`)).status, 404); // not in it yet
  assert.equal((await mate("POST", `/teams/invites/${invites[0].id}`, { accept: true })).body.data.joined, true);
  const view = (await mate("GET", `/teams/${teamId}`)).body.data;
  assert.equal(view.myRole, "MEMBER");
  assert.equal(view.members.length, 2);
  assert.deepEqual(view.invites, []); // members don't see invites

  // a team meeting: the other member sees it and can read what was said without having joined
  const made = await owner("POST", "/meetings", { title: "Team sync", teamId });
  const code = made.body.data.roomCode;
  assert.ok((await mate("GET", "/meetings/mine?role=team")).body.data.items.some((m: any) => m.roomCode === code && m.team.name === "Design"));
  assert.equal((await mate("GET", `/meetings/${code}/transcript`)).status, 200);
  assert.equal((await (await person("Nope"))("POST", "/meetings", { title: "x", teamId })).status, 403);

  // roles: members can't change settings; owner makes admins
  assert.equal((await mate("PATCH", `/teams/${teamId}`, { askToJoin: true })).status, 403);
  assert.equal((await owner("PATCH", `/teams/${teamId}/members/${mate.id}`, { role: "ADMIN" })).body.data.role, "ADMIN");

  // admin settings
  const s = await mate("PATCH", `/teams/${teamId}`, { askToJoin: true, allowedDomains: ["@Example.com"], recording: "OFF" });
  assert.deepEqual(s.body.data, { name: "Design", askToJoin: true, allowedDomains: ["example.com"], recording: "OFF" });
  const asked = await owner("POST", "/meetings", { title: "Gated", teamId });
  assert.equal((await prisma.meeting.findUniqueOrThrow({ where: { roomCode: asked.body.data.roomCode } })).waitingRoom, true);
  const guestJoin = await browser()("POST", `/meetings/${asked.body.data.roomCode}/token`, { name: "Guest" });
  assert.equal(guestJoin.body.error.code, "DOMAIN_NOT_ALLOWED");
  const rec = await owner("POST", `/meetings/${asked.body.data.roomCode}/recordings`, { mimeType: "video/webm", durationSec: 5 });
  assert.equal(rec.body.error.code, "RECORDING_OFF");

  // team size on the free plan: 5 people (members + invites)
  const many = Array.from({ length: 4 }, (_, i) => `x${i}${unique()}@example.com`);
  assert.equal((await owner("POST", `/teams/${teamId}/invites`, { emails: many })).body.error.code, "PLAN_LIMIT");
  assert.equal((await owner("POST", `/teams/${teamId}/invites`, { emails: many.slice(0, 3) })).status, 201);

  // leave / remove / delete
  assert.equal((await owner("DELETE", `/teams/${teamId}/members/${owner.id}`)).status, 400); // owner can't leave
  assert.equal((await mate("DELETE", `/teams/${teamId}/members/${mate.id}`)).body.data.removed, true);
  assert.equal((await owner("DELETE", `/teams/${teamId}`)).body.data.deleted, true);
  assert.equal((await prisma.meeting.findUniqueOrThrow({ where: { roomCode: code } })).teamId, null); // meeting stays with its host
});

test("calendar feed: my scheduled meetings as a subscribable calendar; reset kills the old link", async () => {
  const me = await person("Cal");
  await me("POST", "/meetings", { title: "Feed check", scheduledFor: new Date(Date.now() + 86_400_000).toISOString() });
  const { url } = (await me("GET", "/me/calendar")).body.data;
  assert.match(url, /\/api\/calendar\/[\w-]+\.ics$/);
  const path = new URL(url).pathname.replace(/^\/api/, "");
  const feed = await browser()("GET", path);
  assert.equal(feed.status, 200);
  assert.match(feed.body, /BEGIN:VCALENDAR/);
  assert.match(feed.body, /SUMMARY:Feed check/);
  assert.equal((await me("GET", "/me/calendar")).body.data.url, url); // same link every time

  await me("POST", "/me/calendar/reset");
  assert.equal((await browser()("GET", path)).status, 404);
  assert.equal((await browser()("GET", "/calendar/short.ics")).status, 404);
});

test("plans: people per call and recordings per month follow the host's plan", async () => {
  const host = await person("Pia");
  const { roomCode } = (await host("POST", "/meetings", { title: "Big call" })).body.data;
  fullRooms.add(roomCode);
  const big = await prisma.meeting.findUniqueOrThrow({ where: { roomCode } });
  // LiveKit is only asked once 10 people have been let in (fewer can't fill a Free call)
  const ok = await browser()("POST", `/meetings/${roomCode}/token`, { name: "Early" });
  assert.equal(ok.status, 200, "1 person let in so far: not full, LiveKit not asked");
  await prisma.participant.createMany({ data: Array.from({ length: 9 }, (_, i) => ({ meetingId: big.id, name: `P${i}`, status: "ADMITTED" as const })) });
  const full = await browser()("POST", `/meetings/${roomCode}/token`, { name: "Late" });
  assert.equal(full.body.error.code, "MEETING_FULL");
  await prisma.user.update({ where: { id: host.id }, data: { plan: "PRO" } });
  assert.equal((await browser()("POST", `/meetings/${roomCode}/token`, { name: "Late" })).status, 200); // 50 on Pro
  fullRooms.delete(roomCode);

  await prisma.user.update({ where: { id: host.id }, data: { plan: "FREE" } });
  const m = await prisma.meeting.findUniqueOrThrow({ where: { roomCode } });
  await prisma.recording.createMany({ data: Array.from({ length: 5 }, (_, i) => ({ meetingId: m.id, storageKey: `k${i}${unique()}`, mimeType: "video/webm", durationSec: 1 })) });
  const rec = await host("POST", `/meetings/${roomCode}/recordings`, { mimeType: "video/webm", durationSec: 5 });
  assert.equal(rec.body.error.code, "PLAN_LIMIT");
  await prisma.user.update({ where: { id: host.id }, data: { plan: "PRO" } });
  assert.notEqual((await host("POST", `/meetings/${roomCode}/recordings`, { mimeType: "video/webm", durationSec: 5 })).body.error?.code, "PLAN_LIMIT");

  // public plans list (landing page): 3 plans, no prices without Stripe
  const plans = (await browser()("GET", "/billing/plans")).body.data;
  assert.deepEqual(plans.map((p: any) => [p.id, p.people, p.prices]), [["FREE", 10, null], ["PRO", 50, null], ["BUSINESS", 100, null]]);

  // billing page without Stripe set up: plan + usage, no billing block
  const b = (await host("GET", "/billing")).body.data;
  assert.equal(b.plan, "PRO");
  assert.equal(b.billing, null);
  assert.equal(b.used.recordingsThisMonth, 6); // 5 + the one Pro just allowed
  assert.equal((await host("POST", "/billing/checkout", { interval: "month" })).body.error.code, "BILLING_NOT_CONFIGURED");
  // portal steps and renew need a subscription; unknown steps are refused
  assert.equal((await host("POST", "/billing/portal", { action: "cancel" })).body.error.code, "NO_SUBSCRIPTION");
  assert.equal((await host("POST", "/billing/portal", { action: "delete-everything" })).status, 400);
  assert.equal((await host("POST", "/billing/renew")).body.error.code, "NO_SUBSCRIPTION");
  // in-app cancel / switch: free users have nothing to change, bad input is refused
  assert.equal((await host("POST", "/billing/cancel", { reason: "too_expensive" })).body.error.code, "NO_SUBSCRIPTION");
  assert.equal((await host("POST", "/billing/cancel", { reason: "i-hate-it" })).status, 400);
  assert.equal((await host("GET", "/billing/change-preview?plan=BUSINESS&interval=month")).body.error.code, "NO_SUBSCRIPTION");
  assert.equal((await host("GET", "/billing/change-preview?plan=FREE&interval=month")).status, 400);
  assert.equal((await host("POST", "/billing/change", { plan: "PRO", interval: "week" })).status, 400);
  assert.equal((await host("POST", "/billing/change", { plan: "PRO", interval: "year" })).body.error.code, "NO_SUBSCRIPTION");
});

test("calendar: my meetings in a date range, nobody else's, range checked", async () => {
  const me = await person("Kai");
  const base = Date.now() + 200 * 86_400_000; // ~7 months ahead: nothing else in the tests lands there
  const day = (d: number, h = 10) => new Date(base + (d - 1) * 86_400_000 + h * 3_600_000).toISOString();
  await me("POST", "/meetings", { title: "In range", scheduledFor: day(10), durationMin: 45 });
  await me("POST", "/meetings", { title: "Out of range", scheduledFor: day(25) });
  const other = await person("Lou");
  await other("POST", "/meetings", { title: "Not mine", scheduledFor: day(11) });

  const r = await me("GET", `/meetings/calendar?from=${encodeURIComponent(day(1, 0))}&to=${encodeURIComponent(day(20, 0))}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data.map((m: any) => [m.title, m.durationMin, m.isHost]), [["In range", 45, true]]);

  assert.equal((await me("GET", `/meetings/calendar?from=${encodeURIComponent(day(1))}&to=${encodeURIComponent(day(70))}`)).status, 400); // > 62 days
  assert.equal((await me("GET", `/meetings/calendar?from=${encodeURIComponent(day(5))}&to=${encodeURIComponent(day(1))}`)).status, 400);
  assert.equal((await browser()("GET", `/meetings/calendar?from=${encodeURIComponent(day(1))}&to=${encodeURIComponent(day(5))}`)).status, 401);
});

test("action items: list from my meetings' notes, tick done (members only), host edits keep it, stale index refused", async () => {
  const host = await person("Neha");
  const { roomCode } = await meetingWithTalk(host, "Launch sync");
  const meeting = await prisma.meeting.findUniqueOrThrow({ where: { roomCode } });
  await prisma.notes.create({
    data: {
      meetingId: meeting.id,
      status: "READY",
      title: "Launch sync",
      actionItems: [{ task: "Book the venue", owner: "Neha", dueDate: "Friday" }, { task: "Send the press release", owner: null, dueDate: null }],
    },
  });

  const list = await host("GET", "/meetings/actions");
  assert.equal(list.status, 200);
  const mine = list.body.data.filter((a: any) => a.roomCode === roomCode);
  assert.deepEqual(mine.map((a: any) => [a.index, a.task, a.done]), [[0, "Book the venue", false], [1, "Send the press release", false]]);
  assert.equal(mine[0].meetingTitle, "Launch sync");

  const tick = await host("PATCH", `/meetings/${roomCode}/actions/0`, { task: "Book the venue", done: true });
  assert.equal(tick.status, 200);
  const after = (await host("GET", "/meetings/actions")).body.data.find((a: any) => a.roomCode === roomCode && a.index === 0);
  assert.equal(after.done, true);

  // host edits the notes and keeps the item: the tick survives
  const notes = (await host("GET", `/meetings/${roomCode}/notes`)).body.data.notes;
  const edited = await host("PATCH", `/meetings/${roomCode}/notes`, { notes: { ...notes, actionItems: notes.actionItems.slice().reverse() } });
  assert.equal(edited.status, 200);
  assert.equal((await host("PATCH", `/meetings/${roomCode}/actions/0`, { task: "Book the venue", done: false })).status, 409, "index moved");
  const moved = (await host("GET", "/meetings/actions")).body.data.find((a: any) => a.roomCode === roomCode && a.task === "Book the venue");
  assert.deepEqual([moved.index, moved.done], [1, true]);

  const stranger = await person("Omar");
  assert.equal((await stranger("GET", "/meetings/actions")).body.data.some((a: any) => a.roomCode === roomCode), false);
  assert.equal((await stranger("PATCH", `/meetings/${roomCode}/actions/1`, { task: "Book the venue", done: false })).status, 403);
  assert.equal((await host("PATCH", `/meetings/${roomCode}/actions/99`, { task: "x", done: true })).status, 400);
  assert.equal((await browser()("GET", "/meetings/actions")).status, 401);
});

test("follow-up email: host gets a draft (template if the AI fails), sends only to people from the meeting", async () => {
  const host = await person("Mira");
  const { roomCode } = await meetingWithTalk(host, "Launch sync");
  const guest = await person("Kiran");
  await guest("POST", `/meetings/${roomCode}/token`, { name: "Kiran" });
  const meeting = await prisma.meeting.findUniqueOrThrow({ where: { roomCode } });
  const invited = `invited${unique()}@example.com`;
  await prisma.invite.create({ data: { meetingId: meeting.id, email: invited } });

  assert.equal((await host("POST", `/meetings/${roomCode}/follow-up/draft`, {})).status, 409, "notes not ready yet");
  await prisma.notes.create({
    data: {
      meetingId: meeting.id,
      status: "READY",
      title: "Launch sync",
      summary: "We set the launch date.",
      decisions: ["Launch on Thursday"],
      actionItems: [{ task: "Write the release notes", owner: "Kiran", dueDate: "Wednesday" }],
    },
  });

  assert.equal((await guest("POST", `/meetings/${roomCode}/follow-up/draft`, {})).status, 403, "host only");
  const draft = (await host("POST", `/meetings/${roomCode}/follow-up/draft`, {})).body.data;
  assert.equal(draft.ai, false, "the test AI returns nothing useful: template draft");
  assert.equal(draft.subject, "Follow-up: Launch sync");
  assert.match(draft.body, /Launch on Thursday/);
  assert.match(draft.body, /Kiran: Write the release notes \(Wednesday\)/);
  assert.deepEqual(draft.recipients.map((r: any) => [r.email, r.how]), [[guest.email, "joined"], [invited, "invited"]], "never the host");

  const outsider = await host("POST", `/meetings/${roomCode}/follow-up/send`, { subject: "Hi", body: "Thanks all for coming", to: ["stranger@example.com"] });
  assert.equal(outsider.status, 400);
  const before = devOutbox.length;
  const sent = await host("POST", `/meetings/${roomCode}/follow-up/send`, {
    subject: "Follow-up: Launch sync",
    body: "Hi all,\n\nThanks for joining. <script>alert(1)</script>\n\nMira",
    to: [guest.email, invited.toUpperCase()],
    includeNotes: true,
  });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.data.sent, 2);
  const mails = devOutbox.slice(before);
  assert.deepEqual(mails.map((m) => m.to).sort(), [guest.email, invited].sort());
  assert.equal(mails[0]!.replyTo, host.email, "replies go to the host");
  assert.match(mails[0]!.text, /Thanks for joining[\s\S]*Meeting notes[\s\S]*Write the release notes/);
  assert.doesNotMatch(mails[0]!.html, /<script>/, "the message is escaped");
  assert.ok((await prisma.notes.findUniqueOrThrow({ where: { meetingId: meeting.id } })).emailedAt);
});

test("ask all my meetings: finds the right meeting by topic words, answers with sources, counts as an AI question", async () => {
  const me = await person("Lina");
  const word = `zircon${unique().slice(-5)}`; // a topic nobody else has
  const { roomCode, participantId } = await meetingWithTalk(me, `Pricing review ${word}`);
  await me("POST", `/meetings/${roomCode}/transcript`, { participantId, lines: [{ text: `We set the ${word} pro price to 499 rupees`, spokenAt: new Date().toISOString() }] });
  await meetingWithTalk(me, "Team lunch");

  const before = await prisma.aiQuestion.count({ where: { userId: me.id } });
  const r = await me("POST", "/meetings/ask-all", { question: `What price did we set for ${word} pro?` });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.answer, "In Pricing review you set Pro to 499 rupees.", "markdown removed");
  assert.deepEqual(r.body.data.sources.map((s: any) => s.roomCode), [roomCode], "M9 doesn't exist: dropped");
  const after = await prisma.aiQuestion.findMany({ where: { userId: me.id }, orderBy: { createdAt: "desc" }, take: 1 });
  assert.equal((await prisma.aiQuestion.count({ where: { userId: me.id } })) - before, 1);
  assert.equal(after[0]!.meetingId, null);

  const stranger = await person("Noor");
  const none = await stranger("POST", "/meetings/ask-all", { question: `What price did we set for ${word} pro?` });
  assert.equal(none.body.data.ai, false, "not their meeting: nothing found, no AI call");
  assert.deepEqual(none.body.data.sources, []);
  assert.equal(await prisma.aiQuestion.count({ where: { userId: stranger.id } }), 0);

  assert.equal((await me("POST", "/meetings/ask-all", { question: "?" })).status, 400);
  assert.equal((await browser()("POST", "/meetings/ask-all", { question: "What did we decide?" })).status, 401);
});
