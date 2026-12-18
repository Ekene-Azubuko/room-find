"""Offline checks. Only the provider boundary is mocked."""
from copy import deepcopy
import io
import json
import sys
import time
from types import SimpleNamespace
from zipfile import ZipFile
import evaluations
from unittest.mock import patch

import pytest
import agent
from app.matching import match_candidates
from evaluation_core import load_profiles
from profiles import samples, matrix, evaluate
from server import app


def test_fixture_parity():
    """Compare lab scores to production results on the six actual CLI fixtures."""
    viewer, candidates = load_profiles()
    people = [viewer] + [c["answers"] for c in candidates]
    # The lab has five slots. Exercise every candidate in overlapping groups.
    for start in (1, 3):
        group = [viewer] + people[start:start + 4]
        baseline = match_candidates(0, dict(enumerate(group)))
        for uid, match in baseline.items():
            row = evaluate(group, 0)["candidates"][str(uid + 1)]
            assert row["mutual_score"] == match["mutual_score"]
            assert row["viewer_to_candidate"] == match["viewer_to_candidate"]


def test_noise_and_exclusions():
    """Verify real vectors and distinct two-way, missing and zero outcomes."""
    people = samples()
    out = matrix(people)
    assert out["vectors"]["noise"]["P"][0] == [.75, 1, .75, .5, .25]
    assert out["vectors"]["noise"]["A"][2] == [0, 0, 0, 1, 0]
    assert out["rows"][0]["3"]["mutual_score"] == pytest.approx(100 * 5 / 6)
    for i in (0, 2):
        people[i]["lifestyle"]["noise"]["is_requirement"] = True
    pair = evaluate(people, 0)["candidates"]["3"]
    assert {r["owner"] for r in pair["exclusion_reasons"]} == {"viewer", "candidate"}
    people[2]["lifestyle"]["noise"]["own_answer"] = None
    people[2]["lifestyle"]["noise"]["is_requirement"] = False
    assert evaluate(people, 0)["candidates"]["3"]["status"] == "unconfirmed"
    for row in people[0]["lifestyle"].values():
        row.update(roommate_answer="no_preference", is_requirement=False)
    assert evaluate(people, 0)["candidates"]["3"]["status"] == "unscored"
    people[0]["lifestyle"]["noise"]["roommate_answer"] = "1"
    assert evaluate(people, 0)["candidates"]["4"]["mutual_score"] == 0


def example(run):
    """Build a synthetic participant response for offline validation tests only."""
    return dict(run_id=run["run_id"], ranked_tiers=[run["order"]], excluded=[], unconfirmed=[],
                reasons={uid:"Example" for uid in run["order"]}, first_choice_reason="Tie",
                hardest_tradeoff="No distinction", assumptions=[])


def test_blind_live():
    """Require a matching frozen request, using a mock instead of a paid call."""
    client = app.test_client()
    body = dict(profiles=samples(), viewer=0)
    with patch.object(agent, "live") as provider:
        run = client.post("/api/prepare", json=body).json
        message = run["payload"]["messages"][0]["content"]
        for word in ("Sofia", "Maya", "Avery", "Noah", "Casey", "mutual_score", "ranking",
                     "excluded", "harmonic", "scenario"):
            assert word not in message
        assert set(run["order"]) == {"C01", "C02", "C03", "C04"}
        body.update(seed=run["seed"], run_id=run["run_id"])
        answer = example(run)
        provider.assert_not_called()
        provider.return_value = answer, {"model": "mock"}
        result = client.post("/api/live", json=body).json
        assert result["provider"] == {"model": "mock"}
        assert result["metrics"]["eligibility_agreement"] == 3
        body["profiles"][0]["housing"]["city"] = None
        assert client.post("/api/live", json=body).status_code == 400
        provider.assert_called_once_with(run["payload"])


def test_import_validation():
    """Reject stale, unknown, incomplete and duplicated decisions."""
    client = app.test_client()
    body = dict(profiles=samples(), viewer=0)
    run = client.post("/api/prepare", json=body).json
    body.update(seed=run["seed"], run_id=run["run_id"])
    answer = example(run)
    for change in (dict(run_id="wrong"), dict(reasons={}), dict(ranked_tiers=[]),
                   dict(ranked_tiers=[["C99"]]), dict(first_choice_reason=""),
                   dict(ranked_tiers=answer["ranked_tiers"] * 2)):
        assert client.post("/api/import", json=dict(body, answer=answer | change)).status_code == 400
    assert client.post("/api/import", json=dict(body, answer=answer)).status_code == 200


def test_empty_and_ties():
    """Report shared tiers and empty denominators without inventing a winner."""
    client = app.test_client()
    people = [deepcopy(samples()[0]) for _ in range(5)]
    for empty in (False, True):
        if empty:
            people[0]["housing"]["city"] = None
        body = dict(profiles=people, viewer=0)
        run = client.post("/api/prepare", json=body).json
        body.update(seed=run["seed"], run_id=run["run_id"])
        answer = example(run)
        if empty:
            answer.update(ranked_tiers=[], unconfirmed=[
                dict(candidate_id=uid, missing_information="City") for uid in run["order"]])
        metrics = client.post("/api/import", json=dict(body, answer=answer)).json["metrics"]
        assert metrics["shared"] == metrics["same_rank"] == (0 if empty else 4)
        assert len(metrics["app_top"]) == (0 if empty else 4)


