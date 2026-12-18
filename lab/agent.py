"""Bind blind participant answers to one immutable synthetic questionnaire snapshot."""
import hashlib
import json
import os
from datetime import datetime, timezone

from werkzeug.exceptions import BadRequest, GatewayTimeout, BadGateway
from evaluate_roommates import call_model
from evaluation_core import (blind_request, canonical_response, compare_run, json_value,
                             object_schema, response_schema, tier_positions, validate_response)
from profiles import candidates, evaluate, NAMES


def configured():
    """Enable paid requests only with both lab-specific settings."""
    return bool(os.getenv("OPENAI_API_KEY") and os.getenv("OPENAI_MODEL"))


def prepare(people, viewer, seed):
    """Freeze the prompt, four opaque IDs and a content-bound run identifier."""
    messages, mapping, order = blind_request(people[viewer], candidates(people, viewer), seed)
    digest = json.dumps([people, viewer, seed], sort_keys=True, default=json_value)
    run_id = hashlib.sha256(digest.encode()).hexdigest()[:24]
    messages[0]["content"] += (
        f"\nReturn run_id {run_id} and give a concise reason for each candidate in reasons. "
        "Use the supplied candidate IDs. Explain decisions only.")
    schema = response_schema()
    # The CLI normally has six candidates and shares a single ID schema across lists.
    schema["properties"]["ranked_tiers"]["items"]["items"]["enum"] = list(mapping)
    schema["properties"]["run_id"] = {"type": "string", "enum": [run_id]}
    schema["properties"]["reasons"] = object_schema({code: {"type": "string"} for code in mapping})
    schema["required"].extend(["run_id", "reasons"])
    payload = dict(model=os.getenv("OPENAI_MODEL") or "unconfigured", messages=messages,
                   response_format={"type": "json_schema", "json_schema": {
                       "name": "roommate_ranking", "strict": True, "schema": schema}},
                   max_completion_tokens=3500, store=False)
    return dict(run_id=run_id, seed=seed, viewer=viewer, mapping=mapping, order=order, payload=payload)


def live(payload):
    """Invoke the existing stateless provider once without leaking provider exceptions."""
    if not configured():
        raise BadRequest("Set OPENAI_API_KEY and OPENAI_MODEL in lab/.env and recreate the lab.")
    from openai import OpenAI
    with OpenAI(api_key=os.environ["OPENAI_API_KEY"], timeout=45, max_retries=0) as client:
        raw = call_model(client, payload)
    if "transport_error" in raw:
        if "timeout" in raw["transport_error"].lower():
            raise GatewayTimeout("Agent timed out. Retry when ready.")
        raise BadGateway("Provider request failed. Check the model, credentials and quota.")
    response = raw["response"]
    choices = response["choices"]
    if not choices or choices[0]["finish_reason"] != "stop" or choices[0]["message"].get("refusal"):
        raise BadGateway("No complete response. Retry or import an answer.")
    try:
        answer = json.loads(choices[0]["message"]["content"])
    except (ValueError, TypeError):
        raise BadGateway("Agent returned invalid JSON.") from None
    return answer, dict(request_id=raw["request_id"], model=response.get("model"),
                        response_id=response.get("id"), usage=response.get("usage"))


def report(people, run, mode, answer, metadata):
    """Validate the full partition and compare ordinal tiers without breaking ties."""
    if not isinstance(answer, dict) or answer.get("run_id") != run["run_id"]:
        raise BadRequest("Run ID mismatch. Use the current blind input.")
    reasons = answer.get("reasons")
    if not isinstance(reasons, dict) or reasons.keys() != run["mapping"].keys() or not all(
            isinstance(v, str) and v.strip() for v in reasons.values()):
        raise BadRequest("Include a nonempty reason for every candidate ID.")
    try:
        parsed = validate_response({k: v for k, v in answer.items() if k not in ("run_id", "reasons")},
                                   run["mapping"])
    except ValueError as error:
        raise BadRequest(str(error)) from None
    if not parsed["first_choice_reason"].strip() or not parsed["hardest_tradeoff"].strip():
        raise BadRequest("Explain the first choice and tradeoff, including if none apply.")
    agent = canonical_response(parsed, run["mapping"])
    app = evaluate(people, run["viewer"])
    metrics = compare_run(app, agent)
    left, right = tier_positions(agent["ranked_tiers"]), tier_positions(app["tiers"])
    shared = left.keys() & right.keys()
    metrics.update(shared=len(shared), same_rank=sum(left[k] == right[k] for k in shared),
                   eligibility_agreement=len(run["mapping"]) - len(metrics["eligibility_disagreements"]))
    return dict(**run, profiles=people, names=NAMES, mode=mode, response=answer, provider=metadata,
                created=datetime.now(timezone.utc).isoformat(), agent=agent, app=app, metrics=metrics)
