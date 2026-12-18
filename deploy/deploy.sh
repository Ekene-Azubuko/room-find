#!/bin/bash
# Install as a root-owned forced command outside the checkout. Only accept a SHA.
set -euo pipefail
read -r -t 15 sha
[[ $sha =~ ^[0-9a-f]{40}$ ]] || exit 2
exec </dev/null
exec 9>/run/lock/roomfind-deploy.lock
flock -w 600 9
cd /opt/room-find
test "$(git branch --show-current)" = main
git diff --exit-code --quiet && git diff --cached --exit-code --quiet || {
  echo "Tracked server changes would interfere with deployment." >&2
  exit 1
}
git fetch --no-tags origin main
if [[ $(git rev-parse FETCH_HEAD) != "$sha" ]]; then
  echo "Skipping superseded commit $sha"
  exit 0
fi
git merge --ff-only "$sha"
test "$(git rev-parse HEAD)" = "$sha"

# Preserve the existing Compose names, server-only credentials and persistent volumes.
app=(docker compose -p room-find -f compose.yaml -f /etc/room-find/compose.override.yaml)
lab=(docker compose -p room-find-lab -f compose.lab.yml -f /etc/room-find/lab.override.yml)
"${app[@]}" config --quiet
"${lab[@]}" config --quiet
# Serialize builds to keep memory bounded on the 1 GiB Droplet.
"${app[@]}" --parallel 1 build backend frontend
"${lab[@]}" build matching-lab
"${app[@]}" up -d --wait db
"${app[@]}" run --rm --no-deps backend python -m flask --app app:create_app db upgrade
"${app[@]}" up -d --no-build --wait backend frontend
# Nginx resolves the backend container address at startup.
"${app[@]}" exec -T frontend nginx -s reload
"${lab[@]}" up -d --no-build --wait
url=https://roomfind.duckdns.org
curl -fsS --retry 4 --max-time 12 "$url/api/health" | grep -q '"ok"'
curl -fsS --retry 4 --max-time 12 "$url/" | grep -q 'Room Find'
curl -fsS --retry 4 --max-time 12 "$url/lab/agent" | grep -q 'Open lab'
test "$(curl -sS --max-time 12 -o /dev/null -w '%{http_code}' "$url/lab/api/runs")" = 401
echo "$sha" > /var/lib/roomfind-deployed-sha
echo "Deployed and verified $sha"
