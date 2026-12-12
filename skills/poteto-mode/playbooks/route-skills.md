### Route skills

Internal automatic routing. Do not ask the operator to name a skill and do not wait for one. Follow the 7 steps in order.

Step 1 — Load index first, no SKILL reads yet. Read `<pstack>/skills/find-skills/routing-index.json` in full. Do not open any `skills/<name>/SKILL.md` in this step. Record the index version.

Step 2 — Apply dsh.md three-row routing test first, forcing figure-it-out and recording the row. Before any scoring, apply the three-row test from `docs/harness/dsh.md` (Unattended, Cross-cutting, Contract change). Any one row that holds sends the task to `figure-it-out`, even when a narrower playbook also looks close. Record which row decided, or `row: none`. A caller-wide migration is cross-cutting even when behavior is identical and is never the `refactoring` playbook. The route is decided before the first write.

Step 3 — Score +1 per trigger, -999 per exclusion, cheapest wins, keep 1 to 3, drop principle and setup kinds. Score each index entry +1 per trigger match and -999 per exclusion match; exclusion beats trigger. Cheapest cost wins ties (low beats medium beats high). Keep 1 to 3 survivors. Drop kind principle and kind setup entries from activation; principles are never activated alone and setup never routes task work.

Step 4 — Activate by reading at most 3 full SKILL.md files, trusting file over index. Read at most 3 surviving `skills/<name>/SKILL.md` files in full. Trust-skill-over-index: when the file disagrees with the index, the file wins. If the file says the skill does not apply, drop it.

Step 5 — Apply poteto-help Close-calls with one-line reason per pick and reject. Open `skills/poteto-help/SKILL.md` Close-calls and disambiguate: how vs why vs teach, arena vs swarm, interrogate vs blast-radius, recall vs ketchup, figure-it-out vs Autonomous run, correct vs no-prose. Give a one-line reason for each pick and each reject.

Step 6 — Emit routed names plus reasons plus rejected with exclusion or empty line. Emit the routed/rejected handoff line: `Routed: <names plus reasons>. Rejected: <names with exclusion or empty line>.` If no skill survives, emit `Routed: empty.` with reasons and proceed with the playbook match alone.

Step 7 — Vacuum fallback line with no external search, install, or leaderboard without explicit operator order. When the index yields nothing, emit `Routed: empty — vacuum fallback, no external search without explicit operator order.` Do no external search, do no install, do no leaderboard lookup without explicit operator order.
