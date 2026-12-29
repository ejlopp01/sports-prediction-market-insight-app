#!/usr/bin/env bash
# Run every night by .github/workflows/pages.yml: counts newly finished games and saves the counts, if there are any new ones.
set -uo pipefail
cd "$(dirname "$0")"

if ! node snapshot.js; then
  git checkout -- played.json data
  echo "A feed didn't answer. Keeping the last counts." >&2
  exit 1
fi
# The reports in data/ go out with the app but aren't saved to the repository: they'd add a large change every night.
if git diff --quiet -- played.json; then echo "No new games."; exit 0; fi

git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git add played.json
git commit -q -m 'Add newly finished games to the red zone counts'
git push -q || { git pull -q --rebase --autostash && git push -q; }
