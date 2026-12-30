#!/bin/sh
# M11b T8: the Composer's UI matrix in Chromium through playwright-cli, with fixtures: no agent, no
# Electron, no Lokkit server. Each matrix runs on a fresh page and prints a PASS or FAIL line per check;
# the exit status is 1 if any check failed or a matrix didn't run. From a plain terminal (traps.md:
# Chromium can't start inside another sandbox): sh test/ui/composer/run.sh, or ONLY=edit sh … for one matrix.
# NESTED=1, inside a Lokkit session, turns Chromium's own sandbox off (nested.json). Only for this fixture page, which
# is Lokkit's own code on 127.0.0.1: never open anything else with it.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
port=${PORT:-47813}
# SESSION and PORT keep two runs on one Mac (two worktrees) from closing each other's browser or page.
session=${SESSION:-m11c}
cd "$root"
npx vite build --config "$here/vite.config.ts" --logLevel error
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$root/out/ui-composer" >/dev/null 2>&1 &
server=$!
trap 'status=$?; kill "$server" 2>/dev/null; wait "$server" 2>/dev/null || true; playwright-cli -s="$session" close >/dev/null 2>&1 || true; exit "$status"' EXIT
sleep 1
# playwright-cli keeps its logs in the folder it runs from: out/, never the checkout.
cd "$root/out/ui-composer"
page="http://127.0.0.1:$port/index.html"
# matrix <name> <query>: runs <name>.js on a fresh page.
matrix() {
	[ -z "${ONLY:-}" ] || [ "$ONLY" = "$1" ] || [ "shots-$ONLY" = "$1" ] || return 0
	playwright-cli -s="$session" goto "about:blank" >/dev/null
	playwright-cli -s="$session" goto "$page$2" >/dev/null
	result=$(playwright-cli -s="$session" run-code "$(cat "$here/$1.js")" | sed -n 2p | sed 's/^"//; s/"$//; s/\\n/\
/g; s/\\"/"/g')
	printf '── %s\n%s\n' "$1" "$result"
	case "$result" in *FAIL*) failed=1 ;; *PASS*) ;; *) failed=1 ;; esac
}
if [ -n "${NESTED:-}" ]; then playwright-cli -s="$session" open "about:blank" --config "$here/nested.json" >/dev/null
else playwright-cli -s="$session" open "about:blank" >/dev/null; fi
failed=0
for run in "held|#held" "own|" "lists|" "working|?status=working" "snippets|" "slow|?slow" "edit|?edit" "sessions|?app" "offers|?app" "following|?app" "commands|?app" "foot|?app" "open|?app&open=saved" "plan|?app" "orders|?app" "groups|?app"; do
	name=${run%%|*}
	matrix "$name" "${run#*|}"
done
# Their own lines: Welcome and agents with the first message, the Usage panel, icon buttons, the agent picker, and Plans and notes.
matrix setup "?app&open=none"
matrix usage "?app"
# The Git pane and its branch list (GitPane.md), with their screenshots in out/ui-composer/shots.
matrix git "?app&pane"
matrix icons "?app"
matrix picker "?app&usage=near,reached"
matrix library "?app"
# The worker window on its own fixtures (app.tsx's `?app&window`), with its screenshots in out/ui-composer/shots.
matrix window "?app&window"
# Review's update rows: how a conflict was fixed (BuildReview.md), with their screenshots.
matrix updates "?app&window&updates"
# Chat previews: every row kind closed, opened, wrapped and copied (app.tsx PREVIEWS).
matrix previews "?app&previews"
# Settings, over a project and over the open screen (Settings.md), its screenshots in out/ui-composer/shots, and its snippets.
matrix settings "?app"
matrix shots-settings "?app"
matrix settings-snippets "?app"
# The cards in a conversation that wait for one click (ApprovalCards.md), with their screenshots.
matrix approvals "?app"
matrix connections "?app"
matrix split "?app"
matrix sign-in "?app"
# Project tabs: the strip and the overlay, each alone on fixtures (app.tsx).
matrix strip "?strip"
matrix overlay "?overlay"
exit "$failed"
