"""Local and access-controlled hosted interface for the matching lab."""
import json
import secrets
import os
import evaluations

from flask import Flask, request, redirect, render_template
from werkzeug.exceptions import HTTPException, BadRequest
import agent
from access import protect_lab
from profiles import NAMES, QUESTIONS_BY_KEY, HOUSING_FLAGS, decode, matrix, samples
from evaluation_core import json_value

# The CLI reads standard provider variables. Prefer lab-specific values when configured.
for key in ("OPENAI_API_KEY", "OPENAI_MODEL"):
    if os.getenv("LAB_" + key):
        os.environ[key] = os.environ["LAB_" + key]

app = Flask(__name__)
app.register_blueprint(evaluations.routes)
app.config.update(MAX_CONTENT_LENGTH=131072, TRUSTED_HOSTS=["localhost", "127.0.0.1"])


protect_lab(app)


@app.errorhandler(HTTPException)
def error_response(error):
    """Keep failed requests readable without exposing tracebacks."""
    return {"error": error.description}, error.code


@app.get("/")
def root():
    """Open the matrix by default."""
    return redirect("/lab/agent" if os.getenv("LAB_PUBLIC_HOST") else "/matrix")


@app.get("/matrix")
@app.get("/agent/custom")
def page():
    """Serve the same browser editor for both deep links."""
    return render_template("index.html", hosted=bool(os.getenv("LAB_PUBLIC_HOST")))


@app.get("/health")
def health():
    """Confirm imports and HTTP readiness without an external call."""
    return {"status": "ok"}


@app.get("/api/config")
def config():
    """Expose fictional defaults, questionnaire choices and provider availability."""
    return dict(names=NAMES, questions=QUESTIONS_BY_KEY, flags=HOUSING_FLAGS,
                profiles=samples(), configured=agent.configured())


@app.post("/api/<action>")
def calculate(action):
    """Compute locally unless a separate explicit live request matches its preview."""
    data = request.get_json()
    if not isinstance(data, dict):
        raise BadRequest("Expected an object.")
    people = decode(data.get("profiles"))
    if action == "matrix":
        output = matrix(people)
    else:
        viewer = data.get("viewer")
        seed = secrets.randbits(48) if action == "prepare" else data.get("seed")
        if type(viewer) is not int or not 0 <= viewer < len(people) or type(seed) is not int:
            raise BadRequest("Invalid viewer or seed.")
        run = agent.prepare(people, viewer, seed)
        if action == "prepare":
            return run
        if data.get("run_id") != run["run_id"]:
            raise BadRequest("Inputs changed. Preview a new run.")
        metadata = {}
        if action == "live":
            answer, metadata = agent.live(run["payload"])
        elif action == "import":
            answer = data.get("answer")
        else:
            raise BadRequest("Unknown action.")
        output = agent.report(people, run, action, answer, metadata)
    return app.response_class(json.dumps(output, default=json_value), mimetype="application/json")


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080)
