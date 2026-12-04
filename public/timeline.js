const $ = id => document.getElementById(id);
const day = 86_400;
const zoneOffset = 4 * 3_600;
const today = () => Math.floor((Date.now() / 1_000 + zoneOffset) / day) * day - zoneOffset;
const keyOf = job => `${job.id}:${job.copy}:${job.level}`;
const zone = "Asia/Tbilisi";
const dateLabel = new Intl.DateTimeFormat("en-GB", { timeZone: zone, day: "numeric", month: "short" });
const dateTime = new Intl.DateTimeFormat("en-GB", { timeZone: zone, dateStyle: "medium", timeStyle: "short" });
const calendarDate = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", dateStyle: "medium" });
const num = new Intl.NumberFormat("en-US");
const typeLabel = { Army: "Army", hero: "Heroes", Defense: "Defenses", Resource: "Resources",
  guardian: "Guardians", trap: "Traps", Worker: "Builder huts", "Town Hall": "Town Hall" };
const transferType = "application/x-coc-upgrade";
let request;
let data;
let pending = false;
let page = today();
let editing;
let queueSelection;
let grabbedOffset = 0;
let season;
let requestCount = 0;

function message(text = "", error = false) {
  $("timeline-message").textContent = text;
  $("timeline-message").dataset.error = String(error);
}

function duration(seconds) {
  if (!seconds) return "Instant";
  const minutes = Math.ceil(seconds / 60);
  return [Math.floor(minutes / 1_440) && `${Math.floor(minutes / 1_440)}d`,
    Math.floor(minutes % 1_440 / 60) && `${Math.floor(minutes % 1_440 / 60)}h`,
    minutes % 60 && `${minutes % 60}m`].filter(Boolean).join(" ");
}

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function fillSelect(select, choices) {
  const previous = select.value;
  select.replaceChildren(...choices.map(([value, label]) => new Option(label, value)));
  if ([...select.options].some(option => option.value === previous)) select.value = previous;
}

