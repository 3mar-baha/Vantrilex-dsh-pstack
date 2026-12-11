# pstack in DeepSeek Harness

pstack skills use Cursor names. In DeepSeek Harness, read this file once per session, then
map each Cursor name in a skill with the tables below. `<pstack>` means the folder that
holds `skills/` and `docs/` — the installed bundle directory. If a Cursor field has no row,
drop it and say so. Never pass a field or value the tool schema rejects.

Nothing here changes what a skill asks for. It changes only the name of the thing that
does it, with one named exception: the routing test below. Upstream leaves "large,
cross-cutting, or unattended" to judgment, and on this harness that judgment routed a
documented no-playbook task to `refactoring` twice. The test makes the choice countable.

## Routing when no playbook fits

Decide the route before the first `write` or `edit`, and say which row decided. Any one row
that holds sends the task to `figure-it-out`, even when a narrower playbook also looks close.

| row | test | example that trips it |
| --- | --- | --- |
| Unattended | the operator says they are leaving, will review it after the fact, or asks you not to stop | "I want to trust it was done right when I am back" |
| Cross-cutting | the change edits a caller in another file, or deletes or replaces a module that other files import | a store swap that rewrites two callers and deletes the old store |
| Contract change | a caller outside the file you edit must change to keep working, because a signature, a sync/async boundary, or an error mode moved | callers that must now `await` |

When none of the three holds, the task is focused: open the narrower playbook and do not open
`figure-it-out`.

Two rules bind the table.

- A migration that rewrites every caller is cross-cutting even when behavior is identical.
  Behavior-preserving is not the same as focused, and `refactoring.md` itself says large or
  cross-cutting structural work belongs to `figure-it-out`. A caller-wide migration is never
  the `refactoring` playbook.
- Do not open a narrower playbook first and switch after code. The route is decided before
  the first write, so a later change of mind cannot rescue a wrong start.

When `figure-it-out` is the route, open `skills/figure-it-out/SKILL.md` and put its five
phase todos in the list before any code: A Frame, B Design the workflow, C Run the loop,
D Keep the audit trail, E Verify and hand back. Phase D's artifact is the decision-trail
`.tsv`. The build gate checks the route, the five phases, and that trail, so a run that skips
one fails rather than reporting success.

## Tools

| Cursor | DeepSeek Harness |
| --- | --- |
| `Task` | `subagent`. It returns a name immediately, runs in the background, and delivers a completion notice. For many independent pieces, `workflow` runs a script that fans out. |
| `AskQuestion` | `ask_user_question`. Use it for a question the operator must answer. It asks a question rather than requesting an approval, so do not skip it just because approval prompts are off in this session; that a disabled policy leaves this tool working is not something this port has exercised. |
| Open a todolist, or copy steps into the todolist tool | `todo_write`. Each call replaces the whole list, so send every item every time. |
| Run another pstack skill (`/name` or "the **name** skill") | Read `<pstack>/skills/<name>/SKILL.md` with the `read` tool and follow it, and read `<pstack>/skills/poteto-mode/playbooks/<title>.md` for a playbook. The bundle registers all 59 skills, but 58 carry `disable-model-invocation`, so the `skill` tool refuses them and reading the file is the route. When you tell the user to type it, write `/name`. |
| `Grep`, `Glob` | `grep` and `glob`. |
| A shell command written for bash | `pwsh` on Windows. Translate the command; when a shipped script needs bash, run `bash -lc '<script>'`. If a Unix-only tool has no equivalent, use the skip line below. |

## Subagent fields

| Cursor | DeepSeek Harness |
| --- | --- |
| `subagent_type: generalPurpose` | A plain `subagent` with no provider or model, so it inherits this session's route. |
| `poteto-agent`, `comment-sicko` | A `subagent` whose brief carries the wrapper. DSH has no named subagent types, so the brief is the type: its first line is `Read <pstack>/skills/poteto-mode/SKILL.md in full, including its inline Principles index, before doing any work.`, then the kickoff and this file's absolute path. For `comment-sicko`, use `<pstack>/agents/comment-sicko.md` as the brief. |
| The `model:` line in `poteto-agent`'s file | It holds a Cursor slug. Pass `provider`, `model`, and `reasoning_effort` on every `subagent` call that carries the `poteto-agent` brief, mapped with the Models table, so that slug never reaches the API. |
| `readonly: true` | No flag exists. The brief says "read-only: do not edit files and do not run a command that writes", and you check `git status --porcelain` afterwards. |
| `readonly: false` | A plain `subagent`. |
| `environment: "cloud"` | Call `create_worktree` first, name the branch or commit in the brief, then run the subagent with `cwd` set to the new checkout. DSH has no cloud agents. |
| `cloud_base_branch: <b>` | `create_worktree` with `from: <b>`. |
| `run_in_background: true` | Omit. Every `subagent` runs in the background and notifies you when it finishes. |
| `resume` | `subagent_fork` inherits this conversation, which is not the same state. When the state that matters lives in the child, spawn a fresh `subagent` and paste the earlier result into its brief. |
| `file_attachments` | List the paths in the brief. |

## Models

