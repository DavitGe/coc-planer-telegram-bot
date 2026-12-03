import { createHash, createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import telegram from "../api/telegram.ts";
import reminders from "../api/reminders.ts";
import { describePlan, parseVillage, plan } from "../src/planner.ts";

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

  const now = 1_796_299_954;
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
});