function renderCatalog() {
  const search = $("upgrade-search").value.trim().toLowerCase();
  const category = $("upgrade-category").value;
  const resource = $("upgrade-resource").value;
  const availableOnly = $("ready-upgrades").checked;
  const options = data.view.options.filter(item => item.name.toLowerCase().includes(search)
    && (!category || item.type === category) && (!resource || item.resource === resource)
    && (!availableOnly || item.available));
  $("catalog-empty").hidden = options.length > 0;
  $("upgrade-options").replaceChildren(...options.map(item => {
    const card = node("div", undefined, "upgrade-option");
    const name = node("strong", `${item.name}${item.total > 1 ? ` #${item.copy}` : ""}`);
    const levels = node("select");
    levels.setAttribute("aria-label", `Level for ${name.textContent}`);
    const displayed = availableOnly ? item.options.slice(0, 1) : item.options;
    fillSelect(levels, displayed.map(option => [String(option.level), option.level === 1 ? "Place at level 1" : `Upgrade to level ${option.level}`]));
    const detail = node("small");
    const button = node("button", "Schedule upgrade", "quiet");
    button.type = "button";
    button.draggable = true;
    const selected = () => displayed.find(option => option.level === Number(levels.value));
    const job = () => ({ id: item.id, copy: item.copy, level: Number(levels.value) });
    const updateDetail = () => {
      const option = selected();
      detail.textContent = [
        duration(option.seconds), `${num.format(option.cost)} ${item.resource}`, `TH${option.requiredTownHall}`,
        option.requiredHeroHall && `Hero Hall ${option.requiredHeroHall}`,
      ].filter(Boolean).join(" · ");
    };
    updateDetail();
    levels.addEventListener("change", updateDetail);
    button.addEventListener("click", () => openQueue(job()));
    button.addEventListener("dragstart", event => startDrag(event, job()));
    card.append(name, levels, detail, button);
    return card;
  }));
}

function startDrag(event, job, startOffset = 0) {
  if (pending) { event.preventDefault(); return; }
  grabbedOffset = startOffset;
  event.dataTransfer.setData(transferType, keyOf(job));
  event.dataTransfer.effectAllowed = "move";
}

function dropOn(track, lane, width) {
  track.addEventListener("dragover", event => {
    if (!event.dataTransfer.types.includes(transferType) || pending) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    track.classList.add("drag-over");
  });
  track.addEventListener("dragleave", event => {
    if (!track.contains(event.relatedTarget)) track.classList.remove("drag-over");
  });
  track.addEventListener("drop", event => {
    track.classList.remove("drag-over");
    if (pending || !event.dataTransfer.types.includes(transferType)) return;
    event.preventDefault();
    const [id, copy, level] = event.dataTransfer.getData(transferType).split(":").map(Number);
    if (!data.view.catalog[id]?.levels[level] || !Number.isInteger(copy)) return;
    const target = event.target.closest("[data-upgrade-end]");
    if (target?.dataset.jobKey === keyOf({ id, copy, level })) return;
    const fromEdge = event.clientX - track.getBoundingClientRect().left;
    const unrounded = page + fromEdge / width * day - grabbedOffset;
    const start = target ? Number(target.dataset.upgradeEnd) : Math.max(page, Math.round(unrounded / 3_600) * 3_600);
    putJob({ id, copy, level, lane, start });
  });
}

function renderGrid() {
  const days = Number($("timeline-range").value);
  const width = days === 60 ? 33 : days === 14 ? 70 : 45;
  const until = page + days * day;
  const grid = $("timeline-grid");
  grid.style.setProperty("--day-width", `${width}px`);
  const header = node("div", undefined, "gantt-row");
  const ruler = node("div", undefined, "gantt-track gantt-dates");
  header.append(node("div", "Tbilisi time", "gantt-label"), ruler);
  ruler.style.width = `${width * days}px`;
  for (let i = 0; i < days; i++) {
    const stamp = page + day * i;
    const date = new Date((stamp + zoneOffset) * 1_000);
    const display = (i === 0 || date.getUTCDate() === 1) ? dateLabel.format(stamp * 1_000) : String(date.getUTCDate());
    const cell = node("span", display, "gantt-date");
    cell.title = dateLabel.format(stamp * 1_000);
    ruler.append(cell);
  }
  const rows = [header];
  const visibleLanes = Math.max(1, data.view.builders, ...data.view.active.map(item => item.lane), ...data.view.jobs.map(item => item.lane));
  for (let lane = 1; lane <= visibleLanes; lane++) {
    const row = node("div", undefined, "gantt-row");
    const track = node("div", undefined, "gantt-track");
    track.style.width = ruler.style.width;
    row.append(node("span", `Builder ${lane}`, "gantt-label"), track);
    dropOn(track, lane, width);
    for (const [item, active] of [
      ...data.view.active.filter(job => job.lane === lane).map(job => [job, true]),
      ...data.view.jobs.filter(job => job.lane === lane).map(job => [job, false]),
    ]) {
      const end = active ? item.endsAt : item.end;
      if (item.start >= until || end < page) continue;
      const name = active ? item.name : data.view.catalog[item.id].name;
      const label = `${name} · L${item.level}`;
      const itemLabel = active ? node("span", label, "gantt-job booked") : node("button", label, "gantt-job");
      itemLabel.dataset.upgradeEnd = String(end);
      itemLabel.title = `${label} · ${dateTime.format(item.start * 1_000)} to ${dateTime.format(end * 1_000)}`;
      itemLabel.style.left = `${(Math.max(item.start, page) - page) / day * width}px`;
      itemLabel.style.width = `${(Math.min(end, until) - Math.max(item.start, page)) / day * width}px`;
      if (!active) {
        itemLabel.dataset.jobKey = keyOf(item);
        itemLabel.type = "button";
        itemLabel.draggable = true;
        if (item.issues.length) {
          itemLabel.classList.add("warning");
          itemLabel.title += ` · ${item.issues.join("; ")}`;
        }
        itemLabel.addEventListener("click", () => openEditor(item));
        itemLabel.addEventListener("dragstart", event => {
          const offset = (event.clientX - itemLabel.getBoundingClientRect().left) / width * day;
          startDrag(event, item, Math.max(0, offset + Math.max(page - item.start, 0)));
        });
      }
      track.append(itemLabel);
    }
    rows.push(row);
  }
  grid.replaceChildren(...rows);
  $("timeline-date-range").textContent = `${dateLabel.format(page * 1_000)} – ${dateLabel.format((until - 1) * 1_000)}`;
  $("timeline-jump").value = new Date((page + zoneOffset) * 1_000).toISOString().slice(0, 10);
  const issues = data.view.jobs.filter(job => job.issues.length);
  $("timeline-conflicts").textContent = issues.length
    ? `${issues.length} planned ${issues.length === 1 ? "upgrade needs" : "upgrades need"} review. Open a highlighted card to see why.`
    : `${data.view.jobs.length} planned upgrades · Imported upgrades are shown in green.`;
}

function renderPlanned() {
  $("planned-list").hidden = data.view.jobs.length === 0;
  $("planned-items").replaceChildren(...data.view.jobs.map(job => {
    const row = node("li");
    const button = node("button", `${data.view.catalog[job.id].name} · L${job.level}`, "quiet");
    button.type = "button";
    button.addEventListener("click", () => openEditor(job));
    const detail = node("span", `Builder ${job.lane} · ${dateTime.format(job.start * 1_000)}${job.issues.length ? " · Needs review" : ""}`);
    row.append(button, detail);
    return row;
  }));
}

function render() {
  $("builder-boost").value = String(data.schedule.boost);
  fillSelect($("upgrade-category"), [["", "All categories"], ...Object.entries(typeLabel)]);
  const resources = [...new Set(data.view.options.map(item => item.resource))].sort();
  fillSelect($("upgrade-resource"), [["", "All resources"], ...resources.map(value => [value, value])]);
  renderCatalog();
  renderGrid();
  renderPlanned();
}

function openEditor(job) {
  if (pending) return;
  editing = job;
  const item = data.view.catalog[job.id];
  const [cost, seconds] = item.levels[job.level];
  $("upgrade-editor-title").textContent = `${item.name}${job.copy > 1 ? ` #${job.copy}` : ""} · Level ${job.level}`;
  $("upgrade-editor-duration").textContent = `${duration(Math.ceil(seconds * (100 - data.schedule.boost) / 100))} · ${num.format(Math.ceil(cost * (100 - data.schedule.boost) / 100))} ${item.resource}`;
  $("upgrade-editor-issues").textContent = (job.issues ?? []).join(" · ");
  fillSelect($("upgrade-builder"), Array.from({ length: Math.max(data.view.builders, job.lane) },
    (_, i) => [String(i + 1), `Builder ${i + 1}`]));
  $("upgrade-builder").value = String(job.lane);
  $("upgrade-start").value = new Date((job.start + zoneOffset) * 1_000).toISOString().slice(0, 16);
  $("upgrade-editor").showModal();
}

async function save(body) {
  if (pending) return;
  pending = true;
  const boostChanged = body.action === "save-timeline" && body.schedule.boost !== data.schedule.boost;
  message("Saving timeline…");
  try {
    const result = await request(body);
    data = result;
    const queued = result.job;
    if (queued) {
      const lastDay = page + Number($("timeline-range").value) * day;
      if (queued.start < page || queued.start >= lastDay) {
        page = Math.floor((queued.start + zoneOffset) / day) * day - zoneOffset;
      }
    }
    render();
    if (queued) {
      const card = [...$("timeline-grid").querySelectorAll("[data-job-key]")]
        .find(element => element.dataset.jobKey === keyOf(queued));
      card?.scrollIntoView({ block: "nearest", inline: "nearest" });
      message(`Added to Builder ${queued.lane} · ${dateTime.format(queued.start * 1_000)} Tbilisi time.`);
    } else {
      message(boostChanged ? "Builder Boost applied. Builder queues rescheduled." : "Timeline saved.");
    }
  } catch (error) {
    render();
    message(error.message, true);
  } finally {
    pending = false;
  }
}

function saveChanges(changes) {
  if (data) return save({ action: "save-timeline", schedule: { ...data.schedule, ...changes } });
}

function openQueue(upgrade) {
  if (pending) return;
  const builders = Math.min(data.view.builders, 6);
  if (!builders) {
    message("Your village export doesn’t contain a builder.", true);
    return;
  }
  queueSelection = upgrade;
  const { name } = data.view.catalog[upgrade.id];
  $("upgrade-queue-title").textContent = `${name} · Level ${upgrade.level}`;
  const options = Array.from({ length: builders }, (_, i) => [String(i + 1), `Builder ${i + 1}`]);
  fillSelect($("queue-builder"), [["", "Choose a builder"], ...options]);
  $("queue-builder").value = "";
  $("upgrade-queue").showModal();
}

function putJob(job) {
  const { id, copy, level, lane, start } = job;
  return saveChanges({ jobs: [...data.schedule.jobs.filter(item => keyOf(item) !== keyOf(job)), { id, copy, level, lane, start }] });
}

async function loadSeason() {
  try {
    const response = await fetch("/api/season");
    if (!response.ok) throw new Error();
    season = await response.json();
    const format = season.timed ? dateTime : calendarDate;
    $("season-dates").textContent = `${format.format(season.start)} – ${format.format(season.end)}`;
    $("season-source").textContent = season.timed ? `${season.source} · Tbilisi time` : season.source;
    $("season-source").href = season.link;
    $("season-source").hidden = false;
  } catch {
    $("season-dates").textContent = "Season dates unavailable.";
  }
}

export async function refreshTimeline(api, hasVillage) {
  request = api;
  const current = ++requestCount;
  if (!season) void loadSeason();
  if (!hasVillage) $("timeline-controls").hidden = true;
  $("timeline-hint").textContent = hasVillage
    ? "Click Schedule upgrade to choose a builder. The upgrade starts after that builder’s last job."
    : "Import a Home Village below to start planning.";
  if (!hasVillage || pending) return;
  try {
    const result = await api(undefined, "timeline");
    if (!result.view || current !== requestCount) return;
    data = result;
    render();
    $("timeline-controls").hidden = false;
  } catch (error) {
    message(error.message, true);
    $("timeline-controls").hidden = false;
  }
}

for (const id of ["upgrade-search", "upgrade-category", "upgrade-resource", "ready-upgrades"]) {
  $(id).addEventListener("input", () => { if (data) renderCatalog(); });
}
$("builder-boost").addEventListener("change", () => saveChanges({ boost: Number($("builder-boost").value) }));
$("timeline-range").addEventListener("change", () => { if (data) renderGrid(); });
$("timeline-jump").addEventListener("change", () => {
  const stamp = Date.parse(`${$("timeline-jump").value}T00:00:00+04:00`) / 1_000;
  if (!data || !Number.isFinite(stamp)) return;
  page = stamp;
  renderGrid();
});
for (const [id, direction] of [["timeline-prev", -1], ["timeline-today", 0], ["timeline-next", 1]]) {
  $(id).addEventListener("click", () => {
    if (!data) return;
    page = direction ? page + Number($("timeline-range").value) * day * direction : today();
    renderGrid();
  });
}
$("upgrade-queue-form").addEventListener("submit", event => {
  event.preventDefault();
  const lane = Number($("queue-builder").value);
  if (!lane || !queueSelection) return;
  $("upgrade-queue").close();
  void save({ action: "queue-upgrade", upgrade: { ...queueSelection, lane } });
});
$("cancel-queue").addEventListener("click", () => $("upgrade-queue").close());
$("upgrade-editor-form").addEventListener("submit", event => {
  event.preventDefault();
  const start = Date.parse(`${$("upgrade-start").value}+04:00`) / 1_000;
  if (!Number.isFinite(start)) return;
  $("upgrade-editor").close();
  putJob({ ...editing, lane: Number($("upgrade-builder").value), start });
});
$("cancel-upgrade").addEventListener("click", () => $("upgrade-editor").close());
$("remove-upgrade").addEventListener("click", () => {
  $("upgrade-editor").close();
  saveChanges({ jobs: data.schedule.jobs.filter(job => keyOf(job) !== keyOf(editing)) });
});
