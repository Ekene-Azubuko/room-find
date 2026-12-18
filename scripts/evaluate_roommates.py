"""Run and resume blind simulated-viewer trials against the real Room Find matcher."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import random
import subprocess
import sys
import uuid

from evaluation_core import (FIXTURE_PATH, ROOT, SCENARIOS, app_recommendations, blind_request,
                             canonical_response, compare_run, json_value, load_profiles,
                             response_schema, scenario_viewer, validate_response)
from evaluation_report import write_report


def write_json(path, value):
    """Atomically save an artifact so a completed response survives interruption."""
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, indent=2, ensure_ascii=False, default=json_value) + "\n")
    temporary.replace(path)


def read_json(path):
    """Read a saved evaluation artifact."""
    return json.loads(path.read_text())


def git_value(*arguments):
    """Record repository provenance without reading environment secrets."""
    if not (ROOT / ".git").exists():
        # The standalone lab image includes source hashes but no repository metadata.
        return "unavailable (source snapshot)"
    return subprocess.check_output(["git", *arguments], cwd=ROOT, text=True).strip()


def source_hashes():
    """Fingerprint the scorer, questionnaire, inputs and evaluation implementation."""
    paths = [ROOT / "backend/app/matching.py", ROOT / "backend/app/preferences/questions.py", FIXTURE_PATH,
             *[ROOT / "scripts" / name for name in ("evaluate_roommates.py", "evaluation_core.py", "evaluation_report.py")]]
    return {str(path.relative_to(ROOT)): hashlib.sha256(path.read_bytes()).hexdigest() for path in paths}


def prepare_evaluation(args, *, custom_viewer=None):
    """Create a new run directory containing real app results and every blind payload."""
    scenario_names = list(SCENARIOS) if args.scenario == "all" else [args.scenario]
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    directory = args.output_root.resolve() / f"{timestamp}-{uuid.uuid4().hex[:8]}"
    directory.mkdir(parents=True)
    baseline, candidates = load_profiles()
    rng = random.Random(args.seed)
    manifest = {"schema_version": 1, "created_at_utc": timestamp, "dry_run": args.dry_run,
                "model": args.model, "repeats": args.repeats, "seed": args.seed,
                "max_completion_tokens": args.max_completion_tokens, "scenarios": scenario_names,
                "git_commit": git_value("rev-parse", "HEAD"), "git_branch": git_value("branch", "--show-current"),
                "git_status": git_value("status", "--short"), "source_hashes": source_hashes(), "trials": []}
    for name in scenario_names:
        # The lab can supply a validated fictional viewer while keeping all six fixtures fixed.
        viewer = custom_viewer if custom_viewer is not None else scenario_viewer(baseline, SCENARIOS[name])
        overrides = {"custom_viewer": True} if custom_viewer is not None else SCENARIOS[name]
        folder = directory / name
        folder.mkdir()
        write_json(folder / "scenario.json", {"overrides": overrides,
                   "inputs": {"viewer": viewer, "candidates": candidates},
                   "app": app_recommendations(viewer, candidates)})
        for repeat in range(1, args.repeats + 1):
            seed = rng.getrandbits(64)
            messages, mapping, order = blind_request(viewer, candidates, seed)
            relative = f"{name}/repeat-{repeat:02d}"
            trial = directory / relative
            trial.mkdir()
            payload = {"model": args.model, "messages": messages,
                       "response_format": {"type": "json_schema", "json_schema": {
                           "name": "roommate_ranking", "strict": True, "schema": response_schema()}},
                       "max_completion_tokens": args.max_completion_tokens, "store": False}
            write_json(trial / "payload.json", payload)
            write_json(trial / "result.json", {"status": "planned" if args.dry_run else "pending", "scenario": name,
                       "repeat": repeat, "path": relative, "seed": seed, "mapping": mapping, "presentation_order": order})
            manifest["trials"].append({"scenario": name, "repeat": repeat, "path": relative})
    write_json(directory / "manifest.json", manifest)
    write_report(directory, manifest)
    return directory, manifest


def call_model(client, payload):
    """Make one stateless SDK call and retain its full response or transport failure."""
    from openai import OpenAIError

    try:
        response = client.chat.completions.create(**payload)
        return {"response": response.model_dump(mode="json"), "request_id": response._request_id}
    except OpenAIError as error:
        message = str(error)
        secret = os.environ.get("OPENAI_API_KEY")
        if secret:
            message = message.replace(secret, "[REDACTED]")
        return {"transport_error": type(error).__name__ + ": " + message}


def parse_attempt(raw, mapping):
    """Extract a complete non-refusal JSON response and validate its candidate partition."""
    response = raw.get("response", {})
    choices = response.get("choices", [])
    if not choices or choices[0].get("finish_reason") != "stop":
        raise ValueError("Response was empty or did not finish normally.")
    message = choices[0].get("message", {})
    if message.get("refusal"):
        raise ValueError("Model refused the participant task.")
    content = message.get("content")
    if not isinstance(content, str):
        raise ValueError("Response contained no JSON text.")
    return validate_response(json.loads(content), mapping)


def run_trial(directory, entry, app, request):
    """Checkpoint each raw answer immediately and retry only one invalid answer."""
    folder = directory / entry["path"]
    result = read_json(folder / "result.json")
    if result["status"] in {"valid", "failed"}:
        return result
    payload = read_json(folder / "payload.json")
    errors = []
    for attempt in (1, 2):
        raw_path = folder / f"attempt-{attempt}.raw.json"
        if raw_path.exists():
            raw = read_json(raw_path)  # A saved response is never purchased again on resume.
        else:
            raw = request(payload)
            write_json(raw_path, raw)
        if "transport_error" in raw:
            result.update(status="failed", error=raw["transport_error"], attempts=attempt)
            break
        try:
            parsed = parse_attempt(raw, result["mapping"])
        except (ValueError, TypeError, KeyError) as error:
            errors.append({"attempt": attempt, "error": str(error)})
            write_json(folder / "validation_errors.json", errors)
            if attempt == 2:
                result.update(status="failed", error="Two invalid responses; omitted from metrics.", attempts=attempt)
            continue
        write_json(folder / "parsed.json", parsed)
        agent = canonical_response(parsed, result["mapping"])
        result.update(status="valid", attempts=attempt, agent=agent, metrics=compare_run(app, agent),
                      response_model=raw["response"].get("model"))
        break
    write_json(folder / "result.json", result)
    return result


def argument_parser():
    """Define root-directory commands for dry runs, paid trials, and safe resumption."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", default=None, help="Prepare app results and payloads without model calls.")
    parser.add_argument("--scenario", choices=["all", *SCENARIOS])
    parser.add_argument("--repeats", type=int)
    parser.add_argument("--seed", type=int)
    parser.add_argument("--model", help="OpenAI model supporting JSON-schema structured output (or OPENAI_MODEL).")
    parser.add_argument("--max-completion-tokens", type=int)
    parser.add_argument("--output-root", type=Path, default=ROOT / "evaluation_runs")
    parser.add_argument("--resume", type=Path, help="Continue a prior live run using its saved configuration and responses.")
    return parser


