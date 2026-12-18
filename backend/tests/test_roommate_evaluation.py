"""Synthetic-response unit checks and real isolated-endpoint evaluation parity."""
from copy import deepcopy
import json
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from evaluation_core import (SCENARIOS, app_recommendations, blind_request, canonical_response,
                             compare_run, json_value, load_profiles, ranking_stability,
                             scenario_viewer, score_tiers, validate_response)
from evaluate_roommates import (argument_parser, call_model, parse_attempt, prepare_evaluation,
                                read_json, run_trial, write_json)
from evaluation_report import write_report
from app.extensions import db
from app.models import User
from app.routes import VISIBLE_DEMO_KEYS, matching_answers
from test_recommendation_fixtures import viewer


def agent_answer(tiers, excluded=None, unconfirmed=None):
    """Build an explicitly synthetic participant response for metric unit tests."""
    return {"ranked_tiers": tiers, "excluded": excluded or [], "unconfirmed": unconfirmed or [],
            "first_choice_reason": "Synthetic test fixture, not live model evidence.",
            "hardest_tradeoff": "No real participant rationale in this unit fixture.", "assumptions": []}


def small_app(scores):
    """Create a minimal scored fixture with real tie grouping for metric assertions."""
    candidates = {uid: {"mutual_score": score, "status": "eligible"} for uid, score in scores.items()}
    ranking = sorted(scores, key=lambda uid: -scores[uid])
    return {"candidates": candidates, "tiers": score_tiers(ranking, candidates)}


def test_shared_first_place_tie_is_agreement():
    """Opposite display orders within a common first tier must not create a disagreement."""
    app = small_app({"a": 100, "b": 100, "c": 80})
    metrics = compare_run(app, agent_answer([["b", "a"], ["c"]]))
    assert metrics["top_overlap"] and metrics["top_intersection"] == ["a", "b"]
    assert metrics["pair_counts"] == {"same_order": 2, "reverse_order": 0, "agent_only_tie": 0,
                                       "app_only_tie": 0, "both_tie": 1}
    assert metrics["strict_pair_denominator"] == 2 and metrics["pairwise_agreement"] == 1


def test_reversed_pair_and_asymmetric_ties():
    """Reverse orders count against strict agreement while one-sided ties do not."""
    app = small_app({"a": 100, "b": 100, "c": 80})
    metrics = compare_run(app, agent_answer([["c"], ["a"], ["b"]]))
    assert metrics["pair_counts"]["reverse_order"] == 2
    assert metrics["pair_counts"]["app_only_tie"] == 1
    assert metrics["pairwise_agreement"] == 0 and metrics["strict_pair_denominator"] == 2
    tied = compare_run(app, agent_answer([["a", "b", "c"]]))
    assert tied["pair_counts"]["agent_only_tie"] == 2 and tied["pair_counts"]["both_tie"] == 1
    assert tied["pairwise_agreement"] is None and tied["strict_pair_denominator"] == 0


def test_ties_use_unrounded_absolute_scores():
    """Display rounding cannot turn a close strict preference into a reported tie."""
    app = small_app({"a": 95.00000001, "b": 95.0, "c": 95.0 + 1e-10})
    assert app["tiers"] == [["a"], ["c", "b"]]


def test_reverse_requirement_and_missing_are_distinct():
    """Ellis's requirement is enforced in reverse and missing evidence stays unconfirmed."""
    baseline, candidates = load_profiles()
    viewer_with_pet = scenario_viewer(baseline, SCENARIOS["viewer_with_pet"])
    app = app_recommendations(viewer_with_pet, candidates)
    ellis = next(uid for uid, row in app["candidates"].items() if row["name"] == "Ellis")
    assert app["candidates"][ellis]["status"] == "excluded"
    assert app["candidates"][ellis]["exclusion_reasons"] == [
        {"owner": "candidate", "field": "pets", "kind": "conflict", "score": 0.0}]
    known = agent_answer(app["tiers"], excluded=[{"candidate_id": ellis, "requirement_owner": "candidate", "field": "pets", "reason": "No pets required."}])
    assert compare_run(app, known)["eligibility_disagreements"] == []
    missing = deepcopy(viewer_with_pet)
    missing["lifestyle"]["pets"]["own_answer"] = None
    unknown_app = app_recommendations(missing, candidates)
    assert unknown_app["candidates"][ellis]["status"] == "unconfirmed"
    assert compare_run(unknown_app, known)["eligibility_disagreements"] == [
        {"id": ellis, "app": "unconfirmed", "agent": "excluded"}]


