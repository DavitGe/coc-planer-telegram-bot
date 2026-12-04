import { createHash, createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import telegram from "../api/telegram.ts";
import reminders from "../api/reminders.ts";
import planner from "../api/planner.ts";
import { describePlan, parseVillage, plan } from "../src/planner.ts";
import { describeLoot, dueLootDay } from "../src/loot.ts";
import { emptySchedule, queueUpgrade, reflowBoost, timeline } from "../src/timeline.ts";

function exportAt(timestamp: number) {
  return JSON.stringify({
    tag: "#TEST",
    timestamp,
    buildings: [
      { data: 1000001, lvl: 18 },
      { data: 1000015, lvl: 6, cnt: 5 },
      { data: 1000064, lvl: 1 },
      { data: 1000071, lvl: 11 },
      { data: 1000011, lvl: 16, timer: 120 },
      { data: 1000000, lvl: 12, cnt: 4 },
      { data: 1000097, types: [{ data: 103000011, modules: [] }] },
    ],
  });
}

test("import uses export time, grouped counts and ongoing building timers", () => {
  const timestamp = 1_796_299_954;
  const village = parseVillage(exportAt(timestamp), timestamp);
  assert.equal(plan(village, timestamp).builders, 6);
  assert.equal(plan(village, timestamp).freeBuilders, 5);
  assert.equal(plan(village, timestamp).active[0]?.endsAt, timestamp + 120);
  assert.equal(plan(village, timestamp + 120).freeBuilders, 6);
  assert.match(describePlan(village, timestamp), /Hero Hall → L12 · 23,500,000 Elixir/);
});

test("the timeline applies boosts, shows overlaps, and checks a TH19 merge", () => {
  const timestamp = 1_796_299_954;
  const raw = JSON.parse(exportAt(timestamp));
  raw.buildings.push({ data: 1000009, lvl: 21 }, { data: 1000067, lvl: 7 });
  const village = parseVillage(JSON.stringify(raw), timestamp);
  const start = timestamp + 300;
  const hallEnds = start + 1_123_200 * .8;
  const scheduled = timeline(village, {
    ...emptySchedule,
    boost: 20,
    jobs: [
      { id: 1000001, copy: 1, level: 19, lane: 1, start },
      { id: 1000108, copy: 1, level: 1, lane: 2, start: hallEnds },
      { id: 1000107, copy: 1, level: 1, lane: 3, start: hallEnds - 60 },
      { id: 1000107, copy: 2, level: 1, lane: 2, start: hallEnds + 60 },
    ],
  }, timestamp);
  const hall = scheduled.jobs.find(job => job.id === 1000001)!;
  assert.equal(hall.end, hallEnds);
  assert.equal(hall.cost, 21_600_000);
  assert.equal(scheduled.active[0]?.endsAt, timestamp + 120);
  assert.ok(scheduled.options.some(option => option.id === 1000106));
  assert.ok(scheduled.jobs.find(job => job.id === 1000108)?.issues.includes("Builder timeline overlaps"));
  assert.ok(scheduled.jobs.find(job => job.id === 1000107 && job.copy === 1)?.issues.includes("Requires Town Hall 19"));
  const merge = timeline(village, {
    ...emptySchedule,
    boost: 20,
    jobs: [{ id: 1000001, copy: 1, level: 19, lane: 1, start },
      { id: 1000108, copy: 1, level: 1, lane: 2, start: hallEnds },
      { id: 1000108, copy: 2, level: 1, lane: 3, start: hallEnds + 60 }],
  }, timestamp);
  assert.deepEqual(merge.jobs[1]?.issues, []);
  assert.ok(merge.jobs[2]?.issues.some(issue => issue.includes("Merge requires")));
});

test("one-click scheduling uses the exact finish of the previous job", () => {
  const timestamp = 1_796_299_954;
  const raw = JSON.parse(exportAt(timestamp));
  raw.buildings = raw.buildings.filter((building: { data: number }) => building.data !== 1000064);
  raw.buildings.find((building: { data: number }) => building.data === 1000015).cnt = 1;
  const village = parseVillage(JSON.stringify(raw), timestamp);
  const first = queueUpgrade(village, emptySchedule, { id: 1000000, copy: 1, level: 13 }, timestamp);
  assert.equal(first.lane, 1);
  assert.equal(first.start, timestamp + 120);
  const schedule = { ...emptySchedule, jobs: [first] };
  const previous = timeline(village, schedule, timestamp).jobs[0];
  const second = queueUpgrade(village, schedule, { id: 1000000, copy: 1, level: 14 }, timestamp);
  assert.equal(second.start, previous.end);
  assert.throws(() => queueUpgrade(village, schedule, { id: 1000107, copy: 1, level: 1 }, timestamp), /Town Hall 19/);

  const withSix = parseVillage(exportAt(timestamp), timestamp);
  const busyOnTwo = { ...emptySchedule, jobs: [{ ...first, lane: 2 }] };
  const chosen = queueUpgrade(withSix, busyOnTwo, { id: 1000000, copy: 2, level: 13, lane: 2 }, timestamp);
  assert.equal(chosen.lane, 2);
  assert.equal(chosen.start, previous.end);
  const idle = queueUpgrade(withSix, busyOnTwo, { id: 1000000, copy: 2, level: 13, lane: 3 }, timestamp);
  assert.equal(idle.start, timestamp);
  assert.throws(() => queueUpgrade(withSix, busyOnTwo, { id: 1000000, copy: 2, level: 13, lane: 7 }, timestamp), /Choose a builder/);
});

test("boost changes close builder gaps and move dependent upgrades across lanes", () => {
  const now = 1_796_299_954;
  const village = parseVillage(exportAt(now), now);
  const hallStart = now + 600;
  const oldHallFinish = hallStart + 1_123_200;
  const schedule = { ...emptySchedule, jobs: [
    { id: 1000000, copy: 1, level: 13, lane: 1, start: now + 300 },
    { id: 1000000, copy: 1, level: 14, lane: 1, start: now + 604_800 + 600 },
    { id: 1000001, copy: 1, level: 19, lane: 2, start: hallStart },
    { id: 1000107, copy: 1, level: 1, lane: 3, start: oldHallFinish },
  ] };
  const boosted = reflowBoost(village, schedule, 20, now);
  const updated = timeline(village, boosted, now);
  const builderOne = updated.jobs.filter(job => job.lane === 1);
  assert.equal(builderOne[0].start, now + 120);
  assert.equal(builderOne[1].start, builderOne[0].end);
  assert.equal(updated.active[0].endsAt, now + 120);
  const hall = updated.jobs.find(job => job.id === 1000001)!;
  const spiky = updated.jobs.find(job => job.id === 1000107)!;
  assert.equal(hall.start, hallStart);
  assert.equal(spiky.start, hall.end);
  assert.ok(spiky.start < oldHallFinish);
  assert.deepEqual(spiky.issues, []);

  const slower = timeline(village, reflowBoost(village, boosted, 0, now), now);
  const slowerOne = slower.jobs.filter(job => job.lane === 1);
  assert.equal(slowerOne[1].start, slowerOne[0].end);
  assert.equal(slower.jobs.find(job => job.id === 1000107)?.start, oldHallFinish);
});

test("loot follows Tbilisi calendar dates and uses discounted timeline costs", () => {
  const now = Date.parse("2026-12-04T09:00:00Z") / 1_000;
  const village = parseVillage(exportAt(now - 3_600), now);
  const at = (time: string) => Date.parse(time) / 1_000;
  const message = describeLoot(village, { ...emptySchedule, boost: 20, jobs: [
    { id: 1000000, copy: 1, level: 13, lane: 3, start: at("2026-12-03T20:00:00Z") },
    { id: 1000000, copy: 2, level: 13, lane: 4, start: at("2026-12-04T19:59:59Z") },
    { id: 1000001, copy: 1, level: 19, lane: 2, start: at("2026-12-04T20:00:00Z") },
    { id: 1000000, copy: 3, level: 13, lane: 5, start: at("2026-12-05T20:00:00Z") },
  ] }, now);
  assert.equal(dueLootDay(now - 1), undefined);
  assert.equal(dueLootDay(now), "2026-12-04");
  assert.equal(dueLootDay(now + 600, "2026-12-04"), undefined);
  assert.match(message, /Today · Fri,? 4 Dec\n2 planned starts\n• 23,200,000 Elixir/);
  assert.match(message, /Tomorrow · Sat,? 5 Dec\n1 planned start\n• 21,600,000 Gold/);
});

test("private pairing, import, and signed scheduler retries", async context => {
  const telegramSecret = "telegram-test-secret";
  const qstashKey = "qstash-test-secret";
  const telegramUrl = "https://planner.example/api/telegram";
  const reminderUrl = "https://planner.example/api/reminders";
  const config = {
    TELEGRAM_BOT_TOKEN: "test",
    TELEGRAM_WEBHOOK_SECRET: telegramSecret,
    TELEGRAM_PAIRING_CODE: "pair",
    UPSTASH_REDIS_REST_URL: "https://redis.example",
    UPSTASH_REDIS_REST_TOKEN: "test",
    QSTASH_CURRENT_SIGNING_KEY: qstashKey,
    QSTASH_NEXT_SIGNING_KEY: "next-test-key",
    PLANNER_URL: "https://planner.example",
  };
  const previous = Object.keys(config).map(key => [key, process.env[key]] as const);
  Object.assign(process.env, config);
  context.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const redis = new Map<string, string>();
  const messages: string[] = [];
  context.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    if (input.includes("api.telegram.org")) {
      messages.push(JSON.parse(String(init.body)).text);
      return Response.json({ ok: true, result: {} });
    }
    assert.equal(input, config.UPSTASH_REDIS_REST_URL);
    const [command, key, value] = JSON.parse(String(init.body));
    if (command === "GET") return Response.json({ result: redis.get(key) ?? null });
    if (command === "SET") {
      redis.set(key, value);
      return Response.json({ result: "OK" });
    }
    assert.equal(command, "EVAL");
    return Response.json({ result: 1 });
  });

  const now = Date.parse("2026-12-03T08:00:00Z") / 1_000;
  let current = now;
  context.mock.method(Date, "now", () => current * 1_000);
  const update = (text: string, id = 123, secret = telegramSecret) => new Request(telegramUrl, {
    method: "POST",
    headers: { "x-telegram-bot-api-secret-token": secret },
    body: JSON.stringify({ message: { text, chat: { type: "private", id } } }),
  });
  const scheduled = (signingKey = qstashKey) => {
    const body = "{}";
    const signedAt = Math.floor(new Date().getTime() / 1_000);
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const header = encode({ alg: "HS256", typ: "JWT" });
    const claims = encode({
      iss: "Upstash", sub: reminderUrl, iat: signedAt, nbf: signedAt, exp: signedAt + 60,
      body: createHash("sha256").update(body).digest("base64url"),
    });
    const signature = createHmac("sha256", signingKey).update(`${header}.${claims}`).digest("base64url");
    return new Request(reminderUrl, {
      method: "POST", body, headers: { "upstash-signature": `${header}.${claims}.${signature}` },
    });
  };

  assert.equal((await telegram.fetch(update("/start pair", 123, "wrong"))).status, 401);
  await telegram.fetch(update("/start pair"));
  await telegram.fetch(update(exportAt(now)));
  await telegram.fetch(update("/plan", 321));
  assert.equal(messages.length, 2);
  assert.match(messages[1], /5 of 6 builders/);
  assert.equal((await reminders.fetch(scheduled("wrong"))).status, 401);
  assert.equal((await reminders.fetch(scheduled())).status, 200);
  assert.equal(messages.length, 2);

  current += 120;
  assert.equal((await reminders.fetch(scheduled())).status, 200);
  assert.equal((await reminders.fetch(scheduled())).status, 200);
  assert.equal(messages.length, 3);
  assert.match(messages[2], /Wizard Tower → L17/);

  current = Date.parse("2026-12-03T08:59:59Z") / 1_000;
  assert.equal((await reminders.fetch(scheduled())).status, 200);
  assert.equal(messages.length, 3);
  current += 1;
  assert.equal((await reminders.fetch(scheduled())).status, 200);
  assert.equal((await reminders.fetch(scheduled())).status, 200);
  assert.equal(messages.length, 4);
  assert.match(messages[3], /^Loot Planner/);
  current += 86_400;
  assert.equal((await reminders.fetch(scheduled())).status, 200);
  assert.equal(messages.length, 5);
});

