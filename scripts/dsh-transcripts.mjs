#!/usr/bin/env node

// Reads DeepSeek Harness session logs for the pstack skills that mine transcripts:
// `recall`, `correct`, `eval`, `session-pickup`, `automate-me`, `show-me-your-work`.
//
// A session log is `~/.dsh/sessions/<workspace-slug>/<session-id>/session.v4.jsonl.zstd`:
// JSONL where each record is its own zstd frame, concatenated. Node's zstd stream stops at
// the first frame, so this reader splits on the frame magic, decodes each frame, and prints
// a compact transcript. It never prints a raw archive, so a long session cannot fill the
// context window.
//
// Usage:
//   node dsh-transcripts.mjs list [--limit N]
//   node dsh-transcripts.mjs dump <session-id|prefix> [--json] [--max N]
//   node dsh-transcripts.mjs search <text...> [--session <id-prefix>] [--limit N] [--max N] [--json]
//   node dsh-transcripts.mjs last [--json]
//
// Exit 1 with a one-line reason when the workspace has no logs or the id is unknown.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { zstdDecompressSync } from "node:zlib";

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const LOG_NAME = "session.v4.jsonl.zstd";

/**
 * Split a concatenated-zstd buffer into decoded frames.
 * @param buffer - the whole log file.
 * @param stats - optional counters; `badFrames` counts frames the splitter could not decode.
 * @returns one UTF-8 string per frame, in order.
 */
export function splitFrames(buffer, stats) {
  const offsets = [];
  for (let at = buffer.indexOf(MAGIC); at !== -1; at = buffer.indexOf(MAGIC, at + 1)) offsets.push(at);
  const chunks = [];
  for (let index = 0; index < offsets.length; index += 1) {
    const start = offsets[index];
    const end = index + 1 < offsets.length ? offsets[index + 1] : buffer.length;
    try {
      const text = zstdDecompressSync(buffer.subarray(start, end)).toString("utf8");
      // A real frame always carries at least one record. An empty decode is a truncated or
      // alien frame that this decoder accepts silently, so it counts as unreadable too.
      if (text.trim() === "") {
        if (stats) stats.badFrames = (stats.badFrames ?? 0) + 1;
        continue;
      }
      chunks.push(text);
    } catch {
      // A frame the splitter cut short; the next boundary usually recovers the record.
      if (stats) stats.badFrames = (stats.badFrames ?? 0) + 1;
    }
  }
  if (stats) stats.frames = (stats.frames ?? 0) + offsets.length;
  return chunks;
}

/**
 * Decode a session log into records.
 *
 * A malformed frame or line is skipped so one bad record cannot hide the rest, but it is
 * counted: without the count, "found nothing" and "could not read it" look the same.
 *
 * @param buffer - the whole log file.
 * @param stats - optional counters, filled in place: `frames`, `badFrames`, `records`, `badLines`.
 * @returns parsed JSON records, in order, skipping any unreadable line.
 */
export function decodeSession(buffer, stats = {}) {
  const records = [];
  for (const chunk of splitFrames(buffer, stats)) {
    for (const line of chunk.split("\n")) {
      if (line.trim() === "") continue;
      try {
        records.push(JSON.parse(line));
      } catch {
        // Keep going: one bad line must not hide the rest of the session.
        stats.badLines = (stats.badLines ?? 0) + 1;
      }
    }
  }
  stats.records = (stats.records ?? 0) + records.length;
  return records;
}

const clip = (text, limit = 240) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
};

/** Text of a content part list or a plain string. */
function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (typeof part === "string" ? part : part?.text ?? part?.content ?? ""))
    .filter(Boolean)
    .join(" ");
}

/**
 * Render records as a compact, reviewable transcript.
 * @param records - decoded session records.
 * @param limit - max characters per rendered field.
 */
