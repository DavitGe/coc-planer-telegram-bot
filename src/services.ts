import { randomUUID, timingSafeEqual } from "node:crypto";
import { activeUpgrades, type Village } from "./planner.ts";

export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

export function matches(actual: string | null | undefined, required: string): boolean {
  const left = Buffer.from(actual ?? "");
  const right = Buffer.from(required);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function telegram<T>(method: string, payload: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${env("TELEGRAM_BOT_TOKEN")}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(6_000),
    });
  } catch {
    throw new Error(`Telegram ${method} could not be reached`);
  }
  const result = await response.json() as { ok: boolean; result: T };
  if (!response.ok || !result.ok) throw new Error(`Telegram ${method} returned status ${response.status}`);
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
  const response = await fetch(env("UPSTASH_REDIS_REST_URL"), {
    method: "POST",
    headers: { authorization: `Bearer ${env("UPSTASH_REDIS_REST_TOKEN")}`, "content-type": "application/json" },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(5_000),
  });
  const data = await response.json() as { result: T; error?: string };
  if (!response.ok || data.error) throw new Error(`Redis ${command[0]} failed`);
  return data.result;
}

export type PlannerState = { chatId?: number; village?: Village; sent: string[]; configuredAt?: number };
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
  if (!locked) return new Response("Try again shortly", { status: 503 });
  try {
    return await action();
  } finally {
    await redis("EVAL",
      "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) end return 0",
      1, lockKey, owner);
  }
}
