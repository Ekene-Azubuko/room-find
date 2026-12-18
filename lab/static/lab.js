const $ = (selector) => document.querySelector(selector);
const {
  names,
  questions,
  profiles: defaults,
  flags,
  configured,
} = await fetch("api/config").then((r) => r.json());
const store = "room-find-lab:profiles:v1";
const work = $("#work"),
  side = $("aside"),
  error = $("#error");
const labels = {
  noise: "Noise",
  cleanliness: "Cleanliness",
  daytime_visitors: "Daytime visitors",
  smoking: "Smoking",
  pets: "Pets",
  sleep_schedule: "Sleep schedule",
  overnight_guests: "Overnight guests",
  guests: "Guests",
  roommate_dynamic: "Roommate dynamic",
  city: "City",
  neighborhood: "Neighborhood",
  move_in_date: "Move-in date",
  lease_months: "Lease (months)",
  budget: "Monthly budget",
};
const fields = Object.keys(labels).filter((k) => k !== "city");
const words = {
  1: "Very quiet",
  2: "Quiet on weeknights",
  3: "A little of both",
  4: "Sociable",
  5: "Lively",
  no_preference: "Any",
  non_smoker: "Non-smoker",
  outside_only: "Outside only",
  early: "Early riser",
  late: "Night owl",
  less_than_weekly: "Less than weekly",
  "1_2": "1–2 per week",
  "3_4": "3–4 per week",
  "5_7": "5–7 per week",
  friendly: "Friendly, with personal space",
};
let people = structuredClone(defaults),
  edit = 0,
  viewer = 0,
  row = 0,
  col = 2,
  mode = "Mutual",
  feature = "noise";
let data,
  run,
  result,
  selected,
  version = 0,
  busy = false,
  advanced = false;
const isAgent = () => location.pathname.endsWith("/agent/custom");
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const json = (v) => JSON.stringify(v, null, 2);
const fmt = (v, n = 2) => (v == null ? "–" : v.toFixed(n));
const pct = (v) => Math.round(v) + "%";
const name = (id) => names[id - 1];
const btn = (action, text, cls = "link", extra = "") =>
  `<button data-action="${action}" class="${cls}" ${extra}>${text}</button>`;
const option = (v, t, current) =>
  `<option value="${v ?? ""}" ${v === current ? "selected" : ""}>${esc(t)}</option>`;

/** Format stored choices without changing the matcher's column order. */
function display(k, v, numbered = false) {
  if (v == null) return "Missing";
  if (Array.isArray(v)) return v.map((x) => "$" + x).join("–");
  if (!questions[k]) return String(v);
  const text = words[v] || v[0].toUpperCase() + v.slice(1).replaceAll("_", " ");
  const level =
    k === "cleanliness"
      ? 5 - questions[k].own_answers.indexOf(v)
      : k === "noise"
        ? v
        : null;
  return numbered && level && v !== "no_preference"
    ? level + " · " + text
    : text;
}

/** Build one native select from the production schema. */
function choice(k, own) {
  const current =
    people[edit].lifestyle[k][own ? "own_answer" : "roommate_answer"];
  const options = [...questions[k][own ? "own_answers" : "roommate_answers"]];
  if (k === "cleanliness")
    options.splice(0, 5, ...options.slice(0, 5).reverse());
  return `<select data-key="${k}" data-field="${own ? "own_answer" : "roommate_answer"}" aria-label="${labels[k]} ${own ? "habit" : "preference"}" title="${questions[k][own ? "question" : "roommate_question"]}">${[...options, null].map((v) => option(v, display(k, v, true), current)).join("")}</select>`;
}