export function renderRecords(records, limit = 240) {
  const lines = [];
  for (const record of records) {
    const data = record.data ?? {};
    switch (record.type) {
      case "session":
        lines.push(`# session ${record.id} · ${record.cwd ?? ""} · ${new Date(record.createdAt ?? 0).toISOString()}`);
        break;
      case "session/title":
        lines.push(`# title ${clip(data.title, 120)}`);
        break;
      case "user/message":
        lines.push(`USER: ${clip(textOf(data.content ?? data.message?.content ?? data.text), limit)}`);
        break;
      case "assistant/message":
        lines.push(`ASSISTANT: ${clip(textOf(data.message?.content ?? data.content ?? data.text), limit)}`);
        break;
      case "tool/call":
        lines.push(`TOOL ${data.name ?? data.tool ?? "?"}: ${clip(data.arguments ?? data.input ?? "", limit)}`);
        break;
      case "tool/result":
        lines.push(
          `RESULT ${data.name ?? data.tool ?? ""}: ${clip(textOf(data.message?.content ?? data.content ?? data.output ?? data.text), limit)}`,
        );
        break;
      case "todo/write":
        lines.push(`TODO: ${(data.todos ?? []).map((todo) => `[${todo.status}] ${todo.content}`).join(" | ")}`);
        break;
      default:
        break;
    }
  }
  return lines.join("\n");
}

/**
 * Workspace folder name for a directory.
 *
 * DSH names the folder `--<encoded>--`. The encoding was derived from the ten folders this
 * machine already had, each matched against the `cwd` in its own session header:
 *
 *   D:\Downloads\plugin                  -> --D-Downloads-plugin--
 *   C:\Projects\Git-hub\Vantrilex Constellation
 *                                        -> --C-Projects-Git-hub-Vantrilex~0020Constellation--
 *   D:\Downloads\New folder (9)          -> --D-Downloads-New~0020folder~0020~00289~0029--
 *   D:\Downloads\يبللا                   -> --D-Downloads-~064A~0628~0644~0644~0627--
 *
 * So: letters, digits, `.`, `_` and `-` survive; a separator becomes `-`; the drive colon
 * disappears; every other code unit becomes `~` plus four uppercase hex digits. A character
 * outside these observations is unverified, which is why `findWorkspaceDir` falls back to
 * matching the recorded `cwd` instead of trusting the name.
 *
 * @param cwd - workspace directory.
 */
export function workspaceSlug(cwd) {
  const resolved = resolve(cwd);
  let encoded = "";
  for (let index = 0; index < resolved.length; index += 1) {
    const character = resolved[index];
    if (/[A-Za-z0-9._-]/.test(character)) encoded += character;
    else if (character === "\\" || character === "/") encoded += "-";
    else if (character === ":") continue;
    else encoded += `~${character.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`;
  }
  return `--${encoded}--`;
}

/** Sessions root, honouring DSH_HOME. */
export function sessionsRoot(home = process.env.DSH_HOME || join(homedir(), ".dsh")) {
  return join(home, "sessions");
}

/**
 * Resolve this workspace's session folder. The encoded name is tried first; when it does
 * not exist, folders are matched by the `cwd` recorded in their session headers, so an
 * encoding this reader guessed wrong degrades to a slower correct answer instead of "no
 * logs".
 * @param cwd - workspace directory.
 * @param root - sessions root.
 */
export function findWorkspaceDir(cwd = process.cwd(), root = sessionsRoot()) {
  const exact = join(root, workspaceSlug(cwd));
  if (existsSync(exact)) return exact;
  const target = resolve(cwd).toLowerCase();
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return exact;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = join(root, entry.name);
    for (const session of readdirSync(candidate, { withFileTypes: true })) {
      if (!session.isDirectory()) continue;
      const log = join(candidate, session.name, LOG_NAME);
      try {
        const header = decodeSession(readFileSync(log)).find((record) => record.type === "session");
        if (header?.cwd && resolve(header.cwd).toLowerCase() === target) return candidate;
      } catch {
        // A folder without a readable log proves nothing; keep looking.
      }
    }
  }
  return exact;
}

