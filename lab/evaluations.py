"""Run the repository's blind evaluation CLI and expose its checkpointed evidence."""
import io
import json
import uuid
import os
import re
import threading
from zipfile import ZipFile, ZIP_DEFLATED

from flask import Blueprint, request, send_file, render_template
from werkzeug.exceptions import BadRequest, Conflict, NotFound

import evaluate_roommates as runner
from app.preferences.questions import QUESTIONS_BY_KEY
from app.preferences.validation import housing_changes, validate_housing_state, lifestyle_answer
from app.matching import HOUSING_FLAGS

routes = Blueprint("evaluations", __name__)
ROOT = runner.ROOT / "evaluation_runs"
RUN_ID = re.compile(r"\d{8}T\d{6}Z-[a-f0-9]{8}")
lock = threading.Lock()
active = None


@routes.get("/agent")
def dashboard():
    """Open the CLI dashboard independently of the editable profile tester."""
    return render_template("evaluations.html", hosted=bool(os.getenv("LAB_PUBLIC_HOST")))


def directory(run_id):
    """Only allow the evaluator's generated directory names under the lab volume."""
    path = ROOT / run_id
    if not RUN_ID.fullmatch(run_id) or not (path / "manifest.json").is_file():
        raise NotFound("Evaluation not found.")
    return path


def validate_viewer(person):
    """Validate a new fictional questionnaire using the production field definitions."""
    if not isinstance(person, dict) or set(person) != {"housing", "lifestyle"}:
        raise BadRequest("Provide a complete viewer profile.")
    plan, habits = person["housing"], person["lifestyle"]
    baseline, _ = runner.load_profiles()
    if not isinstance(plan, dict) or plan.keys() != baseline["housing"].keys():
        raise BadRequest("Incomplete housing plan.")
    housing = housing_changes(plan)
    validate_housing_state(housing)
    if not isinstance(habits, dict) or habits.keys() != QUESTIONS_BY_KEY.keys():
        raise BadRequest("Incomplete lifestyle answers.")
    for key, answers in habits.items():
        if not isinstance(answers, dict):
            raise BadRequest("Invalid lifestyle answer.")
        lifestyle_answer(answers, QUESTIONS_BY_KEY[key])
    return {"housing": housing, "lifestyle": habits}


def scenarios():
    """Combine immutable built-ins with separately stored, uniquely identified copies."""
    baseline, _ = runner.load_profiles()
    items = {key: dict(name=key.replace("_", " ").capitalize(),
                       viewer=runner.scenario_viewer(baseline, changes), builtin=True)
             for key, changes in runner.SCENARIOS.items()}
    for file in sorted((ROOT / "scenarios").glob("custom_*.json")):
        items[file.stem] = runner.read_json(file)
    return items


@routes.post("/api/scenarios")
def create_scenario():
    """Save a new viewer without accepting candidate changes or overwriting any preset."""
    data = request.get_json()
    if not isinstance(data, dict) or set(data) != {"name", "viewer"} or not isinstance(data["name"], str):
        raise BadRequest("Provide a name and viewer.")
    name = " ".join(data["name"].split())
    if not 1 <= len(name) <= 65:
        raise BadRequest("Use a scenario name of 1 to 65 characters.")
    viewer = validate_viewer(data["viewer"])
    with lock:
        if name.casefold() in {item["name"].casefold() for item in scenarios().values()}:
            raise Conflict("Choose a different scenario name.")
        key = "custom_" + uuid.uuid4().hex
        folder = ROOT / "scenarios"
        folder.mkdir(parents=True, exist_ok=True)
        runner.write_json(folder / f"{key}.json", dict(name=name, viewer=viewer, builtin=False))
    return {"id": key}, 201


@routes.get("/api/runs")
def history():
    """Index old multi-scenario evaluations and new single-scenario runs by scenario."""
    items = scenarios()
    _, candidates = runner.load_profiles()
    for item in items.values():
        item["runs"] = []
    for file in sorted(ROOT.glob("*/manifest.json"), reverse=True):
        uid = file.parent.name
        if not RUN_ID.fullmatch(uid):
            continue
        manifest = runner.read_json(file)
        for key in manifest["scenarios"]:
            if key in items:
                items[key]["runs"].append(uid)
    catalog = dict(active=active, scenarios=items, candidates=candidates, questions=QUESTIONS_BY_KEY,
                   flags=HOUSING_FLAGS, model=os.getenv("OPENAI_MODEL", ""),
                   has_key=bool(os.getenv("OPENAI_API_KEY")))
    return json.dumps(catalog, default=runner.json_value), {"Content-Type": "application/json"}