/** Render an editable lifestyle comparison or shared housing plan. */
function field(k) {
  const person = people[edit],
    life = person.lifestyle[k],
    h = person.housing;
  const required = life ? life.is_requirement : h[flags[k]];
  const disabled = life
    ? !life.roommate_answer || life.roommate_answer === "no_preference"
    : k === "budget"
      ? h.budget_min == null && h.budget_max == null
      : h[k] == null;
  const check =
    k === "city"
      ? "<span>Always</span>"
      : `<input aria-label="Require ${labels[k]}" type="checkbox" data-key="${k}" data-field="is_requirement" ${required ? "checked" : ""} ${disabled ? "disabled" : ""}>`;
  let controls;
  if (life) controls = choice(k, true) + choice(k, false);
  else
    controls = (k === "budget" ? ["budget_min", "budget_max"] : [k])
      .map((f) => {
        const type =
          f === "move_in_date"
            ? "date"
            : f.startsWith("budget") || f === "lease_months"
              ? "number"
              : "text";
        const label = labels[f] || f.replace("_", " ");
        return `<input aria-label="${label}" placeholder="${label}" data-key="${f}" type="${type}" value="${esc(h[f] ?? "")}" ${k !== "budget" ? 'style="grid-column:span 2"' : 'step="0.01"'}>`;
      })
      .join("");
  return `<div class="field"><b>${labels[k]}</b><div class="inputs">${controls}${check}</div></div>`;
}

/** Keep editor selection independent from the matrix and participant. */
function editor() {
  const keys = Object.keys(labels);
  side.innerHTML = `<div class="bar"><h1>Edit profiles</h1>${btn("reset", "Reset profile", "link", json(people[edit]) === json(defaults[edit]) ? "disabled" : "")}</div>
 <div class="names">${names.map((n, i) => btn("edit:" + i, n, i === edit ? "on" : "", 'aria-pressed="' + (i === edit) + '"')).join("")}</div>
 <div class="inputs heads"><span>Own habit</span><span>Wants in roommate</span><span>Required</span></div>
 ${keys.slice(0, 5).map(field).join("")}
 <p class="muted">Required answers must fully satisfy the rule. “Any” skips a preference.</p>
 <details id="advanced" ${advanced ? "open" : ""}><summary>More habits and housing</summary>
 ${keys.slice(5, 9).map(field).join("")}<hr><h2>Housing plans</h2>
 <p class="muted">Both people compare their plans. City must match. Leave a field blank for missing information.</p>
 ${keys.slice(9).map(field).join("")}</details>`;
  $("#advanced").ontoggle = (e) => (advanced = e.target.open);
}

/** Post only local data and bound the wait for a provider response. */
async function post(action, body) {
  const response = await fetch("api/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(55000),
  });
  const out = await response.json();
  if (!response.ok) throw Error(out.error);
  return out;
}

/** Invalidate pending requests before accepting a new edit or viewer. */
async function refresh(keepReport = false) {
  const ticket = ++version;
  if (!keepReport) {
    result = null;
    run = null;
  }
  data = null;
  busy = false;
  error.textContent = "";
  work.textContent = "Updating…";
  try {
    const answer = await post(isAgent() ? "prepare" : "matrix", {
      profiles: people,
      viewer,
    });
    if (ticket !== version) return;
    if (isAgent()) {
      run = answer;
      agentPage();
    } else {
      data = answer;
      matrix();
    }
  } catch (e) {
    if (ticket !== version) return;
    error.textContent = e.message;
    work.innerHTML = btn("refresh", "Retry");
  }
}

/** Store synthetic answers only in this browser. */
function changed(redraw = true) {
  try {
    localStorage.setItem(store, JSON.stringify(people));
  } catch {
    alert("Browser storage unavailable. Edits will last until reload.");
  }
  if (redraw) editor();
  refresh();
}

