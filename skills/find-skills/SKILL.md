---
name: find-skills
description: Internal automatic routing for pstack skills via a local index. Maps tasks to skills without asking. Use for internal automatic routing only.
disable-model-invocation: true
---

# Find skills (internal routing)

In DeepSeek Harness, read [the DSH adapter](../../docs/harness/dsh.md) once per session before you follow this skill.

This skill is internal-only routing. It performs no external search and no install. It never lists skills to the operator and never asks the operator to name a skill. It runs Discovery then Activation then Execution, index-first.

## Discovery

Read `routing-index.json` in this folder first. Do no SKILL.md reads in this phase. The index is the only source for candidates. This is index-first routing.

## Activation

Score each entry: +1 per trigger match, -999 per exclusion match. Exclusion-beats-trigger always (exclusion-beats-trigger). Cheapest cost wins ties (low beats medium beats high). Keep 1 to 3 activations; max 3 activations. Drop kind principle and kind setup entries from activation: principles are kind principle, never activated alone. Read at most 3 full SKILL.md files for the survivors. Trust-skill-over-index: when the file disagrees with the index, the file wins (trust-skill-over-index).

## Execution

Apply poteto-help Close-calls disambiguation with a one-line reason per pick and per reject. Emit the routed/rejected handoff line: `Routed: <names plus reasons>. Rejected: <names with exclusion or empty line>.` If no candidate survives, emit `Routed: empty.` with reasons and proceed with the playbook match alone.

Step 7 vacuum fallback: when the index yields nothing, emit `Routed: empty — vacuum fallback, no external search without explicit operator order.` Do no external search, do no install, do no leaderboard lookup without explicit operator order.