def execute(path):
    """Use normal CLI resume logic so checkpointed responses are never bought twice."""
    global active
    try:
        runner.main(["--resume", str(path)])
    finally:
        with lock:
            active = None


@routes.post("/api/runs")
def start():
    """Freeze a new CLI run or continue an interrupted one, one job at a time."""
    global active
    data = request.get_json()
    if not isinstance(data, dict) or data.get("confirm") is not True:
        raise BadRequest("Confirm the paid evaluation first.")
    if not os.getenv("OPENAI_API_KEY"):
        raise BadRequest("Configure your OpenAI key in lab/.env and recreate the lab.")
    with lock:
        if active:
            raise Conflict("An evaluation is already running.")
        if "resume" in data:
            path = directory(str(data["resume"]))
            manifest = runner.read_json(path / "manifest.json")
            if manifest["dry_run"] or manifest["source_hashes"] != runner.source_hashes():
                raise Conflict("Only live evaluations with unchanged sources can resume.")
            if all(runner.read_json(path / t["path"] / "result.json")["status"] in ("valid", "failed")
                   for t in manifest["trials"]):
                raise Conflict("This evaluation is already complete.")
        else:
            scenario = data.get("scenario")
            model = data.get("model")
            items = scenarios()
            if not isinstance(scenario, str) or scenario not in items:
                raise BadRequest("Unknown scenario.")
            if not isinstance(model, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}", model):
                raise BadRequest("Enter an OpenAI model ID.")
            for key, low, high in [("repeats", 1, 10), ("seed", 0, 2**32-1),
                                   ("max_completion_tokens", 1, 16384)]:
                if type(data.get(key)) is not int or not low <= data[key] <= high:
                    raise BadRequest(f"Invalid {key}.")
            args = runner.argument_parser().parse_args([
                "--scenario", "baseline", "--model", model, "--repeats", str(data["repeats"]),
                "--seed", str(data["seed"]), "--max-completion-tokens", str(data["max_completion_tokens"]),
                "--output-root", str(ROOT)])
            args.dry_run = False
            args.scenario = scenario
            custom = None if items[scenario]["builtin"] else validate_viewer(items[scenario]["viewer"])
            path, _ = runner.prepare_evaluation(args, custom_viewer=custom)
        active = path.name
        threading.Thread(target=execute, args=(path,), daemon=True).start()
        return {"id": path.name}, 202


@routes.get("/api/runs/<run_id>")
def status(run_id):
    """Read progress directly from the evaluator's atomic trial results."""
    path = directory(run_id)
    manifest = runner.read_json(path / "manifest.json")
    running = active == run_id
    scenario = request.args.get("scenario", manifest["scenarios"][0])
    if scenario not in manifest["scenarios"]:
        raise NotFound("No results for this scenario.")
    snapshot = runner.read_json(path / scenario / "scenario.json")
    trials = [runner.read_json(path / trial["path"] / "result.json")
              for trial in manifest["trials"] if trial["scenario"] == scenario]
    return dict(id=run_id, running=running, trials=trials, model=manifest["model"],
                seed=manifest["seed"], dry_run=manifest["dry_run"], scenario=scenario,
                inputs=snapshot["inputs"], app=snapshot["app"],
                can_resume=len(manifest["scenarios"]) == 1 and not manifest["dry_run"]
                and manifest["source_hashes"] == runner.source_hashes())


@routes.get("/api/runs/<run_id>/<filename>")
def download(run_id, filename):
    """Include the original provenance manifest and only the selected scenario’s evidence."""
    path = directory(run_id)
    if active == run_id:
        raise Conflict("Wait for the current trial to finish.")
    if filename != "evidence.zip":
        raise NotFound()
    scenario = request.args.get("scenario")
    manifest = runner.read_json(path / "manifest.json")
    if scenario not in manifest["scenarios"]:
        raise NotFound("Select a saved scenario.")
    archive = io.BytesIO()
    with ZipFile(archive, "w", ZIP_DEFLATED) as output:
        output.write(path / "manifest.json", f"{run_id}/manifest.json")
        for file in (path / scenario).rglob("*.json"):
            if file.is_file():
                output.write(file, str(file.relative_to(ROOT)))
    archive.seek(0)
    return send_file(archive, as_attachment=True, download_name=f"{scenario}-{run_id}.zip")
