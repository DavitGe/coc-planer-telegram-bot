import { randomUUID, timingSafeEqual } from "node:crypto";
import { activeUpgrades, type Village } from "./planner.ts";
import type { Schedule } from "./timeline.ts";

export class ServiceError extends Error {}

export function env(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new ServiceError(`Set ${name} under Production in Vercel and redeploy.`);
  return value;
}

export function httpsUrl(name: string): URL {
  const value = env(name);
  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (!url || url.protocol !== "https:" || url.username || url.password) {
    throw new ServiceError(`${name} must be an HTTPS URL. Check the value in Vercel and redeploy.`);
  }
  return url;
}

export function matches(actual: string | null | undefined, required: string): boolean {
  const left = Buffer.from(actual ?? "");
  const right = Buffer.from(required);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function telegram<T>(method: string, payload: object): Promise<T> {
  const token = env("TELEGRAM_BOT_TOKEN");
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(6_000),
    });
  } catch {
    throw new ServiceError("Telegram could not be reached. Try again shortly.");
  }
  if (response.status === 401 || (response.status === 404 && method === "getMe")) {
    throw new ServiceError("Telegram rejected the bot token. Check TELEGRAM_BOT_TOKEN in Vercel and redeploy.");
  }
  const result = await response.json().catch(() => null) as { ok: boolean; result: T } | null;
  if (!response.ok || !result?.ok) throw new ServiceError(`Telegram ${method} failed (HTTP ${response.status}).`);
  return result.result;
}

export function sendMessage(chatId: number, text: string) {
  return telegram("sendMessage", { chat_id: chatId, text });
}

export async function downloadExport(fileId: string): Promise<string> {
  const file = await telegram<{ file_path?: string; file_size?: number }>("getFile", { file_id: fileId });
  if (!file.file_path || !/^[\w./-]+$/.test(file.file_path) || file.file_path.split("/").includes("..")
      || (file.file_size ?? 0) > 262_144) throw new Error("Invalid Telegram file");
  const response = await fetch(`https://api.telegram.org/file/bot${env("TELEGRAM_BOT_TOKEN")}/${file.file_path}`, {
    signal: AbortSignal.timeout(6_000),
  });
  if (!response.ok) throw new Error("Could not download Telegram export");
  const content = await response.text();
  if (Buffer.byteLength(content) > 262_144) throw new Error("Village export is too large");
  return content;
}

async function redis<T>(...command: (string | number)[]): Promise<T> {
  const url = httpsUrl("UPSTASH_REDIS_REST_URL");
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new ServiceError("UPSTASH_REDIS_REST_URL must be the base HTTPS URL from Redis → Connect → REST.");
  }
  const token = env("UPSTASH_REDIS_REST_TOKEN");
  let response: Response;
  try {
    response = await fetch(url.href.replace(/\/$/, ""), {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    throw new ServiceError("Could not connect to Upstash Redis. Check UPSTASH_REDIS_REST_URL in Vercel and try again.");
  }
  const data = await response.json().catch(() => null) as { result: T; error?: string } | null;
  if (response.status === 401 || response.status === 403 || /wrongpass|noperm|read.only|auth token|unauthorized/i.test(data?.error ?? "")) {
    throw new ServiceError("Upstash Redis rejected access. Copy the standard read/write REST token for the same database into UPSTASH_REDIS_REST_TOKEN, then redeploy.");
  }
  if (response.status === 429) throw new ServiceError("Upstash Redis rate-limited the planner. Check usage in the Upstash console.");
  if (!response.ok || data?.error || !data || !("result" in data)) {
    throw new ServiceError(`Upstash Redis did not accept the ${command[0]} request (HTTP ${response.status}). Check the REST endpoint and database status.`);
  }
  return data.result;
}

export type PlannerState = {
  chatId?: number; village?: Village; sent: string[]; configuredAt?: number; schedule?: Schedule; lootSentDay?: string;
};
const stateKey = "coc-planner:v1:state";
const lockKey = "coc-planner:v1:lock";

export async function loadState(): Promise<PlannerState | undefined> {
  const stored = await redis<string | null>("GET", stateKey);
  return stored ? JSON.parse(stored) as PlannerState : undefined;
}

export async function saveState(state: PlannerState): Promise<void> {
  await redis("SET", stateKey, JSON.stringify(state));
}

export function importVillage(state: PlannerState, village: Village): PlannerState {
  if (state.village && village.tag !== state.village.tag) {
    throw new Error("This planner is linked to the player in your first import.");
  }
  if (state.village && village.timestamp <= state.village.timestamp) {
    throw new Error("The planner already has an export at least this recent.");
  }
  const cutoff = Math.floor(Date.now() / 1_000);
  const sent = activeUpgrades(village).filter(upgrade => upgrade.endsAt <= cutoff).map(upgrade => upgrade.key);
  return { ...state, village, sent };
}

export async function exclusively(action: () => Promise<Response>): Promise<Response> {
  const owner = randomUUID();
  const locked = await redis<string | null>("SET", lockKey, owner, "NX", "EX", 45);
  if (!locked) return Response.json({ error: "The planner is processing another request. Try again shortly." }, { status: 503 });
  try {
    return await action();
  } finally {
    await redis("EVAL",
      "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) end return 0",
      1, lockKey, owner);
  }
}
