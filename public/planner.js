import { refreshTimeline } from "./timeline.js";

const element = id => document.getElementById(id);
const date = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Tbilisi", dateStyle: "medium", timeStyle: "short",
});
const number = new Intl.NumberFormat("en-US");
let signedIn = false;

function notify(message = "", error = false) {
  const notice = element("notice");
  notice.textContent = message;
  notice.dataset.error = String(error);
}

function notifyTelegram(message = "", error = false) {
  const feedback = element("telegram-feedback");
  feedback.textContent = message;
  feedback.dataset.error = String(error);
}

function setSession(active) {
  signedIn = active;
  element("sign-in").hidden = active;
  element("dashboard").hidden = !active;
  element("sign-out").hidden = !active;
}

async function api(body, view) {
  const response = await fetch(view === "timeline" ? "/api/planner?view=timeline" : "/api/planner", body ? {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  } : undefined);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) setSession(false);
    throw new Error(data.error || "The planner couldn’t complete that request. Try again shortly.");
  }
  return data;
}

function formatDuration(seconds) {
  const minutes = Math.ceil(seconds / 60);
  const days = Math.floor(minutes / 1_440);
  const hours = Math.floor(minutes % 1_440 / 60);
  return [days && `${days}d`, hours && `${hours}h`, minutes % 60 && `${minutes % 60}m`].filter(Boolean).join(" ");
}

function rows(id, items, label, detail) {
  element(id).replaceChildren(...items.map(item => {
    const row = document.createElement("li");
    const title = document.createElement("strong");
    const subtitle = document.createElement("span");
    title.textContent = label(item);
    subtitle.textContent = detail(item);
    row.append(title, subtitle);
    return row;
  }));
}

function render(state) {
  const { village, telegramConnected, configuredAt, qstashConfigured } = state;
  element("village-title").textContent = village ? `Town Hall ${village.townHall} · ${village.tag}` : "No village imported";
  element("village-detail").textContent = village
    ? `Last export ${date.format(village.timestamp * 1_000)} Tbilisi time`
    : "Import your village to see builder availability.";
  element("builders").hidden = !village;
  element("builders").textContent = village ? `${village.freeBuilders} of ${village.builders} builders estimated free` : "";
  element("active-empty").hidden = Boolean(village?.active.length);
  element("active-empty").textContent = village ? "No active timers remain in your last export." : "Estimated finish times appear here after import.";
  element("suggestions-empty").hidden = Boolean(village?.suggestions.length);
  element("suggestions-empty").textContent = village ? "No eligible upgrades found among your existing items." : "Import your village to see what you can upgrade next.";
  element("prices").hidden = !village?.suggestions.length;
  rows("active-list", village?.active ?? [], item => `${item.name} to level ${item.level}`,
    item => `${date.format(item.endsAt * 1_000)} Tbilisi time`);
  rows("suggestions-list", village?.suggestions ?? [], item => `${item.name} to level ${item.level}`,
    item => `${number.format(item.cost)} ${item.resource} · ${formatDuration(item.seconds)}`);

  element("telegram-status").textContent = !qstashConfigured ? "QStash token missing"
    : configuredAt && telegramConnected ? "Reminders active"
      : configuredAt ? "Waiting for Telegram pairing" : "Ready to activate";
  element("setup-message").textContent = !qstashConfigured
    ? "Copy the API token from Upstash → QStash → Quickstart, add it as QSTASH_TOKEN in Vercel Production, and redeploy."
    : configuredAt ? "Builder timers are checked every five minutes. Loot Planner arrives daily at 1:00 PM Tbilisi time."
      : "Activate the reminder schedule, then connect your private Telegram chat.";
  element("activate").textContent = configuredAt ? "Register again" : "Activate reminders";
  element("activate").disabled = !qstashConfigured;
  element("activate").dataset.setupBlocked = String(!qstashConfigured);
  element("telegram-settings").hidden = qstashConfigured;
  element("telegram-link").hidden = !configuredAt && !telegramConnected;
  element("pair-message").hidden = !configuredAt || telegramConnected;
  element("check-connection").hidden = !configuredAt || telegramConnected;
  element("test-message").hidden = !telegramConnected;
}

async function refresh() {
  try {
    const state = await api();
    setSession(true);
    render(state);
    element("retry").hidden = true;
    void refreshTimeline(api, Boolean(state.village));
  } catch (error) {
    element("retry").hidden = !signedIn && !element("sign-in").hidden;
    throw error;
  }
}

function run(button, operation, feedback = notify, busyMessage = "") {
  return async event => {
    event.preventDefault();
    button.disabled = true;
    feedback(busyMessage);
    try {
      await operation();
    } catch (error) {
      feedback(error.message, true);
    } finally {
      button.disabled = button.dataset.setupBlocked === "true";
    }
  };
}

const login = element("login-form");
login.addEventListener("submit", run(login.querySelector("button"), async () => {
  await api({ action: "login", code: element("pairing-code").value.trim() });
  login.reset();
  setSession(true);
  await refresh();
}));

const importForm = element("import-form");
importForm.addEventListener("submit", run(importForm.querySelector("button"), async () => {
  const file = element("village-file").files[0];
  const pasted = element("export").value.trim();
  if ((file?.size ?? 0) > 262_144) throw new Error("The export file is too large.");
  const village = file ? await file.text() : pasted;
  if (!village) throw new Error("Choose a file or paste the village export.");
  const result = await api({ action: "import", village });
  importForm.reset();
  await refresh();
  notify(result.message);
}));

for (const [id, action] of [["activate", "activate"], ["test-message", "test"], ["sign-out", "logout"]]) {
  const button = element(id);
  button.addEventListener("click", run(button, async () => {
    const result = await api({ action });
    if (action === "logout") {
      setSession(false);
      importForm.reset();
      element("retry").hidden = true;
      return;
    }
    await refresh();
    notifyTelegram(result.message);
  }, action === "logout" ? notify : notifyTelegram,
  action === "activate" ? "Registering Telegram and the reminder schedule…" : action === "test" ? "Sending a test message…" : ""));
}
const check = element("check-connection");
check.addEventListener("click", run(check, async () => {
  await refresh();
  if (!element("pair-message").hidden) notifyTelegram("The chat isn’t connected yet. Send the /start command in Telegram, then check again.");
  else if (!element("test-message").hidden) notifyTelegram("Telegram is connected. You can send a test message now.");
}, notifyTelegram, "Checking your Telegram connection…"));
const retry = element("retry");
retry.addEventListener("click", run(retry, refresh));

try {
  await refresh();
  notify();
} catch (error) {
  if (signedIn || element("sign-in").hidden) notify(error.message, true);
  else notify();
}
