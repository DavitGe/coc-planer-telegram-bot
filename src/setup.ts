import { Client } from "@upstash/qstash";
import { env, httpsUrl, telegram } from "./services.ts";

export class SetupError extends Error {}

export async function registerServices(): Promise<string> {
  const url = httpsUrl("PLANNER_URL");
  const webhookSecret = env("TELEGRAM_WEBHOOK_SECRET");
  const pairingCode = env("TELEGRAM_PAIRING_CODE");
  const currentKey = env("QSTASH_CURRENT_SIGNING_KEY");
  const nextKey = env("QSTASH_NEXT_SIGNING_KEY");
  if (!/^[\w-]{32,256}$/.test(webhookSecret) || !/^[\w-]{32,64}$/.test(pairingCode)
      || webhookSecret === pairingCode) {
    throw new SetupError("Use different random values for the Telegram webhook secret and pairing code.");
  }
  const token = process.env.QSTASH_TOKEN?.trim();
  if (!token) throw new SetupError("Add QSTASH_TOKEN to Production in Vercel, then redeploy.");
  const baseUrl = process.env.QSTASH_URL?.trim() ? httpsUrl("QSTASH_URL").origin : "https://qstash.upstash.io";
  const client = new Client({ token, baseUrl, retry: { retries: 0 } });
  const bot = await telegram<{ username: string }>("getMe", {});
  if (bot.username?.toLowerCase() !== "cocplannerbot") throw new SetupError("Use the token for @cocPlannerBot.");

  // Check the same region and signing keys before creating anything.
  const response = await fetch(new URL("/v2/keys", baseUrl), {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(5_000),
  }).catch(() => null);
  if (!response) throw new SetupError("QStash could not be reached. Check QSTASH_URL and try again.");
  if (response.status === 401 || response.status === 403) {
    throw new SetupError("QStash rejected the API token. Check QSTASH_TOKEN and its region in Vercel.");
  }
  const keys = await response.json().catch(() => null) as { current?: string; next?: string } | null;
  if (!response.ok || !keys) throw new SetupError(`QStash could not load signing keys (HTTP ${response.status}).`);
  if (keys.current !== currentKey || keys.next !== nextKey) {
    throw new SetupError("Copy the QStash token and both signing keys from the same region.");
  }
  await telegram("setWebhook", {
    url: new URL("/api/telegram", url),
    secret_token: webhookSecret,
    allowed_updates: ["message"],
  });
  await client.schedules.create({
    destination: new URL("/api/reminders", url).href,
    scheduleId: "coc-planner-reminders",
    cron: "*/5 * * * *",
    body: "{}",
  }).catch(() => { throw new SetupError("QStash couldn’t register the five-minute schedule. Check the schedule in the QStash dashboard."); });
  return bot.username;
}