def test_cli_dashboard(tmp_path, monkeypatch):
    """Compare a custom viewer with the six fixtures through the real CLI using a fake SDK."""
    client = app.test_client()
    monkeypatch.setattr(evaluations, "ROOT", tmp_path)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    options = dict(scenario="all", repeats=1, model="mock", max_completion_tokens=4096, seed=42)
    assert client.post("/api/runs", json=dict(options, confirm=True)).status_code == 400
    monkeypatch.setenv("OPENAI_API_KEY", "fake-test-secret")
    assert client.post("/api/runs", json=options).status_code == 400
    assert client.post("/api/runs", json=dict(options, confirm=True, repeats=0)).status_code == 400
    assert client.post("/api/runs", json=dict(options, confirm=True)).status_code == 400
    catalog = client.get("/api/runs").json
    assert len(catalog["scenarios"]) == 5
    original = catalog["scenarios"]["baseline"]["viewer"]
    viewer = deepcopy(original)
    viewer["lifestyle"]["guests"] = dict(own_answer=None, roommate_answer=None, is_requirement=False)
    viewer["lifestyle"]["noise"]["roommate_answer"] = "4"
    body = dict(name="Evening study", viewer=viewer)
    assert client.post("/api/scenarios", json=dict(body, name="Baseline")).status_code == 409
    assert client.post("/api/scenarios", json=dict(body, candidates=[])).status_code == 400
    key = client.post("/api/scenarios", json=body).json["id"]
    options.update(scenario=key, repeats=3)
    assert client.get("/api/runs").json["scenarios"]["baseline"]["viewer"] == original
    ids = [f"C{i:02}" for i in range(1, 7)]
    answer = dict(ranked_tiers=[ids], excluded=[], unconfirmed=[], first_choice_reason="Tie",
                  hardest_tradeoff="Example", assumptions=[])
    message = dict(content=json.dumps(answer))
    raw = dict(model="mock", choices=[dict(message=message, finish_reason="stop")])
    with patch.dict(sys.modules, {"openai": SimpleNamespace(OpenAIError=RuntimeError)}):
        with patch.object(sys.modules["openai"], "OpenAI", create=True) as sdk:
            call = sdk.return_value.chat.completions.create
            call.return_value.model_dump.return_value = raw
            call.return_value._request_id = "mock-request"
            response = client.post("/api/runs", json=dict(options, confirm=True))
            assert response.status_code == 202
            url = "/api/runs/" + response.json["id"]
            for _ in range(300):
                if not evaluations.active:
                    break
                time.sleep(.02)
            assert not evaluations.active
            assert call.call_count == 3
    data = client.get(url).json
    assert len(data["trials"]) == 3 and all(t["status"] == "valid" for t in data["trials"])
    assert data["inputs"]["viewer"] == viewer
    assert data["inputs"]["candidates"] == catalog["candidates"]
    assert data["trials"][0]["agent"]["ranked_tiers"]
    assert client.get(url + "?scenario=baseline").status_code == 404
    assert "fake-test-secret" not in json.dumps(data)
    with ZipFile(io.BytesIO(client.get(url + "/evidence.zip?scenario=" + key).data)) as archive:
        assert sum(path.endswith(".raw.json") for path in archive.namelist()) == 3
    assert client.post("/api/runs", json=dict(confirm=True, resume=data["id"])).status_code == 409


def test_lab_access(monkeypatch):
    """Gate hosted pages, data, downloads and paid actions with one scoped cookie."""
    from flask import Flask
    from access import protect_lab

    site = Flask("server")
    monkeypatch.setenv("LAB_PUBLIC_HOST", "example.org")
    monkeypatch.delenv("LAB_ACCESS_KEY", raising=False)
    with pytest.raises(RuntimeError):
        protect_lab(site)
    monkeypatch.setenv("LAB_ACCESS_KEY", "temporary-test-key")
    protect_lab(site)
    site.register_blueprint(evaluations.routes)
    client = site.test_client()
    origin = "https://example.org"
    assert b"Open lab" in client.get("/agent", base_url=origin).data
    for path in ["/api/runs", "/api/runs/id/evidence.zip", "/static/lab.js"]:
        assert client.get(path, base_url=origin).status_code == 401
    for path in ["/api/live", "/api/runs", "/api/scenarios"]:
        assert client.post(path, base_url=origin).status_code == 401
    assert client.post("/unlock", base_url=origin, data={"key": "wrong"}).status_code == 401
    response = client.post("/unlock", base_url=origin, data={
        "key": "temporary-test-key", "target": "//other.example"})
    assert response.location == "/lab/agent"
    for flag in ["Secure", "HttpOnly", "SameSite=Strict", "Path=/lab"]:
        assert flag in response.headers["Set-Cookie"]
    # Nginx removes /lab before dispatching to Flask.
    cookie = client.get_cookie("__Secure-roomfind-lab", domain="example.org", path="/lab")
    client.set_cookie(cookie.key, cookie.value, domain="example.org")
    assert b"Choose a scenario" in client.get("/agent", base_url=origin).data
    assert client.post("/lock", base_url=origin).status_code == 303
    assert client.get_cookie(cookie.key, domain="example.org", path="/lab") is None