| Cursor | DeepSeek Harness |
| --- | --- |
| `claude-<family>-<version>-<effort>[-fast]`, such as `claude-opus-5-5-xhigh` | A route this session is authorized for: pass `provider`, `model`, and `reasoning_effort`. Call `list_subagent_models` to see the authorized providers, their models, and each model's efforts. Drop `-fast`. |
| A `gemini-*`, `grok-*`, or other non-Claude slug | Omit `provider` and `model` so the agent runs on the session model, and say so. |
| `auto` or `inherit-parent` | Omit `provider` and `model`. |
| The `pstack-models.mdc` rule, `~/.cursor/rules/pstack-models.mdc` | A `# pstack models` section in `~/.dsh/AGENTS.md`, DSH's always-applied user instruction file, so its role lines are already in context in every new session. If they are not, read that section. If the section or the role's line is missing, use the skill's default slug. |
| A role value `<model> <effort>`, such as `opus high` | `model` and `reasoning_effort`. |

## setup-pstack

DSH loads `~/.dsh/AGENTS.md` into every session, so `setup-pstack` writes its rule there.
Follow its steps with these changes:

- Detect. `list_subagent_models` with no argument lists the authorized providers; with a
  provider it lists that provider's models; with a provider and a model it lists that
  model's reasoning efforts. A real route is `<provider>/<model> <effort>`, such as
  `opencode-go/deepseek-v4.1-flash high`. The effort is the last token, so the budget step
  works as written.
- Defaults. Map each default slug with the Models table. A default whose family has no
  authorized route falls back to the session's route, and you record that substitution in
  the file so the operator can see it.
- Write. Open `~/.dsh/AGENTS.md`, replace only its `# pstack models` section, and keep
  every other section byte for byte. Write the comment lines, the `# budget` line, and one
  line per role. Never write the role lines into a project `AGENTS.md`, `CLAUDE.md`, or a
  `.mdc` file.

## Paths

| Cursor | DeepSeek Harness |
| --- | --- |
| `.cursor/skills/`, `~/.cursor/skills/` | `.dsh/skills/`, `~/.dsh/skills/`. DSH discovers `<root>/<name>/SKILL.md` one level deep and nothing nested. |
| `~/.cursor/plugins/`, `.cursor-plugin/plugin.json` | `$DSH_PROFILE_DIR/node_modules/<package>` for an installed bundle. A bundle declares itself in `package.json` under `dsh.bundle.patch`. |
| `.cursor/rules/*.mdc`, always-applied rules | `AGENTS.md` in the project, and `~/.dsh/AGENTS.md` for the user. The model rule is the exception. See Models. |
| `https://github.com/cursor/plugins/blob/main/pstack/<path>` | `<pstack>/<path>` when that file exists. The bundle ships the skills, `docs/guide/`, and `README.md`. Read the local copy and never fetch it. Give the user the URL when they need a link. |
| Transcripts in `~/.cursor/projects/<slug>/agent-transcripts/` | `~/.dsh/sessions/<workspace-slug>/<session-id>/session.v4.jsonl.zstd`. The workspace slug is the absolute workspace path with each separator and punctuation mark replaced, wrapped in double dashes, so `D:\Downloads\plugin` is `--D-Downloads-plugin--`. In practice the most recently modified directory there is the running session; read the session header's `cwd` if the slug looks wrong. The file is zstd-compressed JSONL. Read it through `node <pstack>/scripts/dsh-transcripts.mjs`, which lists this workspace's sessions, searches their text, and prints one as text, so no archive reaches your context whole. Read only this workspace's folder. |

## Cursor-only features

DSH has no Cursor Automations, Bugbot, Cursor cloud agents, or built-in PR tool. When a step
needs one, put one line in your reply, `Skipped in DeepSeek Harness: <step>. <reason>.`, then
go on to the next step. Do not stop, ask, or retry. When a later step needs what the skipped
step made, such as a URL or a key, leave a placeholder and name it in the line.

| Cursor | DeepSeek Harness |
| --- | --- |
| Cursor Automations: routines, `update_state` routine calls, `api2.cursor.sh/automations` webhooks, routine wakes, and `SendToUser` secret requests | `schedule_create` with `target: this_session` and an rrule is the only recurring wake DSH has. Use it for a time-based heartbeat and skip a step that needs the routine, the webhook, or the wake itself, with the line. |
| Bugbot | No bot reviewer exists. Bugbot comments on a GitHub PR are ordinary review threads, so triage them with the forge command the step gives. Skip a step that starts, waits for, or configures Bugbot when the PR has no Bugbot check or comment. |
| Cursor cloud agents | `environment: "cloud"` maps to a worktree, as in Subagent fields. Skip a step that needs the cloud agent itself, such as its dashboard status or its own machine. |
| A built-in PR tool | Use the forge command that the step gives, such as `gh pr create` without `--draft`. That is not a skip, so write no line. |

## `/loop`

Cursor's `/loop` is a built-in with no DSH equivalent under that name. Map a request to loop
to `schedule_create` on `this_session` with an rrule at the interval the step names, and
repeat the step's own prompt in the scheduled message so each tick sees it. An event watcher
that should wake you early is a `subagent` that polls and messages you; the schedule is the
fallback heartbeat.

## Not in this tree

`automations/benny/` and `assets/` are not copied here, the same files upstream's own
Claude Code tree leaves out. `cursor-team-kit` (`/deslop`, `control-ui`, `control-cli`) is a
separate plugin and is not shipped with pstack on any harness.
