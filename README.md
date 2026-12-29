# Room Find

[![Room Find social preview — Live well together. Two mint keys on a shared ring.](frontend/public/images/social-preview.png)](https://roomfind.duckdns.org/)

## Docker setup

Install Docker with Docker Compose. Run these commands from the repository root.

```sh
cp -n .env.example .env
```

Edit `.env` and set `POSTGRES_PASSWORD` and `SECRET_KEY`. Use a URL-safe database
password and a random secret of at least 32 characters. Generate a secret with:

```sh
python3 -c 'import secrets; print(secrets.token_hex(32))'
```

Build the app, apply database migrations, and start the services:

```sh
docker compose up -d --wait db
docker compose build backend frontend
docker compose run --rm backend python -m flask --app app:create_app db upgrade
docker compose up -d --wait backend frontend
```

Open **http://127.0.0.1:3000**. Nginx serves the built React frontend and forwards
`/api/*` requests to `backend:5000` inside Docker. PostgreSQL runs at `db:5432`
inside Docker and is accessible at `127.0.0.1:5432` from your computer.

After pulling changes:

```sh
docker compose exec backend python -m flask --app app:create_app db upgrade
docker compose restart backend
docker compose up -d --build frontend
```

Rebuild the backend image with `docker compose up -d --build backend` if its
dependencies or Dockerfile change. This setup uses Flask's development server.

Stop the app with `docker compose down`. Database records remain in the
`postgres_data` volume; adding `--volumes` deletes that data. Changing `.env`
does not update credentials in an existing database volume.

## Seed simulated data

After setup and migrations, add the four fictional roommate profiles:

```sh
docker compose exec backend python -m flask --app app:create_app seed-roommates
```

For a local backend, run this from `backend/` with its virtual environment and
environment variables configured:

```sh
python -m flask --app app:create_app seed-roommates
```

Seeding adds Maya, Jordan, Priya, and Elena with sample housing and lifestyle
answers. It is safe to repeat: existing demo profiles and edits are preserved.
Demo profiles cannot log in. Register your own account and save your preferences
to receive eligible demo recommendations.

### Recommendation test fixtures

To create or reset Avery, Blake, Casey, Drew, Ellis, and Frankie in the configured
local development database, run from the repository root:

```sh
docker compose exec backend python -m flask --app app:create_app seed-recommendation-fixtures
```

For a local backend, activate `backend/.venv`, configure `DATABASE_URL` and
`SECRET_KEY` for your development database, and run from `backend/`:

```sh
python -m flask --app app:create_app seed-recommendation-fixtures
```

This command updates exactly six explicit demo identities (`sf_avery`, `sf_blake`,
`sf_casey`, `sf_drew`, `sf_ellis`, `sf_frankie`). Their stable email addresses are
`avery@room-find-fixtures.invalid`, `blake@room-find-fixtures.invalid`,
`casey@room-find-fixtures.invalid`, `drew@room-find-fixtures.invalid`,
`ellis@room-find-fixtures.invalid`, and `frankie@room-find-fixtures.invalid`.
It resets their profiles and questionnaire answers in one transaction, preserves
their IDs on reruns, and refuses collisions with other accounts. It neither resets
the database nor edits your account or the original four demo profiles. All six
are validated as onboarding-complete, cannot log in, and have distinct illustrative
portraits stored locally. Restart the backend once after installing this code to load the expanded
explicit visibility list; subsequent seed reruns only change database records.

All six search in **San Francisco, CA**. Their common baseline is Mission District,
$1,400–$1,650, June 1, 2027, 12 months, with every housing flag flexible. Personal
answers are tidy, noise `2`, early, no pets, friendly, non-smoker, daytime visitors
`1_2`, and overnight guests `never`. Their roommate noise preference is `2`,
flexible; other preferences are `no_preference` except Ellis's pet must-have.
The older general `guests` topic has a null personal answer and `no_preference`
for the roommate answer, so it does not contribute to these scores.

Sign in with **your existing account** at `http://localhost:3000`, select Edit all
preferences, and enter this viewer baseline:

- City: **San Francisco, CA**; neighborhood: **Mission District**.
- Budget: **$1,200–$1,500**; move-in: **June 1, 2027**; stay: **12 months**.
  Keep all housing must-haves flexible.
- Personal lifestyle answers: the common candidate baseline above.
- Roommate noise: **2 / Quiet on weeknights**, flexible. Overnight guest ceiling:
  **Up to 2 nights per week**, flexible. All other roommate preferences:
  **No preference** (pets and smoking label this **Yes, comfortable either way**).

Save each step and finish the review. Reset the discovery filters and select Best
compatibility. The existing move-in filter presets end in February 2027, so leave
that filter on **Any date** for these June fixtures. The expected baseline results
from the actual matcher are:

| Candidate | Override | Viewer → candidate | Candidate → viewer | Mutual score | Card |
| --- | --- | ---: | ---: | ---: | ---: |
| Avery | None | 100% | 100% | 100.00000000 | 100% |
| Ellis | Roommate pets `no_pets`, must-have | 100% | 100% | 100.00000000 | 100% |
| Blake | Personal noise `4` | 91.666667% | 100% | 95.65217391 | 96% |
| Casey | Budget $1,600–$1,800 | 91.666667% | 90% | 90.82568807 | 91% |
| Drew | June 15, 2027; 9 months | 87.5% | 85% | 86.23188406 | 86% |
| Frankie | Sunset; overnight guests `3_4` | 79.166667% | 80% | 79.58115183 | 80% |

Restore the viewer baseline before each independent experiment:

- Change only roommate noise to **4 / Sociable**: Blake becomes 100%, Avery becomes
  95.65217391%, reversing their order.
- Change only personal noise to **4 / Sociable**: both candidates' reverse fit
  falls from 100% to 90%; the viewer-to-candidate fit remains unchanged.
- Casey's $100 budget gap scores 0.50. Mark **Monthly budget** Must-have: only Casey
  ranks in the conflict group. The schema has separate flags, so this does not make move-in,
  neighborhood, or length of stay required.
- Change personal pets to **Yes, I have pets**, retaining no roommate pet preference:
  only Ellis moves to last place because of Ellis’s pet requirement.
- Drew's move-in comparison is 0.50 and length-of-stay comparison is 0.75.
- Frankie's overnight comparison is 0.75 (one excess frequency band). Mark the
  same overnight ceiling Must-have: only Frankie moves to last place.

These cases are covered by `backend/tests/test_recommendation_fixtures.py` using
the authenticated API and a temporary viewer in the isolated test database.
Scores average six flexible fields in the viewer direction and five in reverse.
Passed must-haves do not add weight; changing a flexible field to a passed must-have
can therefore also change surviving candidates' averages. Display rounding accounts
for the difference between the mutual score and card columns above.

## Local setup alternative

Use Python 3.12, Node.js 22.12+, and PostgreSQL 17. You can run only PostgreSQL
through Docker using `docker compose up -d --wait db` after configuring `.env`.
Stop the Docker backend and frontend first if they are running:

```sh
docker compose stop backend frontend
```

In a terminal at the repository root, configure and start Flask:

```sh
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-dev.txt
export DATABASE_URL='postgresql+psycopg://room_find:replace-me@127.0.0.1:5432/room_find'
export SECRET_KEY='replace-with-a-generated-random-secret-at-least-32-characters'
export SESSION_COOKIE_SECURE=false
python -m flask --app app:create_app db upgrade
python -m flask --app app:create_app run --debug --port 5000
```

Replace the database name, username, and password with your PostgreSQL values.
URL-encode special characters in credentials. `backend/.env.example` documents
these variables; it is not loaded automatically. Run `db upgrade` again when
schema migrations are added.

In another terminal at the repository root, start Vite:

```sh
cd frontend
npm ci
npm run dev
```

Open **http://127.0.0.1:5173**. Vite forwards `/api/*` requests to Flask on port
5000. To use another backend port, set `API_PROXY_TARGET` in `frontend/.env`,
using `frontend/.env.example` as a reference. Use one browser hostname consistently
so session cookies are not split between `localhost` and `127.0.0.1`.

## Check health

Check through the Docker frontend or directly against a local Flask server:

```sh
# Docker frontend and its API proxy
curl -i http://127.0.0.1:3000/api/health

# Local Flask backend
curl -i http://127.0.0.1:5000/api/health
```

A healthy API and database return HTTP 200 with `{"status":"ok"}`. Database
connection failures return HTTP 503. This check does not verify that migrations
have been applied.

For Docker service status and logs:

```sh
docker compose ps
docker compose logs --tail=50 backend frontend db
```

## Run tests

**Backend:** use the dedicated disposable PostgreSQL service. From the repository
root, with Python 3.12 installed:

```sh
docker compose -p room-find-tests -f compose.test.yaml up -d --wait
(
  cd backend
  python3.12 -m venv .venv
  source .venv/bin/activate
  python -m pip install -r requirements-dev.txt
  export TEST_DATABASE_URL='postgresql+psycopg://room_find_test:test-only-password@127.0.0.1:55439/room_find_test'
  python -m pytest
)
docker compose -p room-find-tests -f compose.test.yaml down
```

Tests apply migrations and clear the test database between cases. Use only the
specified test service, and do not run concurrent suites against it. GitHub Actions
also runs backend tests on pushes and pull requests to `main`.

**Frontend:** from the repository root:

```sh
cd frontend
npm ci
npm test
npm run build
```

`npm test` runs client, filtering, lifestyle, and compatibility tests, including
rendered recommendation cards, both empty states, and directional breakdowns.
The component tests use the existing Vite transform and React server renderer.
The build checks TypeScript and generates the frontend assets.

For a manual check, register a disposable account, save and reload profile answers,
complete setup, browse recommendations, then sign out and sign in again. Check
that the cards follow the API's score order, combine location/budget/date/lifestyle
and minimum-score filters, and reset to the full eligible list. Open a card and
check both directional comparisons, including missing answers and no preference.
Check the forms and profile comparisons at desktop and mobile widths. Test both
empty states: no eligible recommendations offers preference editing; filters that
hide eligible recommendations offer a reset.

## Roommate recommendations

`GET /api/recommendations` requires the existing signed-in session and returns
`{"recommendations": [...]}` with `Cache-Control: no-store`. No user ID parameter
is accepted. Unauthenticated requests return the usual JSON error with HTTP 401.
Discover ranks people who meet both sets of must-haves first. A confirmed
conflict on either side places a profile in the last group, even below a
passing profile with 0% flexible fit. Each group sorts by flexible compatibility
and then ID by default. Alternative sorts also keep conflicts last.
Missing required answers, different cities and unscorable pairs remain omitted.

The `/app` screen uses this endpoint as its source list. Neighborhood, monthly
budget, move-in date, lifestyle, and minimum compatibility filters operate together
on the complete response (the endpoint is not paginated). Neighborhood options
come from the eligible source list. Minimum compatibility compares the original
0–100 score before display rounding. Best compatibility preserves backend order;
name, budget, and move-in sorting are optional. Reset clears filters and sorting
without adding excluded candidates.

`/app/roommates/:id` loads the authorized detail and the viewer's housing preferences.
A conflict badge replaces the match percentage on cards. Details show whose
must-haves conflict, the flexible fit, and both directional breakdowns. Discovery URL filters
are retained on profile links and the back link. Authentication, loading, and retry
behavior use the existing API client and page patterns.

Each recommendation contains:

| Property | Meaning |
| --- | --- |
| `roommate` | The existing `/api/roommates/<id>` profile object, including housing, answers, lifestyle, and photo URL; no email or credentials |
| `mutual_score` | Unrounded flexible compatibility from 0 to 100 within each group |
| `viewer_to_candidate` | How well the candidate meets the signed-in viewer's preferences |
| `candidate_to_viewer` | How well the viewer meets the candidate's preferences |

Each direction includes `score` (0–1), `requirements_passed` (per direction), `assessed_flexible_count`, and `fields`. Field details contain `section`
(`housing` or `lifestyle`), `field`, `score` (0–1 or null), `is_requirement`,
`status`, and `included_in_average`. Lifestyle details also contain the directional
`preference` and the other person's `personal_answer`.

Statuses are `assessed` for a known flexible comparison, `passed` for a verified
must-have, `missing` for an unknown comparison, and `no_preference` for an explicit
unrestricted preference. `conflict` identifies a failed must-have in the last group. A missing must-have also excludes the
pair. Passed requirements, missing values, and explicit no-preference values add
no weight; an assessed zero does. If either direction has no flexible comparisons,
the pair is unscored and omitted. Otherwise the mutual score is
`100 * 2 * a * b / (a + b)`, or zero when either average is zero.

Example from `test_saved_answers_rank_visible_candidates` (profile properties and
remaining field details abbreviated here):

```json
{
  "recommendations": [
    {
      "roommate": {"id": 3, "full_name": "Jordan", "is_demo": true},
      "mutual_score": 100.0,
      "viewer_to_candidate": {
        "score": 1.0,
        "requirements_passed": true,
        "assessed_flexible_count": 1,
        "fields": [
          {"section": "housing", "field": "neighborhood", "score": 1.0,
           "is_requirement": false, "status": "assessed", "included_in_average": true}
        ]
      },
      "candidate_to_viewer": {
        "score": 1.0,
        "requirements_passed": true,
        "assessed_flexible_count": 1,
        "fields": [
          {"section": "housing", "field": "neighborhood", "score": 1.0,
           "is_requirement": false, "status": "assessed", "included_in_average": true}
        ]
      }
    }
  ]
}
```

That test returns Jordan (100), Priya (100), then Maya (0). The actual `fields`
arrays include all four housing comparisons followed by lifestyle topics in the
backend questionnaire's order, including unknown and skipped topics.

### Stored-answer mapping and rules

- Onboarding saves housing through `PATCH /api/preferences/housing` and each
  lifestyle pair through `PUT /api/preferences/lifestyle/<question_key>`.
  `housing_preferences` is one row per user; `lifestyle_preferences` is keyed by
  `(user_id, question_key)`. `login_required` resolves `session["user_id"]` to
  `g.user`. The route loads the viewer and visible candidates with `selectinload`
  for both relationships, then maps them once to plain inputs for the pure matcher.
- Registered users can discover each other once both have completed onboarding
  and the matcher returns a score after checking both sets of requirements.
  Matches can view profiles, photos, and questionnaire answers. The unranked
  roommate list also retains the full demo catalog and recommendation fixtures. Only
  other users with a nonempty matching search city are candidates. City and
  neighborhood comparison uses Unicode case folding and collapsed whitespace.
  City is always an eligibility filter, regardless of `city_is_requirement`, and
  never contributes an extra point to the average.
- Housing compares neighborhood, budget, move-in date, and lease length separately.
  Their flags are respectively `neighborhood_is_requirement`,
  `budget_is_requirement`, `move_in_is_requirement`, and `lease_is_requirement`.
  The frontend currently exposes neighborhood and budget toggles; all stored flags
  are honored. Housing values are shared plans rather than separate personal and
  roommate answers, so field scores are symmetric but weighting can differ.
- Budgets keep ORM `Decimal` amounts. Both endpoints of both ranges are needed;
  a partial range is unknown. Overlap, including touching endpoints, scores 1;
  otherwise the score is `max(0, 1 - gap / 200)`. Dates use
  `max(0, 1 - days_apart / 28)` with no allowance. Lease length scores
  `shorter / longer`; neighborhoods score 1 for equality and 0 otherwise.
- Lifestyle compares `roommate_answer` against the other's `own_answer`, with
  `is_requirement` applying only in that direction. Rank order comes from
  `preferences/questions.py`, never alphabetical sorting. Cleanliness, noise,
  and roommate dynamic use normalized rank distance. Daytime and overnight guests
  are separate maximum-frequency comparisons, losing 0.25 per excess band.
  Sleep uses exact categories, including `flexible`. Pets require `no_pets` when
  specified; smoking `outside_only` accepts `non_smoker` or `outside_only`, while
  `non_smoker` accepts only itself.
- The older `guests` topic still exists in the backend questionnaire but is absent
  from the current form. It uses exact category matching because it has no defined
  weekly maximum; its saved requirements are still checked. Missing rows and null
  answers remain unknown, separate from `no_preference`. Archived `legacy_answers`
  and personal profile details are not scored. Onboarding completion itself is not
  an additional gate: the actual saved comparisons determine eligibility.
- Scoring uses NumPy preference (`P`) and one-hot actual-answer (`A`) matrices,
  with explicit user-ID rows and questionnaire field column groups. Housing columns
  retain distinct normalized neighborhoods, exact Decimal budget ranges, dates,
  and lease lengths in the comparison pool. Required and unspecified preference
  groups are masked out of flexible scoring. Two vector products compute only
  viewer-to-candidate and candidate-to-viewer sums; field masks supply each
  direction's assessed-field denominator. Explanations use the same encoded fits.
- No schema migration is needed. Install the updated `backend/requirements.txt`
  in an existing virtual environment, or rebuild the backend Docker image, to add
  NumPy. Frozen pre-migration results in `backend/tests/fixtures/matching_baseline.json`
  cover eight seeded scenarios, with numeric tolerance of `1e-12` and exact
  eligibility and ranking checks in `test_matrix_baseline.py`.

## DB schema

![Room Find database schema](docs/db-schema.png)

| Table | Purpose | Relationship |
| --- | --- | --- |
| `users` | Credentials, profile details, and onboarding status | Primary key: `id` |
| `housing_preferences` | Location, budget, move-in, lease, and requirement flags | `user_id` references `users.id`; zero or one row per user |
| `lifestyle_preferences` | Personal answers, roommate expectations, and importance | `user_id` references `users.id`; one row per answered question, keyed by `(user_id, question_key)` |

Deleting a user cascades to their preferences. Null answers mean unanswered;
`no_preference` means explicitly unrestricted. `legacy_answers` archives older
combined answers. Question definitions live in Python. Alembic separately tracks
the applied migration in `alembic_version`.

The [models](backend/app/models.py) define the tables, and
[migrations](backend/migrations/versions/) version schema changes. To regenerate
the diagram from its [DOT file](docs/db-schema.dot), install Graphviz and run:

```sh
dot -Tpng -Gdpi=150 docs/db-schema.dot -o docs/db-schema.png
```

## Folder structure

```text
room-find/
├── .env.example                 # Docker configuration reference
├── compose.yaml                 # App services and database volume
├── compose.test.yaml            # Isolated test database
├── backend/
│   ├── app/__init__.py          # Flask application factory
│   ├── app/models.py            # Database models
│   ├── app/                     # API routes, validation, and demo seeding
│   ├── migrations/              # Database migrations
│   ├── tests/                   # Backend tests
│   └── requirements*.txt        # Python dependencies
├── frontend/
│   ├── src/                     # React pages, components, and API client
│   ├── public/                  # Images and favicon
│   ├── tests/                   # Frontend tests
│   ├── package.json             # Dependencies and npm commands
│   └── vite.config.ts           # Local development server and API proxy
├── deploy/nginx.conf            # Docker frontend serving and API proxy
├── docs/                        # API reference and diagrams
└── .github/workflows/backend.yml # CI and DigitalOcean deployment
```

## Blind simulated-viewer evaluation

The CLI in `scripts/evaluate_roommates.py` compares a blind simulated viewer's
choices with the actual `app.matching.match_candidates` service used by
`GET /api/recommendations`. It reads the original viewer and six candidates from
`backend/tests/fixtures/matching_baseline.json`; it does not access your account,
start Flask, or write to any database. An isolated authenticated-endpoint test
checks all five scenarios and verifies that these fixture answers still match
the seed definitions. The blind prompt asks the agent to rule out conflicts,
so the evaluation compares the first group only. Discover additionally passes
`include_conflicts=True` to show known conflicts after that group.

From the repository root, use the existing backend environment:

```sh
source backend/.venv/bin/activate
python -m pip install -r scripts/requirements-evaluation.txt
python scripts/evaluate_roommates.py --dry-run
```

The default dry run prepares all five scenarios and three repeats (15 payloads),
with real app scores and **no model calls**. Each invocation creates a new folder
under `evaluation_runs/` and prints its `report.md` path. These local artifacts
are ignored by Git. The report is plain Markdown suitable for Notion; raw JSON
artifacts preserve all effective answers, directional scores, unrounded mutual
scores, exclusions, shuffled IDs, request payloads, and response attempts.

No model provider is configured by the application. For live evaluations,
export `OPENAI_API_KEY` securely in your shell and select an OpenAI model that
supports JSON-schema structured output. `backend/.env.example` documents the
variables; it is a reference file and is not automatically loaded. You may use
`OPENAI_MODEL` instead of `--model`.

```sh
python scripts/evaluate_roommates.py --scenario baseline --repeats 1 --model MODEL_NAME
python scripts/evaluate_roommates.py --scenario all --repeats 3 --seed 42 --model MODEL_NAME
python scripts/evaluate_roommates.py --resume evaluation_runs/YOUR_RUN_DIRECTORY
```

Replace `MODEL_NAME` with your available model ID. A full live run makes 15
initial stateless requests and at most one extra request per invalid response.
SDK automatic retries are disabled; transport errors are recorded as failed
trials. `--max-completion-tokens` defaults to 4096. Raw responses are saved before
parsing, so `--resume` reuses completed answers, including responses saved just
before an interruption. Completed failures are also retained rather than
silently rerun. Resume requires unchanged source hashes and run configuration;
start a new evaluation to change either. Dry-run directories remain dry runs.

Scenario overrides live in `SCENARIOS` in `scripts/evaluation_core.py`. Add a new
entry using the same dotted questionnaire-field paths. Every scenario starts
from a fresh baseline copy; candidates remain fixed. The `competing_flexible_preferences`
scenario reports the observed Blake-versus-Drew outcome without supplying a
preferred winner to the model.

Ties use an absolute tolerance of `1e-9` on unrounded 0–100 app scores. The report
counts matching and reversed strict pair orders, agent-only ties, app-only ties,
and shared ties separately. Agreement divides matching orders only by pairs
both sides strictly order, with N/A for an empty denominator. Excluded and
unconfirmed are distinct. Failures and synthetic test responses never enter the
live report's metrics. This is simulated feedback, not a human-user study.

Run the evaluation checks with the dedicated test database (never the development
database):

```sh
python -m pip install -r backend/requirements-dev.txt
docker compose -p room-find-tests -f compose.test.yaml up -d --wait
TEST_DATABASE_URL='postgresql+psycopg://room_find_test:test-only-password@127.0.0.1:55439/room_find_test' \
  python -m pytest backend/tests/test_roommate_evaluation.py -q
```

The unit tests use explicitly synthetic responses, including a mock HTTP
transport through the real SDK; they do not make paid calls. The integration
checks use the normal authenticated test client and the project's guarded,
disposable PostgreSQL database. Without the optional evaluation dependencies,
the SDK transport test is skipped.

## Connection requests

Apply migrations with `python -m flask --app app:create_app db upgrade` before
running the updated backend. All connection endpoints use the existing signed
session and require the usual CSRF header on writes:

- `POST /api/connections` with `{"recipient_id": 123}` sends a request (201),
  or accepts the opposite pending request (200).
- `GET /api/connections` returns `incoming`, `outgoing`, and `accepted` lists.
- `POST /api/connections/<id>/accept`, `/decline`, or `/withdraw` takes `{}`.
  Only recipients can accept/decline; only senders can withdraw. Completed
  attempts cannot be changed. Declines and withdrawals permit a new attempt.

Recommendations now include `relationship`: `unconnected`, `pending` with an
`incoming`/`outgoing` direction, or `connected`, plus the connection ID. Profile
and photo reads also allow the other participant in an active request or
connection, even when a later preference change removes the match.

The `connections` table has an unordered partial unique index for pending and
accepted pairs, a self-request check, and valid-status constraints. Consistent
user-row locks serialize concurrent opposite requests and questionnaire updates.
`connection_events` keeps requests, acceptances (including automatic mutual
acceptance), declines and withdrawals. Each event references two immutable,
reusable `profile_snapshots` containing only matching questionnaire answers,
with exact budget amounts and dates. These are the server-current answers when
the action is processed, not a claim about an earlier browser rendering. Old
attempts and snapshots are retained after subsequent edits or requests. There
is no history mutation API, and no messages are stored in this behavioral data.

## Direct messages

The messaging migration creates `conversations` (unique `connection_id`) and
`messages`, and backfills one conversation per previously accepted connection.
New acceptance and mutual requests create the conversation in the same atomic
transaction as the connection event. Connection responses now include
`relationship.conversation_id` for immediate navigation.

Authenticated endpoints:

- `GET /api/conversations`: other participant, latest message and unread count.
- `GET /api/conversations/<id>/messages?limit=50`: latest page in chronological
  order, with `next_before_id` for older history. `before_id` and `after_id` are
  mutually exclusive; limits are 1–100. Poll using `after_id` and continue with
  `next_after_id` while `has_more` is true.
- `POST /api/conversations/<id>/messages` with `{"content": "Hello"}`: text of
  1–5,000 characters, sent as the signed-in user (201).
- `POST /api/conversations/<id>/read` with `{"through_id": 123}`: mark only
  incoming messages through a message actually displayed in that thread.
- `GET /api/conversations/unread-count`: total and per-conversation unread counts.

Every read/write is scoped to an accepted connection participant. Unrelated or
inactive threads return 404; all writes use CSRF. Message writes serialize on
the conversation row before assigning IDs, preserving forward polling cursors
across concurrent sends. Read receipts are idempotent and never mark the user's
own messages. Message content has no place in connection events or profile
snapshots; behavioral history remains unchanged when messages are sent.

The frontend's `/app/connections` page shows incoming, sent and accepted
relationships with authorized actions. Discover cards and profile pages display
Connect, Pending, Accept request or Message according to the server relationship.
Successful acceptance exposes a link using the newly created conversation ID;
failed writes leave the existing request available for retry. Profile pages use
the participant-scoped detail API and retain the existing compatibility tables
when a score is available, so a connection remains viewable after preferences
change.

Connections groups current requests, acceptances and the latest incoming message
per conversation by local date. The page refreshes every ten seconds while visible.
Incoming counts all pending requests even when Unread only is on. Ignore uses
the existing decline action. Sent requests and actions you took start as read.

Run the usual database upgrade before starting this version. Migration
`a7f31d285ac9` adds nullable `notification_read_at` timestamps to connections
and messages. An incoming request belongs to its recipient, and acceptance
resets the marker for the original sender. Existing incoming requests and
received acceptances start unread. Opening a conversation also clears its
message notification once the message is read.

`GET /api/connections?activity=1` includes incoming previews. The CSRF-protected
`POST /api/connections/read` takes arrays of notification IDs grouped by
`incoming`, `accepted` and `messages`. Mark all uses the whole loaded feed
across tabs. Only the current recipient’s matching IDs are updated. This leaves
newer activity, chat receipts, connection timestamps and history intact.

The `/app/messages` and `/app/messages/<conversation-id>` pages provide a
responsive conversation list and private message view. Summaries and the open
thread poll every five seconds, pausing while the tab is hidden and cleaning up
on navigation. Older history is loaded by cursor without duplicating messages;
new-message polling follows additional pages until caught up. Opening a visible
conversation marks incoming messages through the displayed cursor as read.

The composer sends plain text (Enter to send, Shift+Enter for a new line), keeps
its draft on failure, and only appends server-confirmed messages. The UI shows
loading, empty, unavailable and retryable error states, profile links, timestamps,
latest-message previews and unread badges. On small screens the conversation
list and thread are separate views with a back action.

Verification for this increment used the dedicated `room_find_test` database,
separate signed test-browser sessions for the viewer and seeded roommates, and
actual frontend/API requests. It covered connect/withdraw/accept/decline,
acceptance from a recommendation card, two-party messaging and polling, unread
receipts, a simulated failed send retaining the draft, older history with 56
messages, unauthorized access, and desktop/mobile layouts. Seeded accounts'
normal login restriction remains intact; no test login bypass was added to the
application. Automated checks are `python -m pytest` in the configured test
backend and `npm test` / `npm run build` in `frontend`.

## Profile questionnaire and Roommate Filters

`/setup` keeps the Your profile, Housing, Lifestyle, and Review sections.
Select an answer row to edit it; Save answer persists that field immediately.
Cancel or Escape discards the editor draft and returns focus to its row.
On mobile, the editor occupies the screen and keeps keyboard focus inside it.

`/app/filters` groups the saved housing and roommate expectations under Housing
and Lifestyle. It reads and writes the same preferences as Profile. Priority
controls appear inside the editor after a valid restrictive preference is chosen;
Save preference saves the answer and priority together. Cleared lifestyle answers
and No preference keep their existing non-required meaning. Personal habits remain
independent of roommate expectations. Profile does not expose priority controls.
The discovery sidebar still provides the existing URL-based browsing filters.

This redesign uses the existing API endpoints, answer options, input types, and
matching engine. No database migration or additional dependency is required.

Profile setup advances with **Next** through Your profile, Housing, and Lifestyle;
**Find my matches** appears on Review. The account menu uses your uploaded photo
(with a person icon when none is available), and saving a photo updates it immediately.
Questionnaire icons distinguish personal details and lifestyle topics.

Public entry pages wait for the cookie session check on refresh. Signed-in visitors
to the landing, login, or registration page return to Discover, including on browser
back navigation. Pages restored from the browser cache recheck the session; connection
failures show a retry action instead of asking for credentials.

Personal Lifestyle and its Review list show only your own answers, once per topic.
Roommate Filters shows only the corresponding roommate preferences, with direct
questions and a section introduction. Existing question keys (including the existing
roommate dynamic topic), answer choices, saved data, requirements, and matching
calculations are unchanged. Required roommate answers still need to be completed
in Roommate Filters before onboarding can finish.

## Matching lab

Explore the production scoring matrices and compare blind rankings with editable, fictional profiles. See the [isolated matching lab guide](lab/README.md) for startup, OpenAI evaluations, JSON imports and downloadable reports. The normal application startup stays independent.

## Continuous deployment

The Room Find CI/CD workflow tests pull requests to `main` and pushes to
`main`. It runs the backend suite against disposable PostgreSQL, the offline
lab tests, frontend tests and a production frontend build. A successful push
to `main` deploys the app and lab at https://roomfind.duckdns.org. Check
GitHub Actions for progress and the deployed commit. Re-run a failed job
after fixing a transient server problem. Superseded commits are skipped.

The GitHub `production` environment allows only the `main` branch. It holds
the secret `DROPLET_DEPLOY_KEY` and variables `DROPLET_HOST` and
`DROPLET_KNOWN_HOSTS` (the pinned SSH host entry). Application secrets stay
on the Droplet. The deployment account's restricted SSH key invokes only
`sudo -n /usr/local/sbin/roomfind-deploy`. That root-owned executable is
installed separately from `deploy/deploy.sh`. Review changes to it before
reinstalling it on the host. Treat push access to main as production access.

The script fast-forwards /opt/room-find, builds images sequentially, upgrades
the database, starts healthy services and checks HTTPS and lab access control.
It keeps both Compose projects' named volumes. The server's
`/etc/room-find/compose.override.yaml` selects the backend production build
target, removes the development bind mount and enables secure cookies.
`/etc/room-find/lab.override.yml` loads the private lab access settings.
The last verified SHA is recorded in `/var/lib/roomfind-deployed-sha`.
There is no automatic rollback of database migrations. Back up PostgreSQL
before deploying destructive schema changes.