@pytest.mark.parametrize("invalid", [
    {}, agent_answer([["C01", "C01"]]), agent_answer([["C01", "INVENTED"]]),
    agent_answer([[]]), agent_answer(["C01"]),
    {**agent_answer([["C01"], ["C02"]]), "assumptions": "not a list"},
])
def test_invalid_agent_response(invalid):
    """Malformed partitions and invented or repeated IDs cannot enter metrics."""
    with pytest.raises(ValueError):
        validate_response(invalid, ["C01", "C02"])


def test_blinding_and_reproducible_shuffling():
    """Participant messages have all six inputs and none of the researcher's result labels."""
    baseline, candidates = load_profiles()
    messages, mapping, order = blind_request(baseline, candidates, 42)
    assert (messages, mapping, order) == blind_request(baseline, candidates, 42)
    assert (mapping, order) != blind_request(baseline, candidates, 43)[1:]
    content = messages[0]["content"]
    for forbidden in [person["name"] for person in candidates] + list(SCENARIOS) + ["mutual_score", "ranked_tiers", "0.25", "budget conflict"]:
        assert forbidden not in content
    data = json.loads(content.split("\n\n")[-1])
    assert len(data["candidates"]) == 6
    expected = {str(person["id"]): json.loads(json.dumps(person["answers"], default=json_value)) for person in candidates}
    for person in data["candidates"]:
        assert person["questionnaire"] == expected[mapping[person["candidate_id"]]]
    changed = scenario_viewer(baseline, SCENARIOS["different_noise_preference"])
    assert changed["lifestyle"]["noise"]["own_answer"] == "2"
    assert baseline["lifestyle"]["noise"]["roommate_answer"] == "2"


def test_stability_counts_ties_and_changed_pair_orders():
    """Every member of a top tier counts, and only observed order changes are reported."""
    agents = [agent_answer([["a", "b"], ["c"]]), agent_answer([["b"], ["c"], ["a"]])]
    stability = ranking_stability(agents, ["a", "b", "c"])
    assert stability["top_counts"] == {"a": 1, "b": 2, "c": 0}
    assert {(pair["first"], pair["second"]) for pair in stability["changing_pairs"]} == {("a", "b"), ("a", "c")}


def raw_answer(value):
    """Wrap a synthetic answer like the SDK response without making any network request."""
    return {"response": {"model": "synthetic-unit-test", "choices": [{"finish_reason": "stop",
            "message": {"content": json.dumps(value), "refusal": None}}]}}


@pytest.fixture
def evaluation_directory(tmp_path):
    """Prepare real app artifacts in an isolated directory for checkpoint unit tests."""
    args = argument_parser().parse_args([])
    args.scenario, args.repeats, args.seed = "baseline", 1, 42
    args.model, args.dry_run, args.max_completion_tokens = "synthetic-unit-test", False, 1000
    args.output_root = tmp_path
    return prepare_evaluation(args)


def test_invalid_retry_and_successful_resume(evaluation_directory):
    """One invalid answer is retried, then the saved success is never requested again."""
    directory, manifest = evaluation_directory
    entry = manifest["trials"][0]
    app = read_json(directory / "baseline/scenario.json")["app"]
    state = read_json(directory / entry["path"] / "result.json")
    attempts = [raw_answer(agent_answer([["C01"]])), raw_answer(agent_answer([list(state["mapping"])]))]
    requests = []

    def request(payload):
        """Return a queued synthetic response while recording exactly what was sent."""
        requests.append(deepcopy(payload))
        return attempts.pop(0)

    result = run_trial(directory, entry, app, request)
    assert result["status"] == "valid" and len(requests) == 2
    assert requests[0] == requests[1]  # No corrective conversation or app hints on retry.
    assert (directory / entry["path"] / "attempt-1.raw.json").exists()
    assert (directory / entry["path"] / "parsed.json").exists()
    assert run_trial(directory, entry, app, request) == result and len(requests) == 2
    write_report(directory, manifest)
    report = (directory / "report.md").read_text()
    assert "synthetic-unit-test" in report and "Strict-pair denominator: **0**" in report
    assert "No explanation explicitly naming this pair was supplied" in report