/**
 * List this workspace's sessions, newest first.
 * @param cwd - workspace directory.
 * @param options - `root` overrides the sessions root.
 */
export function listSessions(cwd = process.cwd(), options = {}) {
  const root = options.root ?? sessionsRoot();
  const dir = findWorkspaceDir(cwd, root);
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return { dir, sessions: [] };
  }
  const sessions = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const log = join(dir, entry.name, LOG_NAME);
    try {
      const stat = statSync(log);
      sessions.push({ id: entry.name, log, bytes: stat.size, modified: stat.mtime.toISOString() });
    } catch {
      // A session directory without a log is not readable state.
    }
  }
  sessions.sort((a, b) => b.modified.localeCompare(a.modified));
  return { dir, sessions };
}

const flattenText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

/** A flattened text window around a match, clipped with ellipses only when needed. */
function snippetAround(text, index, length, max) {
  const size = Math.max(max, length);
  if (text.length <= size) return text;
  const start = Math.max(0, Math.min(index - Math.floor((size - length) / 2), text.length - size));
  const end = start + size;
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

/**
 * Find records whose searchable text contains a term.
 * @param records - decoded session records.
 * @param term - literal, case-insensitive text to find.
 * @param max - max characters in a match snippet.
 * @returns one `{ kind, time, snippet }` per matching record, in record order.
 */
export function searchRecords(records, term, max = 240) {
  const needle = flattenText(term).toLowerCase();
  if (needle === "") return [];
  const limit = Number.isFinite(max) && max >= 0 ? Math.floor(max) : 240;
  const matches = [];
  for (const record of records) {
    const data = record.data ?? {};
    let kind;
    let text = "";
    switch (record.type) {
      case "session/title":
        kind = "TITLE";
        text = String(data.title ?? "");
        break;
      case "user/message":
        kind = "USER";
        text = textOf(data.content ?? data.message?.content ?? data.text);
        break;
      case "assistant/message":
        kind = "ASSISTANT";
        text = textOf(data.message?.content ?? data.content ?? data.text);
        break;
      case "tool/call": {
        kind = "TOOL";
        const name = data.name ?? data.tool ?? "";
        const args = typeof data.arguments === "string" ? data.arguments : String(data.arguments ?? data.input ?? "");
        text = `${name} ${args}`;
        break;
      }
      case "tool/result":
        kind = "RESULT";
        text = textOf(data.message?.content ?? data.content ?? data.output ?? data.text);
        break;
      case "todo/write":
        kind = "TODO";
        text = (data.todos ?? []).map((todo) => `[${todo.status}] ${todo.content}`).join(" | ");
        break;
      default:
        break;
    }
    if (!kind) continue;
    const flat = flattenText(text);
    if (flat === "") continue;
    const index = flat.toLowerCase().indexOf(needle);
    if (index === -1) continue;
    matches.push({ kind, time: record.time ?? null, snippet: snippetAround(flat, index, needle.length, limit) });
  }
  return matches;
}

/**
 * Search this workspace's session logs for a term, newest session first.
 * @param cwd - workspace directory.
 * @param term - literal, case-insensitive text to find.
 * @param options - `root` overrides the sessions root, `session` keeps ids with that prefix, `max` caps snippet size.
 * @returns `{ dir, sessions, matches }` with the decoded-session count and per-session matches.
 */
export function searchSessions(cwd = process.cwd(), term, options = {}) {
  const root = options.root ?? sessionsRoot();
  const { dir, sessions } = listSessions(cwd, { root });
  const prefix = options.session ?? "";
  const max = options.max ?? 240;
  const matches = [];
  const skipped = { unreadable: 0, badFrames: 0, badLines: 0 };
  let decoded = 0;
  for (const session of sessions) {
    if (prefix !== "" && !session.id.startsWith(prefix)) continue;
    const stats = {};
    let records;
    try {
      records = decodeSession(readFileSync(session.log), stats);
    } catch {
      skipped.unreadable += 1;
      continue;
    }
    decoded += 1;
    skipped.badFrames += stats.badFrames ?? 0;
    skipped.badLines += stats.badLines ?? 0;
    for (const match of searchRecords(records, term, max)) matches.push({ session: session.id, ...match });
  }
  return { dir, sessions: decoded, matches, skipped };
}

function parseArgs(argv) {
  const positional = [];
  const flags = new Set();
  const values = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const [key, inline] = arg.slice(2).split("=");
    if (inline !== undefined) values.set(key, inline);
    else if (["max", "limit", "session"].includes(key) && argv[index + 1] && !argv[index + 1].startsWith("--")) {
      values.set(key, argv[index + 1]);
      index += 1;
    } else flags.add(key);
  }
  return { command: positional[0] ?? "list", target: positional[1], positional, flags, values };
}

