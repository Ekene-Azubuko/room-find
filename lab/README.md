# Room Find matching lab

Run from the repository root with Docker Compose 2.24 or later. This local companion has no database, account login, or dependency on running Room Find services.

```sh
docker compose -p room-find-lab -f compose.lab.yml up --build -d
docker compose -p room-find-lab -f compose.lab.yml ps
docker compose -p room-find-lab -f compose.lab.yml logs -f matching-lab
```

Open [Matrix explorer](http://127.0.0.1:3100/matrix) or [Agent testing](http://127.0.0.1:3100/agent). For a different host port, prefix the startup command with `LAB_PORT=3199`. Keep using the same browser origin to retain synthetic edits. The service binds only to loopback.

Stop only the lab with

```sh
docker compose -p room-find-lab -f compose.lab.yml down
```

## Run the evaluation script

Use a private terminal to enter your OpenAI model ID and API key. Choose a Chat Completions model supporting strict JSON schema. The helper hides the key and creates a gitignored, owner-only file. If lab/.env exists, edit LAB_OPENAI_API_KEY and LAB_OPENAI_MODEL directly. The server also accepts OPENAI_API_KEY and OPENAI_MODEL in that file.

```sh
python3 lab/configure_openai.py
docker compose -p room-find-lab -f compose.lab.yml up --build -d --force-recreate
```

Open [Agent testing](http://127.0.0.1:3100/agent) and choose one scenario. Compare the viewer’s answers with each of the six fixed candidates using the arrows or the name selector. Built-ins are read-only. New scenario copies the selected viewer into an editable form and saves a separate named scenario. Use fictional data only. To revise a saved scenario, create another copy.

Run settings defaults to three trials of the selected scenario. Confirming the run authorizes paid requests. Each invalid response can trigger one additional request. Browsing profiles, switching trials and downloading reports make no model calls. Saved runs from earlier multi-scenario evaluations are separated by scenario in the browser. The command-line tool still supports all scenarios.

Choose any trial to see tied ranks, exclusions, the agent’s explanation and the individual pair comparisons. The scenario report pools comparable pairs across valid trials. Download report creates an offline HTML document with all six profiles and all trials for the selected scenario. Use the browser print dialog to save it as PDF.

The dashboard invokes scripts/evaluate_roommates.py through its Python entry points. It prepares a manifest and calls the CLI with --resume to run pending trials against the six fixed candidates. One job runs at a time. Closing the tab does not interrupt a job. After a container restart, resume an interrupted job if the source hashes still match. Completed and failed trials are skipped. Start a new run after correcting invalid credentials.

The lab_reports Docker volume keeps custom scenarios and reports across restarts and normal compose down. Removing the volume deletes its history. The evidence ZIP contains the original CLI manifest and the selected scenario’s inputs, prompts, raw responses, request IDs when available, parsed results, diagnostics and metrics. Git metadata is unavailable inside the image, so use the manifest source hashes. Review artifacts before sharing. A failed request or dry run is not agent evidence.

## Test edited profiles

1. Select Sofia → Avery, then Noise. Follow the highlighted column of the production preference and answer matrices. The example contributes 0.50. Switch to Mutual to see both directions. Click Casey in Sofia's row to see the smoking requirement.
2. Make noise required, then reset Sofia. Try different budgets or dates in More habits and housing. Housing compares shared plans. City must match even when everything else is flexible. A required answer must reach a fit of 1. Visitor bands are weekly limits, and smoking outside can satisfy an outside-only preference. Actual answer labels, the order of cleanliness columns, and numerical scores can differ from the illustrations.
3. Open [Edited profiles](http://127.0.0.1:3100/agent/custom) to choose a viewer and preview the shuffled input. Run agent test sends a single paid request for four candidates using the configured model and a 45-second SDK timeout. Edits invalidate the result but cannot cancel provider charges.
4. Click a candidate on either side. Inspect matrix opens the selected pair. Return to the report and download JSON before editing, reshuffling or reloading. Only profiles persist. The report includes the run ID, settings, full synthetic inputs, request, opaque ID mapping, response, available provider metadata, scores, directional assessments and comparison metrics. Keep inputs fictional.
5. For an external participant, supply only the message and schema under Preview blind input. Paste the returned object into Use an external agent’s response. Run IDs and all candidate IDs must match, with a reason for each. Use the same open preview throughout. Imported responses are labeled separately and cannot independently verify provenance.

Ranks use ordinal tiers. Equal candidates share a position. Eligibility agreement compares status for all four candidates. Same rank compares tier positions among candidates ranked by both systems. No shared candidates means no same-rank rate. Directional cells test the row owner's requirements. City and both directions gate mutual results. Missing and skipped fields do not count as numeric zeros.

## Checks

With repository backend test dependencies installed, run

```sh
PYTHONPATH=lab:scripts backend/.venv/bin/python -m pytest -q lab/tests
```

The optional browser test needs Chrome and Playwright. With the lab running, install Playwright in a temporary directory if needed.

```sh
qa=$(mktemp -d)
npm install --prefix "$qa" playwright
NODE_PATH="$qa/node_modules" node lab/tests/browser.mjs
```

The test uses an isolated browser context, synthetic answers and no live requests. It writes screenshots to /tmp/rfl*.png.

## Shared access over HTTPS

For a hosted lab, set `LAB_PUBLIC_HOST` to the public hostname and
`LAB_ACCESS_KEY` to a random secret of at least 16 characters in the lab
environment. Keep these settings outside Git. A reverse proxy must serve
`/lab/` over HTTPS, strip the prefix before forwarding to port 3100,
preserve the public Host header and rate-limit POST requests to `/lab/unlock`.
Keep port 3100 bound to loopback. Without a public host the local setup
accepts only localhost and 127.0.0.1 and does not ask for a key.

The shared key grants access to the entire lab, including saved evidence,
scenario creation and paid requests when OpenAI is configured. Sessions
expire after eight hours or when the single Gunicorn worker restarts.
Use **Lock lab** to sign out. Rotate the key and recreate the container to
revoke all sessions. The single worker keeps the in-process evaluation lock
and job state consistent across requests.