/** Update housing as typed without replacing the focused browser input. */
side.oninput = (e) => {
  const key = e.target.dataset.key;
  if (e.target.tagName !== "INPUT" || e.target.type === "checkbox") return;
  const h = people[edit].housing;
  const value = e.target.value.trim() || null;
  h[key] = key === "lease_months" && value ? Number(value) : value;
  const k = key.startsWith("budget") ? "budget" : key;
  if (flags[k]) {
    const check = side.querySelector('[type="checkbox"][data-key="' + k + '"]');
    check.disabled =
      k === "budget"
        ? h.budget_min == null && h.budget_max == null
        : value == null;
    if (check.disabled) {
      check.checked = false;
      h[flags[k]] = false;
    }
  }
  side.querySelector('[data-action="reset"]').disabled = false;
  changed(false);
};
side.onchange = (e) => {
  if (!e.target.dataset.field) return;
  const input = e.target,
    { key, field } = input.dataset,
    p = people[edit];
  const value = input.type === "checkbox" ? input.checked : input.value || null;
  if (questions[key]) {
    const a = p.lifestyle[key];
    a[field] = value;
    if (!a.roommate_answer || a.roommate_answer === "no_preference")
      a.is_requirement = false;
  } else p.housing[flags[key]] = value;
  const focus =
    '[data-key="' + key + '"]' + (field ? '[data-field="' + field + '"]' : "");
  changed();
  side.querySelector(focus)?.focus({ preventScroll: true });
};

/** Distinguish excluded, unconfirmed and unassessed cells from numeric zero. */
function cell(i, j) {
  if (i === j) return "·";
  const pair = data.rows[i][j + 1],
    d = pair.viewer_to_candidate;
  if (mode === "By preference") {
    const f = d.fields.find((x) => x.field === feature);
    return f.status === "missing" ? "?" : fmt(f.score);
  }
  if (mode === "Directional") {
    if (!d.requirements_passed)
      return d.fields.some((f) => f.status === "conflict") ? "×" : "?";
    return fmt(d.score);
  }
  return pair.status === "excluded"
    ? "×"
    : pair.status === "unconfirmed"
      ? "?"
      : pair.mutual_score == null
        ? "–"
        : fmt(pair.mutual_score / 100);
}

/** Render all pairwise values directly from the Python response. */
function matrix() {
  const raw = mode === "By preference";
  const title = raw ? "F" : mode === "Mutual" ? "M" : "D";
  work.innerHTML = `<div class="bar"><h1>Compatibility matrix</h1><code>5 × 5</code></div>
 <div class="tabs">${["Mutual", "Directional", "By preference"].map((t) => btn("mode:" + t, t, t === mode ? "active" : "", 'aria-pressed="' + (t === mode) + '"')).join("")}</div>
 <div class="legend">Rows · viewer　 /　 Columns · candidate
 ${raw ? '<select aria-label="Preference" id="feature">' + fields.map((k) => option(k, labels[k], feature)).join("") + "</select>" : ""}</div>
 <div class="grid"><code>${title}</code>${names.map((n, i) => `<code class="${i === col ? "mark" : ""}">${n}</code>`).join("")}
 ${names
   .map(
     (n, i) =>
       `<code class="row ${i === row ? "mark" : ""}">${n}</code>` +
       names
         .map((other, j) => {
           const v = cell(i, j);
           return btn(
             "pair:" + i + ":" + j,
             v,
             "cell " +
               (row === i && col === j
                 ? "on"
                 : row === i || col === j
                   ? "shade"
                   : ""),
             `aria-label="${n} to ${other} ${v}" ${i === j ? "disabled" : ""}`,
           );
         })
         .join(""),
   )
   .join("")}</div>
 <div class="legend"><span>${raw ? "Raw fit before exclusions · – Any" : "× Excluded · – No flexible score"} · ? Missing</span><span>· Self</span></div>
 <hr><div class="bar"><h2>${names[row]} ${mode === "Mutual" ? "↔" : "→"} ${names[col]}</h2>${btn("reverse", "Reverse direction")}</div>
 ${raw ? calculation() : breakdown()}`;
}

