/** Escape text from user scenarios and model responses for both web and offline reports. */
function esc(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
const percent = (n, d) => (d ? ((100 * n) / d).toFixed(1) + "%" : "N/A");
const names = (app, ids) =>
  ids.map((id) => esc(app.candidates[id].name)).join(", ");
const reasonLabel = (k) => k.replaceAll("_", " ");

/** Retain every tie in the submitted order and distinguish exclusions from missing evidence. */
function ranking(app, agent) {
  const tiers = agent ? agent.ranked_tiers : app.tiers;
  const rows = tiers.map((tier, i) => {
    const text = tier
      .map(
        (id) =>
          esc(app.candidates[id].name) +
          (agent
            ? ""
            : " (" + Math.round(app.candidates[id].mutual_score) + "%)"),
      )
      .join(", ");
    return `<div class="order ${i === 0 ? "winner" : ""}"><code>${i + 1}</code><span>${text}</span><span>${tier.length > 1 ? "Tie" : " "}</span></div>`;
  });
  if (!rows.length) rows.push("<p>No candidates ranked.</p>");
  if (agent) {
    for (const x of agent.excluded)
      rows.push(
        `<p><b>${names(app, [x.candidate_id])} · excluded</b> — ${esc(x.reason)}</p>`,
      );
    for (const x of agent.unconfirmed)
      rows.push(
        `<p><b>${names(app, [x.candidate_id])} · unconfirmed</b> — ${esc(x.missing_information)}</p>`,
      );
  } else {
    for (const person of Object.values(app.candidates)) {
      if (person.status === "eligible") continue;
      const explanation = person.exclusion_reasons
        .map(
          (r) =>
            (r.owner === "candidate"
              ? person.name + "’s"
              : r.owner === "viewer"
                ? "Viewer’s"
                : "Shared") +
            " " +
            reasonLabel(r.field) +
            " " +
            (r.kind === "missing" ? "is missing" : "requirement conflicts"),
        )
        .join(". ");
      rows.push(
        `<p><b>${esc(person.name)} · ${esc(person.status)}</b> — ${esc(explanation || "No comparable flexible answers in one or both directions")}.</p>`,
      );
    }
  }
  return rows.join("");
}

/** Explain the trial using the actual tier sets and strict pair counts from the runner. */
export function trialView(run, trial) {
  if (trial.status !== "valid")
    return `<p>${esc(trial.error || (trial.status === "failed" ? "Trial failed." : run.dry_run ? "No model request was made." : "Waiting for this trial’s response."))}</p>`;
  const { app } = run,
    { agent, metrics: m, mapping } = trial;
  const same = m.pair_counts.same_order,
    total = m.strict_pair_denominator,
    ties = m.pairs.length - total;
  const count = Object.keys(app.candidates).length;
  const explain = (text) =>
    esc(text).replace(/\bC\d+\b/g, (code) =>
      mapping[code] ? names(app, [mapping[code]]) + " (" + code + ")" : code,
    );
  const differences = m.eligibility_disagreements
    .map(
      (d) =>
        `<p><b>${names(app, [d.id])}</b> — agent considered this person ${d.agent}, Room Find marked them ${d.app}.</p>`,
    )
    .join("");
  const top =
    m.top_overlap === null
      ? "No comparison"
      : m.top_overlap
        ? names(app, m.top_intersection)
        : "No shared choice";
  const phrase =
    m.top_overlap === null
      ? "At least one side ranked nobody."
      : m.top_overlap
        ? "Both put " +
          names(app, m.top_intersection) +
          " in their first group."
        : "Their first groups have no names in common.";
  const pairLabel = {
    same_order: "Same order",
    reverse_order: "Opposite order",
    agent_only_tie: "Agent tied them",
    app_only_tie: "Room Find tied them",
    both_tie: "Both tied them",
  };
  return `<div class="rankings"><div><h2>AI agent</h2>${ranking(app, agent)}</div><div><h2>Room Find</h2>${ranking(app)}</div></div>
 <p class="muted">A shared rank means a tie. Percentages beside names are Room Find’s mutual compatibility scores.</p>
 <details><summary>Why the agent chose this ranking</summary>
 <p>These are the agent’s own words. Its explanation can differ from its submitted ranking. The scores use the submitted groups above.</p>
 <p><b>First choice</b>　${explain(agent.first_choice_reason)}</p><p><b>Hardest tradeoff</b>　${explain(agent.hardest_tradeoff)}</p>
 ${agent.assumptions.map((t) => "<p><b>Assumption</b>　" + explain(t) + "</p>").join("")}
 <p class="muted">Order shown to the agent · ${trial.presentation_order.map((c) => c + " " + names(app, [mapping[c]])).join(", ")}</p></details>
 <div class="metrics">
 <article><small>Top overlap</small><strong>${top}</strong>Top overlap means at least one candidate appears in both first-place groups. ${phrase} The agent ranked ${m.agent_top.length} first and Room Find ranked ${m.app_top.length} first.</article>
 <article><small>Pair agreement</small><strong>${percent(same, total)}</strong>${total ? "They put " + same + " of " + total + " comparable pairs in the same order." : "No pair had a strict order on both sides."} Only people ranked by both count. ${ties} tied pair${ties === 1 ? " was" : "s were"} skipped.</article>
 <article><small>Eligibility agreement</small><strong>${count - m.eligibility_disagreements.length} of ${count}</strong>This counts candidates given the same status by both sides, such as eligible, excluded or unconfirmed.</article>
 </div>${differences}
 <details><summary>Check the pair comparisons (${m.pairs.length})</summary>
 <p>For each pair, the two middle columns show who ranked higher.</p>
 <table><thead><tr><th>Pair</th><th>Agent</th><th>Room Find</th><th>Outcome</th></tr></thead><tbody>
 ${m.pairs.map((p) => `<tr><td>${names(app, [p.first, p.second])}</td>${[p.agent_order, p.app_order].map((v) => "<td>" + (v === 0 ? "Tie" : names(app, [v < 0 ? p.first : p.second])) + "</td>").join("")}<td>${pairLabel[p.kind]}</td></tr>`).join("")}</tbody></table></details>`;
}

/** Identify repeated disagreements without inferring why the model made a choice. */
function findings(run, metrics) {
  const issues = [];
  for (const [id, person] of Object.entries(run.app.candidates)) {
    const count = metrics.filter((m) =>
      m.eligibility_disagreements.some((d) => d.id === id),
    ).length;
    if (!count) continue;
    const rules = person.exclusion_reasons.map(
      (r) =>
        (r.owner === "candidate" ? person.name + "’s" : "the viewer’s") +
        " " +
        reasonLabel(r.field) +
        " requirement",
    );
    const detail = rules.length
      ? " Room Find flagged " + esc(rules.join(" and ")) + "."
      : " Room Find marked this candidate " + esc(person.status) + ".";
    issues.push(
      "<li>The agent and Room Find disagreed about " +
        esc(person.name) +
        "’s eligibility in " +
        count +
        " of " +
        metrics.length +
        " trials." +
        detail +
        "</li>",
    );
  }
  const picks = Object.keys(run.app.candidates)
    .map((id) => ({
      id,
      count: metrics.filter((m) => m.agent_top.includes(id)).length,
    }))
    .sort((a, b) => b.count - a.count);
  const leaders = picks.filter((p) => p.count === picks[0].count);
  const frequent = picks[0].count
    ? "The agent most often included " +
      names(
        run.app,
        leaders.map((p) => p.id),
      ) +
      " in its first group (" +
      picks[0].count +
      " of " +
      metrics.length +
      " trials)."
    : "The agent ranked no candidates.";
  const appChoice = run.app.tiers.length
    ? "Room Find’s first group was " + names(run.app, run.app.tiers[0]) + "."
    : "Room Find found no eligible matches.";
  return (
    "<p>" +
    appChoice +
    " " +
    frequent +
    "</p>" +
    (issues.length ? "<ul>" + issues.join("") + "</ul>" : "")
  );
}

/** Pool raw comparisons rather than giving equal weight to percentages with unequal denominators. */
export function scenarioReport(run, name, offline = false) {
  const valid = run.trials.filter((t) => t.status === "valid");
  const metrics = valid.map((t) => t.metrics);
  const available = metrics.filter((m) => m.top_overlap !== null);
  const overlap = available.filter((m) => m.top_overlap).length;
  const same = metrics.reduce((n, m) => n + m.pair_counts.same_order, 0);
  const total = metrics.reduce((n, m) => n + m.strict_pair_denominator, 0);
  const differences = metrics.reduce(
    (n, m) => n + m.eligibility_disagreements.length,
    0,
  );
  const decisions = valid.length * Object.keys(run.app.candidates).length;
  const skipped = metrics.reduce((n, m) => n + m.pairs.length, 0) - total;
  const withTies = metrics.filter((m) => m.agent_top.length > 1).length;
  const links =
    offline || run.running
      ? ""
      : `<div class="links"><button id="save" class="link">Download report</button><a class="link" href="/api/runs/${run.id}/evidence.zip?scenario=${run.scenario}">Evidence ZIP</a></div>`;
  return `<div class="bar"><h1>${run.running ? "Interim report" : "Scenario report"}</h1>${links}</div>
 <h2>${esc(name)}</h2>
 <p class="muted">${esc(run.model)} · Seed ${run.seed} · ${valid.length} of ${run.trials.length} valid · ${run.id}</p>
 ${
   valid.length
     ? `<p class="summary">${available.length ? "The top groups overlapped in " + overlap + " of " + available.length + " comparable trials." : "No trial had a top group on both sides."} ${total ? "The two rankings agreed on " + same + " of " + total + " strictly ordered pairs (" + percent(same, total) + ")." : "No pairs could be compared without breaking a tie."}</p>
 ${findings(run, metrics)}<p>Both sides agreed on ${decisions - differences} of ${decisions} eligibility decisions. The agent tied multiple candidates for first in ${withTies} of ${valid.length} valid trials. Larger first groups make overlap easier. Across the trials, ${skipped} tied comparisons were left out of pair agreement.</p>`
     : "<p>No validated responses are available yet. There are no agreement scores to report.</p>"
 }
 <table><thead><tr><th>Trial</th><th>Agent’s top group</th><th>Room Find’s top group</th><th>Pair agreement</th></tr></thead><tbody>
 ${run.trials.map((t) => (t.status === "valid" ? `<tr><td>${t.repeat}</td><td>${names(run.app, t.metrics.agent_top) || "None"}</td><td>${names(run.app, t.metrics.app_top) || "None"}</td><td>${percent(t.metrics.pair_counts.same_order, t.metrics.strict_pair_denominator)}</td></tr>` : `<tr><td>${t.repeat}</td><td colspan="3">${t.status}</td></tr>`)).join("")}</tbody></table>
 <p class="muted">These trials repeat the same fictional viewer and six candidates in shuffled order. They measure agreement with one AI model. They do not measure how real roommates would choose. Failed and pending trials are excluded from the calculations.</p>`;
}

/** Create a readable, offline HTML document with all profiles and trials for this scenario. */
export function saveReport(run, name, profileTable) {
  const body = document.createElement("div");
  body.innerHTML = scenarioReport(run, name, true);
  const intro = document.querySelector("#intro").cloneNode(true);
  body.append(intro);
  for (const candidate of run.inputs.candidates) {
    const template = document.querySelector("#profiles").cloneNode(true);
    template.querySelector(".profiles>div+div").innerHTML =
      "<h2>" + esc(candidate.name) + "</h2>" + profileTable(candidate.answers);
    body.append(template);
  }
  for (const t of run.trials) {
    body.insertAdjacentHTML(
      "beforeend",
      `<hr><h2>Trial ${t.repeat}</h2>${trialView(run, t)}`,
    );
  }
  body.querySelectorAll("details").forEach((d) => (d.open = true));
  const styles = Array.from(document.styleSheets)
    .flatMap((s) => Array.from(s.cssRules, (r) => r.cssText))
    .join("\n");
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Room Find · ${esc(name)}</title><style>${styles} #study{padding-top:32px} .profiles{margin:25px 0} table{break-inside:avoid}</style><main id="study"><small>Room Find · Blind agent evaluation</small><p>The agent ranks anonymized candidates on behalf of the viewer. Room Find ranks the same candidates using mutual compatibility. Each trial compares the two rankings.</p>${body.innerHTML}</main></html>`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([html], { type: "text/html;charset=utf-8" }),
  );
  a.download = "room-find-" + run.scenario + "-" + run.id + ".html";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
