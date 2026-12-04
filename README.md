# Room Find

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
An empty list means no visible pair has both verified requirements and two
assessable directional averages.

The `/app` screen uses this endpoint as its source list. Neighborhood, monthly
budget, move-in date, lifestyle, and minimum compatibility filters operate together
on the complete response (the endpoint is not paginated). Neighborhood options
come from the eligible source list. Minimum compatibility compares the original
0–100 score before display rounding. Best compatibility preserves backend order;
name, budget, and move-in sorting are optional. Reset clears filters and sorting
without adding excluded candidates.

`/app/roommates/:id` reloads recommendations and the viewer's housing preferences.
It displays only a currently eligible recommendation, using its mutual score and
the backend's field results in two clearly labeled directional breakdowns. An old
link to an excluded candidate shows an unavailable message. Discovery URL filters
are retained on profile links and the back link. Authentication, loading, and retry
behavior use the existing API client and page patterns.

Each recommendation contains:

| Property | Meaning |
| --- | --- |
| `roommate` | The existing `/api/roommates/<id>` profile object, including housing, answers, lifestyle, and photo URL; no email or credentials |
| `mutual_score` | Unrounded number from 0 to 100; sort descending, with ascending roommate ID for ties |
| `viewer_to_candidate` | How well the candidate meets the signed-in viewer's preferences |
| `candidate_to_viewer` | How well the viewer meets the candidate's preferences |

Each direction includes `score` (0–1), `requirements_passed` (true for returned
pairs), `assessed_flexible_count`, and `fields`. Field details contain `section`
(`housing` or `lifestyle`), `field`, `score` (0–1 or null), `is_requirement`,
`status`, and `included_in_average`. Lifestyle details also contain the directional
`preference` and the other person's `personal_answer`.

Statuses are `assessed` for a known flexible comparison, `passed` for a verified
must-have, `missing` for an unknown comparison, and `no_preference` for an explicit
unrestricted preference. Internally, `conflict` identifies a failed must-have;
those pairs never appear in the response. A missing must-have also excludes the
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
- Visibility remains restricted to the four recognized demo identities, matching
  existing discovery and detail routes. Other real accounts remain private. Only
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
└── .github/workflows/backend.yml # Backend CI
```