/** Compare desired and actual answers, including range endpoints. */
function values(k, i, j) {
  const a = people[i],
    b = people[j];
  if (questions[k])
    return [a.lifestyle[k].roommate_answer, b.lifestyle[k].own_answer];
  return [a, b].map((p) =>
    k === "budget"
      ? [p.housing.budget_min, p.housing.budget_max].includes(null)
        ? null
        : [p.housing.budget_min, p.housing.budget_max]
      : p.housing[k],
  );
}
const rules = {
  noise: "1 − level distance / 4",
  cleanliness: "1 − level distance / 4",
  roommate_dynamic: "1 − level distance / 2",
  daytime_visitors: "max(0, 1 − 0.25 × bands above limit)",
  overnight_guests: "max(0, 1 − 0.25 × bands above limit)",
  smoking:
    "Outside only accepts non-smokers and outside-only smokers. Otherwise exact.",
  budget: "max(0, 1 − gap in USD / 200)",
  move_in_date: "max(0, 1 − days apart / 28)",
  lease_months: "shorter lease / longer lease",
  neighborhood: "Same normalized neighborhood",
  city: "Both cities must be known and equal after normalization",
};

/** Explain failed requirements for either owner using the exact snapshot. */
function failures(pair, i, j) {
  return pair.exclusion_reasons
    .map((r) => {
      const [a, b] = r.owner === "candidate" ? [j, i] : [i, j],
        k = r.field;
      const [want, has] = values(k, a, b).map((v) => esc(display(k, v)));
      return `<p><b>${labels[k]} · ${r.kind}</b> — ${names[a]} requires ${want}. ${names[b]} reports ${has}. ${rules[k] || "Exact match"} (required fit 1).</p>`;
    })
    .join("");
}

/** Show one directional mean with the exact production inclusion mask. */
function comparison(direction, i, j) {
  const fields = [...direction.fields].sort(
    (a, b) =>
      Object.keys(labels).indexOf(a.field) -
      Object.keys(labels).indexOf(b.field),
  );
  return `<table><thead><tr><th>Feature</th><th>${names[i]} wants</th><th>${names[j]} has</th><th>Fit</th></tr></thead><tbody>${fields
    .map((f) => {
      const k = f.field;
      return `<tr><td>${btn("field:" + k + ":" + i + ":" + j, labels[k])}</td>${values(
        k,
        i,
        j,
      )
        .map((v) => "<td>" + esc(display(k, v)) + "</td>")
        .join(
          "",
        )}<td>${{ passed: "Pass", conflict: "Fail", missing: f.is_requirement ? "Required ?" : "?", no_preference: "–" }[f.status] || fmt(f.score)}</td></tr>`;
    })
    .join("")}</tbody></table><p class="muted">Flexible mean · ${
    direction.score == null
      ? "No comparable flexible answers"
      : fields
          .filter((f) => f.included_in_average)
          .map((f) => fmt(f.score, 3))
          .join(" + ")
          .replace(/^/, "(") +
        ") / " +
        direction.assessed_flexible_count +
        " ≈ " +
        fmt(direction.score, 3)
  }</p>`;
}

/** Explain mutual gating separately from the raw directional means. */
function breakdown() {
  const p = data.rows[row][col + 1],
    a = p.viewer_to_candidate,
    b = p.candidate_to_viewer;
  const equation =
    mode === "Mutual"
      ? p.mutual_score == null
        ? p.status === "unscored"
          ? "No flexible score"
          : p.status === "excluded"
            ? "Excluded"
            : "Unconfirmed"
        : `M<sub>${row + 1}${col + 1}</sub> = ${p.mutual_score === 0 ? "0 (zero direction)" : '<span class="frac">2ab<span>a + b</span></span> ≈ ' + fmt(p.mutual_score / 100, 3)}`
      : `D<sub>${row + 1}${col + 1}</sub> = ${cell(row, col)}`;
  return `<div class="math">${equation}</div><div class="legend">a = ${fmt(a.score, 3)} forward　 ·　 b = ${fmt(b.score, 3)} reverse</div>
 ${failures(p, row, col)}${comparison(a, row, col)}<details><summary>${names[col]} → ${names[row]} · reverse contributions</summary>${comparison(b, col, row)}</details>`;
}