function main() {
  const { command, target, positional, flags, values } = parseArgs(process.argv.slice(2));
  if (command === "search") {
    const term = positional.slice(1).join(" ").trim();
    if (term === "") {
      console.error("missing search term; use search <text...>");
      process.exit(1);
    }
    const requested = Number(values.get("limit") ?? 20);
    const limit = Number.isFinite(requested) ? Math.max(0, Math.floor(requested)) : 20;
    const result = searchSessions(process.cwd(), term, {
      session: values.get("session"),
      max: Number(values.get("max") ?? 240),
    });
    if (flags.has("json")) {
      console.log(JSON.stringify(result.matches));
      return;
    }
    const label = (count, singular, plural) => `${count} ${count === 1 ? singular : plural}`;
    console.log(`# ${label(result.matches.length, "match", "matches")} across ${label(result.sessions, "session", "sessions")} for "${term}"`);
    for (const match of result.matches.slice(0, limit)) {
      console.log(`${match.session}  ${match.kind}  ${match.snippet}`);
    }
    if (limit < result.matches.length) {
      console.log(`# ${label(result.matches.length - limit, "match", "matches")} not shown`);
    }
    const skipped = result.skipped;
    const dropped = skipped.unreadable + skipped.badFrames + skipped.badLines;
    if (dropped > 0) {
      console.log(
        `# ${label(dropped, "unreadable record", "unreadable records")} skipped: ` +
          `${skipped.unreadable} session log(s) unreadable, ${skipped.badFrames} bad frame(s), ${skipped.badLines} bad line(s)`,
      );
    }
    return;
  }
  const { dir, sessions } = listSessions();
  if (command === "list") {
    if (sessions.length === 0) {
      console.error(`no session logs under ${dir}`);
      process.exit(1);
    }
    const limit = Number(values.get("limit") ?? sessions.length);
    console.log(`# ${dir}`);
    for (const session of sessions.slice(0, limit)) {
      console.log(`${session.id}  ${String(session.bytes).padStart(9)}  ${session.modified}`);
    }
    return;
  }
  if (command === "dump" || command === "last") {
    const session = command === "last" ? sessions[0] : sessions.find((entry) => entry.id.startsWith(target ?? ""));
    if (!session) {
      console.error(command === "last" ? `no session logs under ${dir}` : `unknown session "${target}" under ${dir}`);
      process.exit(1);
    }
    const records = decodeSession(readFileSync(session.log));
    if (flags.has("json")) {
      for (const record of records) console.log(JSON.stringify(record));
      return;
    }
    const max = Number(values.get("max") ?? 240);
    const rendered = renderRecords(records, max);
    if (rendered.trim() === "") {
      console.error(`session ${session.id} has no user, assistant, or tool records`);
      process.exit(1);
    }
    console.log(rendered);
    return;
  }
  console.error(`unknown command "${command}"; use list, dump <id>, last, or search <text>`);
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
