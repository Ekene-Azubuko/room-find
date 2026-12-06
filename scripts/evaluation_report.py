"""Auditable Markdown reports from saved app results and simulated participant responses."""
import json
import re

from evaluation_core import ranking_stability, tier_positions


def cell(value):
    """Escape arbitrary response text for a Markdown table cell."""
    return str(value).replace("|", "\\|").replace("\n", "<br>").replace("\r", "")


def table(headers, rows):
    """Render a plain Markdown table suitable for pasting into Notion."""
    return "\n".join(["| " + " | ".join(map(cell, headers)) + " |",
                      "| " + " | ".join("---" for _ in headers) + " |",
                      *["| " + " | ".join(map(cell, row)) + " |" for row in rows]])


def number(value, scale=1):
    """Format scores for display without altering saved values or metric calculations."""
    return "N/A" if value is None else f"{value * scale:.6f}"


def rank_label(tiers, uid, fallback):
    """Show tier membership and identify ties explicitly instead of inventing strict ranks."""
    for index, tier in enumerate(tiers, 1):
        if uid in tier:
            return f"Tier {index}" + (" (tie)" if len(tier) > 1 else "")
    return fallback


def named_text(text, mapping, names):
    """Annotate neutral IDs with names while retaining the participant's original words."""
    return re.sub(r"\bC\d{2}\b", lambda match: f"{match[0]} ({names[mapping[match[0]]]})"
                  if match[0] in mapping else match[0], text)


def agent_reason(run, uid, names):
    """Quote a candidate-specific exclusion when given, otherwise disclose missing rationale."""
    for key, field in (("excluded", "reason"), ("unconfirmed", "missing_information")):
        for item in run["agent"][key]:
            if item["candidate_id"] == uid:
                owner = item.get("requirement_owner", "unspecified")
                return f"{key}; requirement owner: {owner}; field: {item.get('field', 'missing information')}; " + named_text(item[field], run["mapping"], names)
    return "Ranked by the agent; no candidate-specific eligibility explanation was requested or supplied."


def ordering_evidence(run, first, second, names):
    """Quote a statement naming both candidates or label the available general rationale."""
    codes = {uid: code for code, uid in run["mapping"].items()}
    statements = [run["agent"]["first_choice_reason"], run["agent"]["hardest_tradeoff"], *run["agent"]["assumptions"]]
    related = [text for text in statements if codes[first] in text and codes[second] in text]
    if related:
        return "Agent statement naming this pair: " + named_text(" / ".join(related), run["mapping"], names)
    return ("No explanation explicitly naming this pair was supplied. General tradeoff statement (not an inferred pair-specific reason): "
            + named_text(run["agent"]["hardest_tradeoff"], run["mapping"], names))


def distinguishing_fields(inputs, first, second):
    """Show the viewer and candidate questionnaire values that actually differ."""
    people = {str(person["id"]): person["answers"] for person in inputs["candidates"]}
    viewer, left, right = inputs["viewer"], people[first], people[second]
    rows = []
    for section in ("housing", "lifestyle"):
        for field in sorted(set(left[section]) | set(right[section])):
            a, b = left[section].get(field), right[section].get(field)
            if a != b:
                rows.append([f"{section}.{field}", json.dumps(viewer[section].get(field), ensure_ascii=False),
                             json.dumps(a, ensure_ascii=False), json.dumps(b, ensure_ascii=False)])
    return rows


def requirement_fields(inputs, uid):
    """Show both questionnaires' requirement flags and the corresponding stored answers."""
    candidate = next(person["answers"] for person in inputs["candidates"] if str(person["id"]) == uid)
    # Full housing values keep budget endpoints together; lifestyle rows keep own/preferred answers distinct.
    rows = [["housing", json.dumps(inputs["viewer"]["housing"]), json.dumps(candidate["housing"])]]
    for key in sorted(set(inputs["viewer"]["lifestyle"]) | set(candidate["lifestyle"])):
        viewer_value = inputs["viewer"]["lifestyle"].get(key, {})
        candidate_value = candidate["lifestyle"].get(key, {})
        if viewer_value.get("is_requirement") or candidate_value.get("is_requirement"):
            rows.append([key, json.dumps(viewer_value), json.dumps(candidate_value)])
    return rows


