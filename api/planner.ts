import { createHmac, randomBytes } from "node:crypto";
import { parseVillage, plan, type Village } from "../src/planner.ts";
import { env, exclusively, httpsUrl, importVillage, loadState, matches, saveState, sendMessage, ServiceError } from "../src/services.ts";
import { registerServices, SetupError } from "../src/setup.ts";
import { emptySchedule, queueUpgrade, readSchedule, reflowBoost, timeline } from "../src/timeline.ts";

const cookieName = "__Host-coc-planner";
const cookieSettings = "Path=/; Secure; HttpOnly; SameSite=Strict";
const sessionSeconds = 12 * 60 * 60;
const limit = 300_000;

function json(data: object, status = 200, cookie?: string): Response {
  const headers = new Headers({ "cache-control": "no-store" });
  if (cookie) headers.set("set-cookie", cookie);
  return Response.json(data, { status, headers });
}

function sign(payload: string): string {
  return createHmac("sha256", env("TELEGRAM_WEBHOOK_SECRET"))
    .update(`planner-session|${env("TELEGRAM_PAIRING_CODE")}|${payload}`).digest("base64url");
}

function authenticated(request: Request): boolean {
  const cookie = request.headers.get("cookie")?.match(/(?:^|;\s*)__Host-coc-planner=([\w.-]+)/)?.[1];
  const parts = cookie?.match(/^(\d{10})\.([\w-]{22})\.([\w-]{43})$/);
  if (!parts || Number(parts[1]) <= Math.floor(Date.now() / 1_000)) return false;
  return matches(parts[3], sign(`${parts[1]}.${parts[2]}`));
}

function startSession(): Response {
  const expires = Math.floor(Date.now() / 1_000) + sessionSeconds;
  const payload = `${expires}.${randomBytes(16).toString("base64url")}`;
  return json({ ok: true }, 200, `${cookieName}=${payload}.${sign(payload)}; ${cookieSettings}; Max-Age=${sessionSeconds}`);
}

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      if (request.method === "GET") {
        if (!authenticated(request)) return json({ error: "Sign in with your pairing code." }, 401);
        const state = await loadState();
        const schedule = state?.schedule ?? emptySchedule;
        if (new URL(request.url).searchParams.get("view") === "timeline") {
          return json({ schedule, view: state?.village && timeline(state.village, schedule) });
        }
        return json({
          telegramConnected: Boolean(state?.chatId),
          configuredAt: state?.configuredAt,
          qstashConfigured: Boolean(process.env.QSTASH_TOKEN?.trim()),
          village: state?.village && {
            tag: state.village.tag,
            timestamp: state.village.timestamp,
            ...plan(state.village),
          },
        });
      }
      if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
      if (request.headers.get("origin") !== httpsUrl("PLANNER_URL").origin) {
        return json({ error: "Open the planner using its production URL." }, 403);
      }
      if (!request.headers.get("content-type")?.startsWith("application/json")) {
        return json({ error: "Expected JSON." }, 415);
      }
      if (Number(request.headers.get("content-length")) > limit) return json({ error: "The export is too large." }, 413);
      const raw = await request.text();
      if (Buffer.byteLength(raw) > limit) return json({ error: "The export is too large." }, 413);
      let body: { action?: string; code?: string; village?: string; schedule?: unknown; upgrade?: unknown };
      try {
        body = JSON.parse(raw);
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
      } catch {
        return json({ error: "Invalid request." }, 400);
      }
      if (body.action === "login") {
        const code = env("TELEGRAM_PAIRING_CODE");
        if (!/^[\w-]{32,64}$/.test(code)) {
          return json({ error: "TELEGRAM_PAIRING_CODE in Vercel must contain 32–64 letters, digits, hyphens, or underscores. Save the new value and redeploy." }, 503);
        }
        return typeof body.code === "string" && matches(body.code, code)
          ? startSession() : json({ error: "That pairing code didn’t match." }, 401);
      }
      if (!authenticated(request)) return json({ error: "Your session ended. Sign in again." }, 401);
      if (body.action === "logout") return json({ ok: true }, 200, `${cookieName}=; ${cookieSettings}; Max-Age=0`);

      if (body.action === "queue-upgrade") {
        const { upgrade } = body;
        return await exclusively(async () => {
          const state = await loadState();
          if (!state?.village) return json({ error: "Import a Home Village to start planning." }, 409);
          const previous = state.schedule ?? emptySchedule;
          const now = Math.floor(Date.now() / 1_000);
          let job;
          try {
            job = queueUpgrade(state.village, previous, upgrade, now);
          } catch (error) {
            return json({ error: error instanceof Error ? error.message : "This upgrade couldn't be queued." }, 409);
          }
          const schedule = { ...previous, jobs: [...previous.jobs, job], revision: previous.revision + 1 };
          const view = timeline(state.village, schedule, now);
          await saveState({ ...state, schedule });
          return json({ job, schedule, view });
        });
      }

      if (body.action === "save-timeline") {
        let schedule;
        try {
          schedule = readSchedule(body.schedule);
        } catch (error) {
          return json({ error: error instanceof Error ? error.message : "Invalid timeline." }, 400);
        }
        return await exclusively(async () => {
          const state = await loadState();
          if (!state?.village) return json({ error: "Import a Home Village to start planning." }, 409);
          const previous = state.schedule ?? emptySchedule;
          if (schedule.revision !== previous.revision) {
            return json({ error: "The timeline changed in another tab. Reload it and try again." }, 409);
          }
          const now = Math.floor(Date.now() / 1_000);
          const adjusted = reflowBoost(state.village, { ...schedule, boost: previous.boost }, schedule.boost, now);
          try {
            readSchedule(adjusted);
          } catch {
            return json({ error: "These changes would move an upgrade outside the supported planning range." }, 409);
          }
          const saved = { ...adjusted, revision: schedule.revision + 1 };
          const view = timeline(state.village, saved, now);
          await saveState({ ...state, schedule: saved });
          return json({ schedule: saved, view });
        });
      }
      if (body.action === "import") {
        let village: Village;
        try {
          if (typeof body.village !== "string") throw new Error();
          village = parseVillage(body.village);
        } catch {
          return json({ error: "Paste the full Home Village data export or choose the JSON file." }, 400);
        }
        return await exclusively(async () => {
          const state = await loadState() ?? { sent: [] };
          let updated;
          try {
            updated = importVillage(state, village);
          } catch (error) {
            return json({ error: error instanceof Error ? error.message : "Could not import this export." }, 409);
          }
          await saveState(updated);
          return json({ message: "Village imported." });
        });
      }
      if (body.action === "activate") {
        await registerServices();
        return await exclusively(async () => {
          const state = await loadState() ?? { sent: [] };
          await saveState({ ...state, configuredAt: Date.now() });
          return json({ message: "Telegram webhook and five-minute reminder schedule activated." });
        });
      }
      if (body.action === "test") {
        const state = await loadState();
        if (!state?.chatId) return json({ error: "Connect your private Telegram chat first." }, 409);
        await sendMessage(state.chatId, "Clash of Clans planner is connected. This is your test message.");
        return json({ message: "Test message sent to Telegram." });
      }
      return json({ error: "Unknown action." }, 400);
    } catch (error) {
      if (error instanceof SetupError) return json({ error: error.message }, 409);
      if (error instanceof ServiceError) return json({ error: error.message }, 503);
      return json({ error: "The planner couldn’t reach a service. Check the Production variables in Vercel and try again." }, 503);
    }
  },
};