/** Display the actual field slices, including skipped and unknown columns. */
function calculation() {
  const k = feature,
    v = data.vectors[k],
    actual = v.A[col];
  const f = data.rows[row][col + 1].viewer_to_candidate.fields.find(
    (f) => f.field === k,
  );
  const [want, has] = values(k, row, col).map((x) => esc(display(k, x, true)));
  const vector = (xs, n) =>
    '<div class="vector">' +
    xs
      .map(
        (x, i) =>
          `<span class="${actual[i] ? "on" : ""}" title="${esc(display(k, v.values[i]))}">${fmt(x, n)}</span>`,
      )
      .join("") +
    "</div>";
  return `<div class="math">F<sub>${row + 1}${col + 1}</sub> = p<sub>${row + 1}</sub> · a<sub>${col + 1}</sub> ${f.score == null ? "(masked)" : "= " + fmt(f.score)}</div>
 <div class="legend">${names[row]} prefers ${want} · P</div>${vector(v.P[row], 2)}
 <div class="legend">${names[col]} reports ${has} · A</div>${vector(actual, 0)}
 <p>${rules[k] || "Exact match"} · ${esc(f.status.replace("_", " "))}</p>
 <p class="muted">Columns · ${v.values.map((x) => esc(display(k, x))).join(" / ") || "No observed answers"}</p>${failures(data.rows[row][col + 1], row, col)}`;
}

/** Show the exact outbound request and keep imports distinct from live answers. */
function agentPage() {
  const p = people[viewer];
  const prefs = fields
    .filter(
      (k) =>
        values(k, viewer, viewer)[0] != null &&
        values(k, viewer, viewer)[0] !== "no_preference",
    )
    .map(
      (k) =>
        labels[k] +
        " · " +
        esc(display(k, values(k, viewer, viewer)[0])) +
        (p.lifestyle[k]?.is_requirement || p.housing[flags[k]]
          ? " (required)"
          : ""),
    );
  work.innerHTML = `<div class="tabs"><a class="link" href="agent">Evaluation script</a><b>Edited profiles</b></div><div class="bar"><h1>Blind agent test</h1><code>Blind input</code></div>
 <div class="actions">Viewer<select id="viewer" aria-label="Viewer">${names.map((n, i) => option(i, n, viewer)).join("")}</select>

 ${btn("live", "Run agent test", "primary", configured ? "" : "disabled")}</div>
 <small>${names[viewer]}’s preferences</small><p>${prefs.join("　/　") || "No specific answers"}</p>
 <p class="muted">Candidates in test order · ${run.order.map((c) => name(run.mapping[c])).join(", ")}</p>
 <details><summary>Preview blind input</summary><code>Run ${run.run_id}</code><pre>${esc(json(run.payload))}</pre>${btn("refresh", "New shuffle")}</details>
 <details><summary>Use an external agent’s response</summary><p>Use the current blind message and JSON schema above. Paste the response object including run_id and reasons.</p>
 <textarea aria-label="Agent JSON" placeholder="Paste JSON"></textarea>${btn("import", "Compare response", "primary")}</details>
 <hr><div id="report"></div>

 ${configured ? "<p>Run agent test sends the preview to " + esc(run.payload.model) + " and may incur charges.</p>" : '<p class="muted">Live testing is off. Set LAB_OPENAI_API_KEY and LAB_OPENAI_MODEL in lab/.env and recreate the lab to enable Run agent test.</p>'}`;
  if (result) showReport();
}

