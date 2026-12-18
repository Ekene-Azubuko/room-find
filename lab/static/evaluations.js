import { trialView, scenarioReport, saveReport } from "./report.js";
const $ = (selector) => document.querySelector(selector);
const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const descriptions = {
  baseline:
    "The viewer wants quiet weeknights and up to one or two nights of overnight guests per week. All stated preferences are flexible.",
  different_noise_preference:
    "The viewer still prefers quiet evenings personally, but now wants a more sociable roommate. Only their desired noise level changes.",
  viewer_with_pet:
    "The viewer now has a pet. Check whether candidates who require a pet-free home are ruled out.",
  firm_budget:
    "The viewer’s $1,200–$1,500 monthly budget becomes a must-have. A candidate’s range must overlap it.",
  competing_flexible_preferences:
    "The viewer wants a more sociable roommate, a June 15 move-in and a nine-month lease. These three preferences remain flexible.",
};
const labels = {
  noise: "Noise",
  cleanliness: "Cleanliness",
  sleep_schedule: "Sleep schedule",
  pets: "Pets",
  smoking: "Smoking",
  roommate_dynamic: "Home life",
  daytime_visitors: "Day visitors",
  overnight_guests: "Overnight guests",
  guests: "General guests",
};
const housing = {
  city: "City",
  neighborhood: "Neighborhood",
  budget: "Monthly rent",
  move_in_date: "Move-in",
  lease_months: "Lease",
};
const words = {
  1: "Very quiet",
  2: "Quiet",
  3: "A little of both",
  4: "Sociable",
  5: "Lively",
  early: "Early riser",
  late: "Night owl",
  flexible: "Flexible",
  non_smoker: "Non-smoker",
  outside_only: "Outside only",
  smoker: "Smoker",
  no_pets: "No pets",
  has_pets: "Has pets",
  friendly: "Friendly",
  close_friends: "Close friends",
  no_preference: "Any",
  less_than_weekly: "Less than weekly",
  moderately_tidy: "Moderately tidy",
  mostly_relaxed: "Mostly relaxed",
  very_tidy: "Very tidy",
};
const option = (id, text, selected) =>
  `<option value="${esc(id)}" ${id === selected ? "selected" : ""}>${esc(text)}</option>`;
const tab = (action, key, label, active) =>
  `<button data-${action}="${key}" aria-pressed="${active}" class="${active ? "active" : ""}">${esc(label)}</button>`;
let catalog,
  key,
  run,
  index = 0,
  trial = 0,
  revision = 0,
  timer,
  busy = false,
  settings;
const current = () => catalog.scenarios[key];
const inputs = () =>
  run?.inputs || { viewer: current().viewer, candidates: catalog.candidates };
const flag = (k) => catalog.flags[k] || "city_is_requirement";