def main(argv=None):
    """Run the evaluation without touching application accounts or persisting test profiles."""
    parser = argument_parser()
    args = parser.parse_args(argv)
    if args.resume:
        directory = args.resume.resolve()
        manifest = read_json(directory / "manifest.json")
        if manifest["source_hashes"] != source_hashes():
            parser.error("Source files changed since this run; restore them before resuming or start a new evaluation.")
        for key in ("model", "repeats", "seed", "dry_run", "max_completion_tokens"):
            supplied = getattr(args, key)
            if supplied is not None and supplied != manifest[key]:
                parser.error(f"Cannot change {key} on resume; saved trials must remain comparable.")
        if args.scenario and (list(SCENARIOS) if args.scenario == "all" else [args.scenario]) != manifest["scenarios"]:
            parser.error("Cannot change scenarios on resume.")
        dry_run = manifest["dry_run"]
    else:
        args.scenario = args.scenario or "all"
        args.repeats = args.repeats if args.repeats is not None else 3
        args.seed = args.seed if args.seed is not None else 42
        args.max_completion_tokens = args.max_completion_tokens if args.max_completion_tokens is not None else 4096
        args.dry_run = bool(args.dry_run)
        args.model = args.model or os.environ.get("OPENAI_MODEL") or ("not-selected (dry run)" if args.dry_run else None)
        if args.repeats < 1 or args.max_completion_tokens < 1:
            parser.error("Repeats and max-completion-tokens must be positive.")
        if not args.dry_run and (not args.model or not os.environ.get("OPENAI_API_KEY")):
            parser.error("Live evaluation requires --model (or OPENAI_MODEL) and an exported OPENAI_API_KEY. Use --dry-run without credentials.")
        directory, manifest = prepare_evaluation(args)
        dry_run = args.dry_run
    print(f"Artifacts: {directory}", flush=True)
    if dry_run:
        write_report(directory, manifest)
        print(f"Dry run: {len(manifest['trials'])} blind payloads; zero model calls. Report: {directory / 'report.md'}")
        return 0
    pending = [entry for entry in manifest["trials"]
               if read_json(directory / entry["path"] / "result.json")["status"] not in {"valid", "failed"}]
    if pending and not os.environ.get("OPENAI_API_KEY"):
        parser.error("Set OPENAI_API_KEY to resume pending live requests; successful trials will not be rerun.")
    client = None
    try:
        if pending:
            from openai import OpenAI
            client = OpenAI(max_retries=0, timeout=60.0)
            for entry in pending:
                app = read_json(directory / entry["scenario"] / "scenario.json")["app"]
                result = run_trial(directory, entry, app, lambda payload: call_model(client, payload))
                write_report(directory, manifest)
                print(f"{entry['scenario']} repeat {entry['repeat']}: {result['status']}", flush=True)
    except KeyboardInterrupt:
        print("Interrupted. Saved responses are retained; continue with --resume and this output directory.", file=sys.stderr)
        return 130
    finally:
        if client is not None:
            client.close()
        write_report(directory, manifest)
    results = [read_json(directory / entry["path"] / "result.json") for entry in manifest["trials"]]
    print(f"Report: {directory / 'report.md'}")
    return 1 if any(result["status"] == "failed" for result in results) else 0


if __name__ == "__main__":
    raise SystemExit(main())