/** Run only after a deliberate click. Discard late replies to superseded inputs. */
async function execute(action) {
  if (busy) return;
  const ticket = ++version;
  const body = { profiles: people, viewer, run_id: run.run_id, seed: run.seed };
  busy = true;
  result = null;
  error.textContent = "";
  $("#report").textContent =
    action === "live"
      ? "Waiting for agent · timeout 45 seconds…"
      : "Comparing decisions…";
  const buttons = work.querySelectorAll(
    '[data-action="live"],[data-action="import"]',
  );
  buttons.forEach((b) => (b.disabled = true));
  try {
    if (action === "import") body.answer = JSON.parse($("textarea").value);
    const answer = await post(action, body);
    if (ticket !== version) return;
    if (answer.run_id !== run.run_id) throw Error("Mismatched run.");
    result = answer;
    selected =
      answer.metrics.agent_top[0] ||
      answer.metrics.app_top[0] ||
      answer.mapping[answer.order[0]];
    showReport();
  } catch (e) {
    if (ticket !== version) return;
    error.textContent =
      e.name === "TimeoutError"
        ? "Request timed out."
        : e instanceof SyntaxError
          ? "Paste a valid JSON response."
          : e.message;
    $("#report").innerHTML = btn(
      action,
      "Retry " + (action === "live" ? "agent test" : action),
    );
  } finally {
    if (ticket === version) {
      busy = false;
      buttons.forEach((b) => (b.disabled = false));
    }
  }
}

/** Lay out ordinal tiers, retaining unranked participants and shared ranks. */
function ranking(tiers, agent) {
  const ids = tiers.flat();
  const rows = ids.concat(
    Object.keys(result.app.candidates).filter((id) => !ids.includes(id)),
  );
  const ranks = {};
  tiers.forEach((tier, i) =>
    tier.forEach((id) => (ranks[id] = i + 1 + (tier.length > 1 ? "=" : ""))),
  );
  const html = rows
    .map((id) => {
      const item = result.app.candidates[id];
      const unknown = agent
        ? result.agent.unconfirmed.some((c) => c.candidate_id === id)
        : item.status === "unconfirmed";
      const tag = ranks[id]
        ? agent
          ? ""
          : pct(item.mutual_score)
        : unknown
          ? "?"
          : !agent && item.status === "unscored"
            ? "–"
            : "Out";
      return btn(
        "pick:" + id,
        `<code>${ranks[id] || "×"}</code> ${name(id)}<span>${tag}</span>`,
        "rank " + (selected === id ? "active" : ""),
        'aria-pressed="' + (selected === id) + '"',
      );
    })
    .join("");
  return { rows, html };
}

/** Connect the same candidate across the two lists and show the supplied rationale. */
function showReport() {
  const { metrics: m, agent, app, mode, mapping, response } = result;
  const left = ranking(agent.ranked_tiers, true),
    right = ranking(app.tiers, false);
  const links = left.rows.map((id, i) => {
    const y = 27 + 54 * i,
      z = 27 + 54 * right.rows.indexOf(id);
    return `<path d="M0 ${y} C45 ${y} 55 ${z} 100 ${z}" fill="none" stroke="${id === selected ? "#191919" : "#bbb"}" stroke-width="${id === selected ? 1.7 : 1}" vector-effect="non-scaling-stroke"/>`;
  });
  const top = (ids) =>
    ids.length ? ids.map(name).join(" = ") : "no eligible candidates";
  const item = app.candidates[selected],
    code = Object.keys(mapping).find((k) => mapping[k] === selected);
  const human = (s) =>
    esc(s).replace(/\bC0[1-4]\b/g, (id) => name(mapping[id]));
  const excluded = agent.excluded.find((c) => c.candidate_id === selected);
  const unknown = agent.unconfirmed.find((c) => c.candidate_id === selected);
  const rationale = excluded?.reason || unknown?.missing_information;
  const included = item.viewer_to_candidate.fields.filter(
    (f) => f.included_in_average && f.score < 1,
  );
  const changes = included.map((f) => {
    const [want, has] = values(f.field, viewer, selected - 1);
    return (
      labels[f.field] +
      " · " +
      esc(display(f.field, want)) +
      " vs " +
      esc(display(f.field, has)) +
      " (" +
      fmt(f.score) +
      ")"
    );
  });
  $("#report").innerHTML =
    `<div class="bar"><h2>Test report</h2><code>${{ live: "Live agent", import: "Imported response" }[mode]}</code></div>
 <p>Agent chose ${top(m.agent_top)}. Room Find chose ${top(m.app_top)}.</p>
 <p class="muted">Eligibility agreement ${m.eligibility_agreement}/4　·　${m.shared ? "Same rank " + m.same_rank + "/" + m.shared + " shared matches" : "No shared matches · same rank N/A"}</p>
 <div class="ranking"><small>Agent ranking</small><span></span><small>Room Find</small>
 <div>${left.html}</div><svg viewBox="0 0 100 216" preserveAspectRatio="none" aria-hidden="true">${links.join("")}</svg><div>${right.html}</div></div>
 <div class="bar"><b>${name(selected)}</b>${btn("inspect", "Inspect matrix")}</div>
 <p><b>Agent</b>　${human(response.reasons[code])} ${rationale && rationale !== response.reasons[code] ? human(rationale) : ""}</p>
 <p><b>Room Find</b>　${item.mutual_score == null ? item.status : pct(item.mutual_score) + " mutual fit."}</p>${failures(item, viewer, selected - 1)}${changes.length ? "<p class=muted>" + changes.join(" / ") + "</p>" : ""}
 <details><summary>First choice and tradeoffs</summary>${[agent.first_choice_reason, agent.hardest_tradeoff, ...agent.assumptions].map((t) => "<p>" + human(t) + "</p>").join("")}</details>
 <div class="bar">${btn("download", "Download JSON report")}<code>${result.run_id}</code></div>`;
}