def write_report(directory, manifest):
    """Rebuild a report solely from checkpointed inputs and completed valid trials."""
    scenarios = {key: json.loads((directory / key / "scenario.json").read_text()) for key in manifest["scenarios"]}
    runs = {key: [] for key in scenarios}
    for entry in manifest["trials"]:
        run = json.loads((directory / entry["path"] / "result.json").read_text())
        runs[entry["scenario"]].append(run)
    all_runs = [run for group in runs.values() for run in group]
    valid = sum(run["status"] == "valid" for run in all_runs)
    failed = sum(run["status"] == "failed" for run in all_runs)
    planned = len(all_runs) - valid - failed
    lines = ["# Blind roommate-ranking evaluation", "", "## Method", "",
             f"Evidence source: **{'DRY RUN — real app scores, no model responses' if manifest['dry_run'] else 'LIVE MODEL requests; only validated responses enter metrics'}**.", "",
             "Candidate pool: Avery, Blake, Casey, Drew, Ellis, and Frankie. The stored baseline viewer and candidates come from "
             "`backend/tests/fixtures/matching_baseline.json`. Both the model and the real backend `match_candidates` service receive these same answers. "
             "No real user account or development database is accessed. Endpoint parity is covered separately by an isolated database integration test.", "",
             f"Requested model: `{manifest['model']}`. Repeats per viewer: {manifest['repeats']}. Master random seed: {manifest['seed']}. "
             f"Matcher commit: `{manifest['git_commit']}`; branch: `{manifest['git_branch']}`. "
             f"Valid runs: **{valid}**; failed runs: **{failed}**; planned/pending runs: **{planned}**.", "",
             "Commit alone may not identify a dirty working tree: `manifest.json` records source SHA-256 hashes and Git status. "
             "Each scenario stores the effective viewer, fixed candidate questionnaires, exact scores and diagnostics. "
             "Each trial records its seed, neutral-ID map, shuffled order, exact messages, raw attempts, validation errors, parsed answer and metrics. "
             "The SDK's automatic retries are disabled. A malformed answer gets one fresh stateless retry with the identical blind payload. "
             "Transport errors fail the trial; neither failures nor dry-run payloads count as participant evidence.", "",
             "Names, scenario labels, fixture descriptions, scores, formulas, and expected exclusions are absent from participant messages. "
             "Neutral IDs are reassigned and presentation is shuffled for every repeat using recorded seeds. No earlier response is sent back to the model.", "",
             "App score ties use an absolute tolerance of **1e-9 on unrounded 0–100 mutual scores**, with zero relative tolerance. "
             "Sorted scores within that tolerance of a tier's leader share the tier. ID order is preserved only as the backend's display order, not treated as a preference. "
             "Top-tier overlap means the two nonempty top tiers intersect; an empty top tier yields N/A. "
             "Pairwise agreement is same-order pairs / (same-order + reverse-order pairs), considering only candidates both sides rank. "
             "Agent-only, app-only and shared ties are counted separately, excluded from this denominator. Zero denominator means N/A. "
             "Summary pairwise counts pool valid repeats; they are descriptive, not independent statistical samples.", "",
             "## Scenario summary", ""]
    summary = []
    for key, scenario in scenarios.items():
        good = [run for run in runs[key] if run["status"] == "valid"]
        disagreements = sum(len(run["metrics"]["eligibility_disagreements"]) for run in good)
        overlap_runs = [run for run in good if run["metrics"]["top_overlap"] is not None]
        overlap = sum(run["metrics"]["top_overlap"] for run in overlap_runs)
        same = sum(run["metrics"]["pair_counts"]["same_order"] for run in good)
        denominator = sum(run["metrics"]["strict_pair_denominator"] for run in good)
        summary.append([key, json.dumps(scenario["overrides"]), f"{len(good)}/{len(runs[key])}",
                        f"{disagreements} candidate/run decisions" if good else "N/A",
                        f"{overlap}/{len(overlap_runs)} repeats" if overlap_runs else "N/A",
                        f"{same}/{denominator} ({same / denominator:.1%})" if denominator else "N/A (0 strict pairs)"])
    lines.append(table(["Viewer scenario", "Overrides", "Valid/planned", "Eligibility disagreements", "Top-tier overlap", "Pairwise agreement"], summary))
    cases = []
    for key, scenario in scenarios.items():
        app, inputs = scenario["app"], scenario["inputs"]
        names = {uid: person["name"] for uid, person in app["candidates"].items()}
        group = runs[key]
        good = [run for run in group if run["status"] == "valid"]
        lines.extend(["", f"## {key}", "", f"Effective viewer and all inputs: [{key}/scenario.json]({key}/scenario.json).", ""])
        rows = []
        for uid, person in app["candidates"].items():
            row = [person["name"], uid, rank_label(app["tiers"], uid, person["status"]),
                   number(person["viewer_to_candidate"]["score"], 100),
                   number(person["candidate_to_viewer"]["score"], 100), number(person["mutual_score"])]
            for run in group:
                if run["status"] != "valid":
                    row.append(run["status"])
                else:
                    agent = run["agent"]
                    fallback = "excluded" if any(item["candidate_id"] == uid for item in agent["excluded"]) else "unconfirmed"
                    row.append(rank_label(agent["ranked_tiers"], uid, fallback))
            rows.append(row)
        lines.append(table(["Candidate", "Fixture ID", "App tier/status", "Meets viewer (0–100)",
                            "Viewer meets theirs (0–100)", "Mutual (0–100)",
                            *[f"Agent repeat {run['repeat']}" for run in group]], rows))
        omitted = [[names[uid], person["status"], json.dumps(person["exclusion_reasons"])]
                   for uid, person in app["candidates"].items() if person["status"] != "eligible"]
        if omitted:
            lines.extend(["", "App exclusion diagnostics (owner=candidate means the reverse direction):", "",
                          table(["Candidate", "Status", "Assessment evidence"], omitted)])
        stability = ranking_stability([run["agent"] for run in good], list(names))
        lines.extend(["", "### Stability across valid repeats", ""])
        if not good:
            lines.append("N/A — no valid live responses. No agent preference is inferred from app scores.")
        else:
            lines.append(table(["Candidate", "Agent top-tier frequency"],
                               [[names[uid], f"{count}/{len(good)}"] for uid, count in stability["top_counts"].items()]))
            if len(good) < 2:
                lines.append("\nOnly one valid repeat: ranking stability cannot yet be assessed.")
            elif not stability["changing_pairs"]:
                lines.append("\nNo order change among pairs jointly ranked in at least two valid repeats. Eligibility changes are reported separately.")
            for pair in stability["changing_pairs"]:
                observations = ["not jointly ranked" if order is None else
                                "tied" if order == 0 else f"{names[pair['first']]} first" if order == -1 else
                                f"{names[pair['second']]} first" for order in pair["orders"]]
                observation = f"{names[pair['first']]} versus {names[pair['second']]}: " + "; ".join(observations)
                lines.append("\n" + observation)
                cases.append(("Unstable simulated choice", key, observation,
                              "Repeat-dependent choices suggest a human interview should ask which stated preference resolves this tradeoff."))
        for run in group:
            lines.extend(["", f"### Repeat {run['repeat']} — {run['status']}", "",
                          f"Audit files: [{run['path']}/result.json]({run['path']}/result.json); "
                          f"[blind payload]({run['path']}/payload.json). Seed: `{run['seed']}`.", ""])
            if run["status"] != "valid":
                lines.append(run.get("error", "Payload prepared; no model request made."))
                continue
            agent, metrics = run["agent"], run["metrics"]
            for title, field in (("First-choice reason", "first_choice_reason"), ("Hardest tradeoff", "hardest_tradeoff")):
                lines.append(f"**{title} (agent's words, IDs annotated):** {cell(named_text(agent[field], run['mapping'], names))}\n")
            lines.append("**Agent assumptions:** " + cell(named_text(json.dumps(agent["assumptions"], ensure_ascii=False), run["mapping"], names)))
            lines.extend(["", table(list(metrics["pair_counts"]), [list(metrics["pair_counts"].values())]), "",
                          f"Strict-pair denominator: **{metrics['strict_pair_denominator']}**. "
                          f"Top-tier intersection: {', '.join(names[uid] for uid in metrics['top_intersection']) or 'none'}."])
            for difference in metrics["eligibility_disagreements"]:
                uid = difference["id"]
                lines.extend(["", f"**Eligibility disagreement: {names[uid]}**", "",
                              table(["Agent evidence", "App evidence"], [[agent_reason(run, uid, names),
                                    f"{difference['app']}: {json.dumps(app['candidates'][uid]['exclusion_reasons'])}"]]), "",
                              table(["Field", "Viewer questionnaire", f"{names[uid]} questionnaire"], requirement_fields(inputs, uid))])
                cases.append(("Eligibility classification disagreement", key,
                              f"Repeat {run['repeat']}: agent={difference['agent']}, app={difference['app']} for {names[uid]}. " + agent_reason(run, uid, names),
                              "This is a disagreement about the stated questionnaire, not proof that either represents a real person's willingness to compromise."))
            for pair in metrics["pairs"]:
                if pair["kind"] in {"same_order", "both_tie"}:
                    continue
                first, second = pair["first"], pair["second"]
                lines.extend(["", f"**Pair comparison: {names[first]} versus {names[second]} — {pair['kind']}**", "",
                              table(["Agent's stated evidence", "App ordering evidence"], [[ordering_evidence(run, first, second, names),
                                    f"{names[first]}: {rank_label(app['tiers'], first, 'omitted')}; {names[second]}: {rank_label(app['tiers'], second, 'omitted')}; directional scores below."]]), "",
                              table(["Candidate", "Agent tier", "App tier", "Meets viewer (0–100)", "Viewer meets theirs (0–100)", "Mutual (0–100)"],
                                    [[names[uid], rank_label(agent["ranked_tiers"], uid, "omitted"), rank_label(app["tiers"], uid, "omitted"),
                                      number(app["candidates"][uid]["viewer_to_candidate"]["score"], 100),
                                      number(app["candidates"][uid]["candidate_to_viewer"]["score"], 100),
                                      number(app["candidates"][uid]["mutual_score"])] for uid in (first, second)]), "",
                              table(["Distinguishing field", "Viewer", names[first], names[second]], distinguishing_fields(inputs, first, second))])
                if pair["kind"] == "reverse_order":
                    cases.append(("Flexible ordering disagreement", key,
                                  f"Repeat {run['repeat']}: {names[first]} and {names[second]} have opposite strict orders. "
                                  "Recorded hardest tradeoff: " + named_text(agent["hardest_tradeoff"], run["mapping"], names),
                                  "Different flexible priorities are a possible explanation, not an established motive for this pair; ask humans which answers drove their choice."))
        if key == "competing_flexible_preferences":
            blake = next(uid for uid in names if names[uid] == "Blake")
            drew = next(uid for uid in names if names[uid] == "Drew")
            lines.extend(["", "### Requested comparison: Blake versus Drew", "",
                          "Observed app outcome: " + "; ".join(f"{names[uid]} {rank_label(app['tiers'], uid, app['candidates'][uid]['status'])}, "
                                                                   f"mutual {number(app['candidates'][uid]['mutual_score'])}" for uid in (blake, drew)) + ".",
                          "Agent outcomes: " + ("; ".join(f"repeat {run['repeat']}: Blake {rank_label(run['agent']['ranked_tiers'], blake, 'omitted')}, "
                                                            f"Drew {rank_label(run['agent']['ranked_tiers'], drew, 'omitted')}" for run in good) if good else "not observed") + ".", "",
                          table(["Distinguishing field", "Viewer", "Blake", "Drew"], distinguishing_fields(inputs, blake, drew))])
    lines.extend(["", "## Cases worth investigating", ""])
    selected = []
    for case in cases:
        if case[0] not in {item[0] for item in selected}:
            selected.append(case)
        if len(selected) == 3:
            break
    if not selected:
        lines.append("No model-supported disagreement or instability case was observed. "
                     + ("There are no valid live responses; dry-run tables establish only app behavior." if not valid else
                        "Agreement in these simulated trials is evidence about this model and prompt, not validation with human users."))
    for title, scenario, observation, interpretation in selected:
        lines.extend(["", f"### {title} — {scenario}", "", "**Observed:** " + cell(observation), "",
                      "**Interpretation to investigate:** " + interpretation])
    if selected and len(selected) < 2:
        lines.append("\nOnly one distinct investigation category is supported; no additional disagreement was manufactured.")
    lines.extend(["", "## Simulated user feedback", "",
                  (f"The {valid} valid simulated trials support only the descriptive agreement and stability counts above. "
                   "Model choices are not human preferences or a measure of recommendation quality. " if valid else
                   "No valid live model responses were collected, so these artifacts do not yet answer whether agents and Room Find agree. "),
                  "Ask human roommate seekers: **When you prefer a level-4 roommate, a June 15 move-in, and a nine-month stay, "
                  "would you contact Blake or Drew first, which questionnaire answers drive that decision, and which preferences would you compromise on?** "
                  "Separately verify whether they would honor the other person's stated pet and budget requirements.", ""])
    (directory / "report.md").write_text("\n".join(lines))