def test_saved_raw_response_recovered_without_model_call(evaluation_directory):
    """A response saved before an interruption is parsed on resume without repurchasing it."""
    directory, manifest = evaluation_directory
    entry = manifest["trials"][0]
    folder = directory / entry["path"]
    state = read_json(folder / "result.json")
    write_json(folder / "attempt-1.raw.json", raw_answer(agent_answer([list(state["mapping"])])))

    def forbidden_request(payload):
        """Fail the test if resume attempts a network-equivalent request."""
        raise AssertionError("Saved response must not be purchased twice.")

    result = run_trial(directory, entry, read_json(directory / "baseline/scenario.json")["app"], forbidden_request)
    assert result["status"] == "valid"


def test_two_invalid_responses_fail_without_metrics(evaluation_directory):
    """A second invalid response terminates the trial and does not pollute agreement counts."""
    directory, manifest = evaluation_directory
    entry = manifest["trials"][0]
    calls = []

    def invalid_request(payload):
        """Produce an invalid synthetic response for each permitted attempt."""
        calls.append(payload)
        return raw_answer({})

    result = run_trial(directory, entry, read_json(directory / "baseline/scenario.json")["app"], invalid_request)
    assert result["status"] == "failed" and len(calls) == 2 and "metrics" not in result
    write_report(directory, manifest)
    report = (directory / "report.md").read_text()
    assert "Valid runs: **0**; failed runs: **1**" in report


@pytest.mark.parametrize("scenario", SCENARIOS)
def test_evaluation_matches_authenticated_endpoint(app, viewer, scenario):
    """Verify shared fixture inputs, eligible lists and scores against the real endpoint."""
    baseline, candidates = load_profiles()
    effective = scenario_viewer(baseline, SCENARIOS[scenario])
    with app.app_context():
        seeded = db.session.scalars(db.select(User).where(User.demo_key.in_(VISIBLE_DEMO_KEYS))).all()
        assert {user.demo_key: matching_answers(user) for user in seeded} == {
            person["key"]: person["answers"] for person in candidates}
        account = db.session.execute(db.select(User).filter_by(email="alex@example.com")).scalar_one()
        assert matching_answers(account) == baseline
    housing = json.loads(json.dumps(effective["housing"], default=json_value))
    assert viewer.patch("/api/preferences/housing", json=housing).status_code == 200
    for key, answer in effective["lifestyle"].items():
        assert viewer.put(f"/api/preferences/lifestyle/{key}", json=answer).status_code == 200
    response = viewer.get("/api/recommendations")
    assert response.status_code == 200
    result = app_recommendations(effective, candidates)
    # The blind prompt rules out conflicts. Discover shows those below its strict matches.
    rows = response.json["recommendations"]
    actual = [row for row in rows if row["viewer_to_candidate"]["requirements_passed"]
              and row["candidate_to_viewer"]["requirements_passed"]]
    assert actual == rows[:len(actual)]
    assert len(rows) == len(candidates)
    assert [str(row["roommate"]["id"]) for row in actual] == result["ranking"]
    for row in actual:
        expected = result["candidates"][str(row["roommate"]["id"])]
        for direction in ("viewer_to_candidate", "candidate_to_viewer"):
            assert row[direction] == expected[direction]
        assert row["mutual_score"] == expected["mutual_score"]


def test_sdk_request_and_response_path_without_network(evaluation_directory):
    """Exercise the real OpenAI SDK with a synthetic HTTP transport, not a live model."""
    httpx2 = pytest.importorskip("httpx2")
    pytest.importorskip("openai")
    from openai import DefaultHttpxClient, OpenAI

    directory, manifest = evaluation_directory
    folder = directory / manifest["trials"][0]["path"]
    payload = read_json(folder / "payload.json")
    state = read_json(folder / "result.json")
    sent = []

    def mock_http(request):
        """Capture the actual SDK wire payload and return a labeled synthetic completion."""
        sent.append(json.loads(request.content))
        return httpx2.Response(200, headers={"x-request-id": "synthetic-test-request"}, json={
            "id": "synthetic-completion", "object": "chat.completion", "created": 0,
            "model": "synthetic-unit-test", "choices": [{"index": 0, "finish_reason": "stop",
            "message": {"role": "assistant", "content": json.dumps(agent_answer([list(state["mapping"])]))}}],
            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}})

    with OpenAI(api_key="synthetic-test-key", base_url="https://example.invalid/v1", max_retries=0,
                http_client=DefaultHttpxClient(transport=httpx2.MockTransport(mock_http))) as client:
        raw = call_model(client, payload)
    assert raw["request_id"] == "synthetic-test-request"
    assert parse_attempt(raw, state["mapping"])["ranked_tiers"] == [list(state["mapping"])]
    assert sent == [payload] and len(sent[0]["messages"]) == 1