test("the hosted planner authenticates and preserves a web import when Telegram pairs", async context => {
  const origin = "https://planner.example";
  const code = "a".repeat(48);
  const secret = "b".repeat(48);
  const config = {
    PLANNER_URL: origin,
    TELEGRAM_PAIRING_CODE: code,
    TELEGRAM_WEBHOOK_SECRET: secret,
    TELEGRAM_BOT_TOKEN: "test",
    UPSTASH_REDIS_REST_URL: "https://redis.example",
    UPSTASH_REDIS_REST_TOKEN: "test",
    QSTASH_TOKEN: "test",
    QSTASH_URL: "https://qstash.upstash.io",
    QSTASH_CURRENT_SIGNING_KEY: "current",
    QSTASH_NEXT_SIGNING_KEY: "next",
  };
  const previous = Object.keys(config).map(key => [key, process.env[key]] as const);
  Object.assign(process.env, config);
  context.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  let saved: string | null = null;
  let redisRejected = false;
  const calls: string[] = [];
  context.mock.method(globalThis, "fetch", async (input: string | URL, init: RequestInit) => {
    const url = new URL(input);
    if (url.host === "api.telegram.org") {
      calls.push(url.pathname.split("/").at(-1)!);
      return Response.json({ ok: true, result: { username: "cocPlannerBot" } });
    }
    if (url.host === "qstash.upstash.io") {
      if (url.pathname === "/v2/keys") return Response.json({ current: "current", next: "next" });
      assert.match(url.pathname, /^\/v2\/schedules\//);
      calls.push("schedule");
      return Response.json({ scheduleId: "coc-planner-reminders" });
    }
    assert.equal(url.host, "redis.example");
    if (redisRejected) return Response.json({ error: "WRONGPASS invalid auth token" }, { status: 401 });
    const [command, key, value] = JSON.parse(String(init.body));
    if (command === "GET") return Response.json({ result: saved });
    if (command === "SET" && key.endsWith(":state")) saved = value;
    return Response.json({ result: "OK" });
  });

  const url = `${origin}/api/planner`;
  const post = (body: object, cookie = "", requestOrigin = origin) => planner.fetch(new Request(url, {
    method: "POST",
    headers: { origin: requestOrigin, cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
  assert.equal((await planner.fetch(new Request(url))).status, 401);
  assert.equal((await post({ action: "login", code: "wrong" })).status, 401);
  const login = await post({ action: "login", code });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get("set-cookie") ?? "";
  assert.match(setCookie, /Secure; HttpOnly; SameSite=Strict/);
  const cookie = setCookie.split(";")[0];
  redisRejected = true;
  const rejected = await planner.fetch(new Request(url, { headers: { cookie } }));
  assert.equal(rejected.status, 503);
  assert.match((await rejected.json()).error, /UPSTASH_REDIS_REST_TOKEN/);
  redisRejected = false;
  assert.equal((await post({ action: "activate" }, cookie, "https://other.example")).status, 403);
  assert.equal((await post({ action: "activate" }, cookie)).status, 200);
  assert.deepEqual(calls, ["getMe", "setWebhook", "schedule"]);
  assert.equal((await post({ action: "import", village: exportAt(Math.floor(Date.now() / 1_000)) }, cookie)).status, 200);
  assert.equal((await post({ action: "test" }, cookie)).status, 409);
  await telegram.fetch(new Request(`${origin}/api/telegram`, {
    method: "POST",
    headers: { "x-telegram-bot-api-secret-token": secret },
    body: JSON.stringify({ message: { text: `/start ${code}`, chat: { type: "private", id: 123 } } }),
  }));
  const response = await planner.fetch(new Request(url, { headers: { cookie } }));
  const state = await response.json();
  assert.equal(state.telegramConnected, true);
  assert.equal(state.village.townHall, 18);
  const savedTimeline = await post({ action: "save-timeline", schedule: {
    boost: 15, jobs: [{ id: 1000000, copy: 1, level: 13, lane: 2, start: Math.ceil(Date.now() / 1_000) + 600 }], revision: 0,
  } }, cookie);
  assert.equal(savedTimeline.status, 200);
  const savedData = await savedTimeline.json();
  assert.equal(savedData.schedule.revision, 1);
  const loadedTimeline = await planner.fetch(new Request(`${url}?view=timeline`, { headers: { cookie } }));
  assert.equal((await loadedTimeline.json()).schedule.boost, 15);
  assert.equal((await post({ action: "save-timeline", schedule: emptySchedule }, cookie)).status, 409);
  const queued = await post({ action: "queue-upgrade", upgrade: { id: 1000000, copy: 1, level: 14, lane: 3 } }, cookie);
  assert.equal(queued.status, 200);
  const queuedData = await queued.json();
  assert.equal(queuedData.job.start, savedData.view.jobs[0].end);
  assert.equal(queuedData.job.lane, 3);
  assert.equal(queuedData.schedule.revision, 2);
  assert.equal((await post({ action: "test" }, cookie)).status, 200);
});