/** Fetch lab data without sending a request to the model during browsing. */
async function api(path, body) {
  const response = await fetch(
    "api/" + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Unable to load the evaluation.");
  return data;
}

/** Present the original answer bands with the correct weekly units. */
function answer(k, v) {
  if (v == null) return "Not answered";
  if (["1_2", "3_4", "5_7"].includes(v))
    return (
      v.replace("_", "–") +
      (k === "daytime_visitors" ? " days/week" : " nights/week")
    );
  return words[v] || v[0].toUpperCase() + v.slice(1).replaceAll("_", " ");
}

/** Format date-only and money values without shifting time zones. */
function plan(k, h) {
  if (k === "budget") {
    if (h.budget_min == null || h.budget_max == null) return "Incomplete range";
    return [h.budget_min, h.budget_max]
      .map((v) => "$" + Number(v).toLocaleString("en-US"))
      .join("–");
  }
  if (h[k] == null) return "Not answered";
  if (k === "lease_months") return h[k] + " months";
  if (k === "move_in_date")
    return new Date(h[k] + "T12:00:00").toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  return esc(h[k]);
}

/** Show a person's answers, roommate requirements and changes relative to baseline. */
function profile(person, viewer) {
  const base = catalog.scenarios.baseline.viewer;
  const required = (on) => (on ? " <b>Required</b>" : "");
  const rows = Object.entries(labels)
    .map(([k, title]) => {
      const row = person.lifestyle[k] || {},
        original = base.lifestyle[k] || {};
      const changed =
        viewer &&
        ["own_answer", "roommate_answer", "is_requirement"].some(
          (f) => (row[f] ?? null) !== (original[f] ?? null),
        );
      return `<tr class="${changed ? "changed" : ""}"><td>${title}</td><td>${answer(k, row.own_answer)}</td><td>${answer(k, row.roommate_answer)}${required(row.is_requirement)}</td></tr>`;
    })
    .join("");
  const plans = Object.entries(housing)
    .map(([k, title]) => {
      const h = person.housing,
        r = h[flag(k)] || k === "city";
      const changed =
        viewer &&
        (plan(k, h) !== plan(k, base.housing) ||
          h[flag(k)] !== base.housing[flag(k)]);
      return `<tr class="${changed ? "changed" : ""}"><td>${title}</td><td>${plan(k, h)}</td><td>${r ? "<b>Required</b>" : "Flexible"}</td></tr>`;
    })
    .join("");
  return `<table><thead><tr><th>Lifestyle</th><th>Own habit</th><th>Wants in roommate</th></tr></thead><tbody>${rows}<tr class="group"><td>Housing</td><td>Plan</td><td>Priority</td></tr>${plans}</tbody></table>`;
}

/** Compare the viewer with any of the six fixed candidates. */
function profiles() {
  const { viewer, candidates } = inputs();
  const candidate = candidates[index];
  $("#profiles").innerHTML = `<div class="profiles">
 <div><div class="bar profile-head"><h2>The viewer</h2><small>Played by AI</small></div>${profile(viewer, true)}</div>
 <div><div class="bar profile-head"><h2>Candidate ${index + 1} of ${candidates.length}</h2>
 <div class="bar"><button data-step="-1" aria-label="Previous candidate">←</button>
 <select id="candidate" aria-label="Candidate">${candidates.map((c, i) => option(i, c.name, index)).join("")}</select>
 <button data-step="1" aria-label="Next candidate">→</button></div></div>${profile(candidate.answers, false)}</div>
 </div><p class="muted">“Any” means no preference. “Not answered” means the information is missing. ${key === "baseline" ? "" : "Shaded viewer rows differ from Baseline."}</p>`;
}

/** Display a single scenario and its own saved runs. */
function scenario() {
  $("#scenarios").innerHTML = Object.entries(catalog.scenarios)
    .map(([id, s]) => tab("scenario", id, s.name, key === id))
    .join("");
  const s = current();
  $("#intro").innerHTML =
    `<small>${s.builtin ? "Built-in scenario · read only" : "Your scenario · saved copy"}</small><p>${descriptions[key] || esc(s.name) + " uses a custom viewer and the same six candidates."}</p>`;
  $("#past").hidden = !s.runs.length;
  $("#history").innerHTML = s.runs
    .map((id) =>
      option(
        id,
        id.replace(
          /^(....)(..)(..)T(..)(..)(..)Z-/,
          "$1-$2-$3 $4:$5:$6 UTC · ",
        ),
        run?.id,
      ),
    )
    .join("");
  profiles();
  controls();
}

/** Show the price-sensitive settings without asking for the configured model again. */
function controls() {
  const n = settings.repeats;
  $("#settings").textContent = [
    settings.model || "Set model",
    "Seed " + settings.seed,
    "Run settings",
  ].join(" · ");
  $("#cost").textContent = catalog.active
    ? "An evaluation is running."
    : catalog.has_key
      ? "Paid OpenAI calls · up to " + 2 * n + " with retries"
      : "Configure the OpenAI key in lab/.env to run new trials.";
  $("#start").textContent = "Run " + n + (n === 1 ? " trial" : " trials");
  $("#start").disabled =
    busy || !!catalog.active || !catalog.has_key || !settings.model;
}

/** Show actual decisions before the trial metrics and aggregate report. */
function results() {
  $("#status").textContent = "";
  $("#trials").innerHTML = "";
  $("#outcome").innerHTML = "";
  $("#report").innerHTML = "";
  if (!run) {
    $("#status").textContent =
      "No trials yet. Run this scenario to compare the agent’s choices with Room Find.";
    return;
  }
  const valid = run.trials.filter((t) => t.status === "valid").length;
  const pending = run.trials.filter((t) => t.status === "pending").length;
  const state = run.dry_run
    ? "Dry run"
    : run.running
      ? "Running"
      : pending
        ? "Interrupted"
        : "Complete";
  $("#status").textContent = [
    current().name,
    state,
    run.model,
    "Seed " + run.seed,
    valid + " of " + run.trials.length + " valid",
    "Each trial shuffles the same six profiles.",
  ].join(" · ");
  if (run.can_resume && pending && !catalog.active && catalog.has_key)
    $("#status").insertAdjacentHTML(
      "beforeend",
      ' <button id="resume">Resume</button>',
    );
  $("#trials").innerHTML = run.trials
    .map((t, i) => tab("trial", i, "Trial " + t.repeat, i === trial))
    .join("");
  $("#outcome").innerHTML = trialView(run, run.trials[trial]);
  $("#report").innerHTML = scenarioReport(run, current().name);
}

/** Ignore old requests after a selection change, including polling replies. */
async function load(requested, id, reset = true) {
  const ticket = ++revision;
  clearTimeout(timer);
  if (reset) {
    trial = 0;
    $("#start").disabled = true;
    $("#error").textContent = "";
    $("#outcome").innerHTML = "";
    $("#report").innerHTML = "";
    $("#trials").innerHTML = "";
    $("#status").textContent = "Loading…";
  }
  try {
    const latest = await api("runs");
    if (ticket !== revision) return;
    const target = Object.hasOwn(latest.scenarios, requested)
      ? requested
      : "baseline";
    const saved = latest.scenarios[target].runs;
    const uid = saved.includes(id) ? id : saved[0];
    const result = uid
      ? await api("runs/" + uid + "?scenario=" + target)
      : null;
    if (ticket !== revision) return;
    const redraw = reset || (run?.id ?? null) !== (uid ?? null);
    catalog = latest;
    key = target;
    run = result;
    if (!settings)
      settings = {
        model: catalog.model,
        repeats: 3,
        seed: 42,
        max_completion_tokens: 4096,
      };
    window.history.replaceState(null, "", location.pathname + "#" + key);
    if (redraw) scenario();
    else controls();
    if (
      redraw ||
      result?.running ||
      !$("#report").innerHTML ||
      !$("#status").textContent.startsWith("Complete")
    )
      results();
    if (catalog.active || run?.running)
      timer = setTimeout(() => load(key, run?.id, false), 1500);
  } catch (e) {
    $("#error").textContent = e.message;
    $("#status").textContent = "Unable to load results. Reload to retry.";
  }
}

/** Create an editable copy in a dialog, leaving the source untouched. */
function newScenario() {
  const source = current().viewer;
  $("#copy").reset();
  $("#copy [role=alert]").textContent = "";
  $("#source").textContent =
    "Start with " +
    current().name +
    ". Change the fictional viewer below. The six candidates stay fixed.";
  $("#habits").innerHTML =
    '<div class="entry muted"><span></span><span>Own habit</span><span>Wants</span><span>Required</span></div>' +
    Object.entries(labels)
      .map(([k, title]) => {
        const row = source.lifestyle[k] || {};
        const select = (field, options) =>
          `<select name="${k}.${field}" aria-label="${title} ${field === "own_answer" ? "habit" : "preference"}">${[null, ...options].map((v) => option(v ?? "", answer(k, v), row[field] ?? "")).join("")}</select>`;
        return `<div class="entry"><span>${title}</span>${select("own_answer", catalog.questions[k].own_answers)}${select("roommate_answer", catalog.questions[k].roommate_answers)}<input type="checkbox" name="${k}.required" aria-label="Require ${title}" ${row.is_requirement ? "checked" : ""}></div>`;
      })
      .join("");
  const h = source.housing;
  $("#plans").innerHTML = Object.entries(housing)
    .map(([k, title]) => {
      const inputs = (k === "budget" ? ["budget_min", "budget_max"] : [k])
        .map((f) => {
          const type =
            f === "move_in_date"
              ? "date"
              : f === "lease_months" || k === "budget"
                ? "number"
                : "text";
          return `<input class="${k === "budget" ? "" : "wide"}" name="${f}" aria-label="${f.replaceAll("_", " ")}" type="${type}" value="${esc(h[f] ?? "")}" ${k === "budget" ? 'step=".01" min="0" placeholder="' + (f === "budget_min" ? "Minimum" : "Maximum") + '"' : ""} ${k === "lease_months" ? 'min="1"' : ""}>`;
        })
        .join("");
      return `<div class="entry"><span>${title}</span>${inputs}${k === "city" ? "<span>Required</span>" : `<input type="checkbox" aria-label="Require ${title}" name="${flag(k)}" ${h[flag(k)] ? "checked" : ""}>`}</div>`;
    })
    .join("");
  syncFlags();
  $("#new").showModal();
}

/** Prevent a missing preference or “Any” from becoming a requirement. */
function syncFlags() {
  const f = $("#copy").elements;
  for (const k of Object.keys(labels)) {
    const check = f[k + ".required"],
      value = f[k + ".roommate_answer"].value;
    check.disabled = !value || value === "no_preference";
    if (check.disabled) check.checked = false;
  }
}
$("#copy").onchange = syncFlags;
$("#copy").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target.elements,
    h = { city_is_requirement: false },
    lifestyle = {};
  for (const k of Object.keys(labels))
    lifestyle[k] = {
      own_answer: f[k + ".own_answer"].value || null,
      roommate_answer: f[k + ".roommate_answer"].value || null,
      is_requirement: f[k + ".required"].checked,
    };
  for (const k of [
    "city",
    "neighborhood",
    "budget_min",
    "budget_max",
    "move_in_date",
    "lease_months",
  ])
    h[k] = f[k].value.trim() || null;
  if (h.lease_months) h.lease_months = Number(h.lease_months);
  for (const k of Object.values(catalog.flags)) h[k] = f[k].checked;
  try {
    const created = await api("scenarios", {
      name: f.title.value,
      viewer: { housing: h, lifestyle },
    });
    $("#new").close();
    await load(created.id);
  } catch (e) {
    $("#copy [role=alert]").textContent = e.message;
  }
};