/** Keep a completed report available after inspecting the corresponding matrix. */
function navigate(path) {
  if (path) history.pushState({}, "", path);
  document
    .querySelectorAll("nav a")
    .forEach((a) =>
      a.classList.toggle(
        "active",
        a.pathname === location.pathname ||
          (a.pathname.endsWith("/agent") && isAgent()),
      ),
    );
  if (isAgent() && result && !busy) {
    ++version;
    agentPage();
    return;
  }
  refresh(!isAgent() && Boolean(result));
}

document.onclick = (e) => {
  const link = e.target.closest("nav a");
  if (link?.pathname.endsWith("/agent")) return;
  if (link && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    navigate(link.pathname);
    return;
  }
  const b = e.target.closest("[data-action]");
  if (!b) return;
  const [action, a, c, d] = b.dataset.action.split(":");
  switch (action) {
    case "edit":
      edit = +a;
      editor();
      break;
    case "reset":
      people[edit] = structuredClone(defaults[edit]);
      changed();
      break;
    case "mode":
      mode = a;
      matrix();
      break;
    case "pair":
      row = +a;
      col = +c;
      matrix();
      break;
    case "reverse":
      [row, col] = [col, row];
      matrix();
      break;
    case "field":
      feature = a;
      row = +c;
      col = +d;
      mode = "By preference";
      matrix();
      break;
    case "refresh":
      refresh();
      break;
    case "pick":
      selected = a;
      showReport();
      break;
    case "inspect":
      row = viewer;
      col = selected - 1;
      mode = "Mutual";
      navigate(new URL("matrix", document.baseURI).pathname);
      work.scrollIntoView();
      break;
    case "download": {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob([json(result)], { type: "application/json" }),
      );
      link.download =
        "room-find-" + result.mode + "-" + result.run_id + ".json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      break;
    }
    default:
      execute(action);
      return;
  }
  const next = document.querySelector(
    '[data-action="' + b.dataset.action + '"]',
  );
  if (next && e.detail === 0) next.focus();
};
work.onchange = (e) => {
  if (e.target.id === "feature") {
    feature = e.target.value;
    matrix();
    $("#feature").focus();
  }
  if (e.target.id === "viewer") {
    viewer = +e.target.value;
    refresh();
  }
};
window.onpopstate = () => navigate();
/** Restore local edits and discard any report computed for a previous profile set. */
function restore() {
  try {
    people =
      JSON.parse(localStorage.getItem(store)) || structuredClone(defaults);
    editor();
  } catch {
    people = structuredClone(defaults);
    editor();
  }
  result = null;
  navigate();
}
window.onstorage = (e) => {
  if (e.key === store || e.key === null) restore();
};
restore();