/** Only a confirmed action may request paid evaluations. */
async function start(resume) {
  if (busy || catalog.active) return;
  if (
    !confirm(
      (resume
        ? "Resume pending trials for "
        : "Run " + settings.repeats + " trial(s) for ") +
        current().name +
        "? This uses your paid OpenAI account.",
    )
  )
    return;
  busy = true;
  controls();
  const target = key;
  try {
    const response = await api(
      "runs",
      resume
        ? { confirm: true, resume: run.id }
        : { confirm: true, scenario: key, ...settings },
    );
    if (key === target) await load(target, response.id);
  } catch (e) {
    $("#error").textContent = e.message;
  } finally {
    busy = false;
    controls();
  }
}
$("#settings").onclick = () => {
  for (const [k, v] of Object.entries(settings))
    $("#config").elements[k].value = v;
  $("#options").showModal();
};
$("#config").onsubmit = (e) => {
  e.preventDefault();
  const f = e.target.elements;
  settings = {
    model: f.model.value.trim(),
    repeats: +f.repeats.value,
    seed: +f.seed.value,
    max_completion_tokens: +f.max_completion_tokens.value,
  };
  $("#options").close();
  controls();
};
$("#history").onchange = (e) => load(key, e.target.value);
document.onchange = (e) => {
  if (e.target.id === "candidate") {
    index = +e.target.value;
    profiles();
    $("#candidate").focus();
  }
};
document.onclick = (e) => {
  const { scenario, step, trial: choice, close } = e.target.dataset;
  if (close !== undefined) e.target.closest("dialog").close();
  if (!catalog) return;
  if (scenario) load(scenario);
  if (step) {
    index = (index + Number(step) + 6) % 6;
    profiles();
    $('[data-step="' + step + '"]').focus();
  }
  if (choice !== undefined) {
    trial = +choice;
    results();
    $('[data-trial="' + choice + '"]').focus();
  }
  switch (e.target.id) {
    case "create":
      newScenario();
      break;
    case "start":
      start(false);
      break;
    case "resume":
      start(true);
      break;
    case "save":
      saveReport(run, current().name, profile);
      break;
  }
};
load(location.hash.slice(1));
