// Behavior tests for the transcript CLI's `search` feature, written before it exists.
//
// Every fixture on disk is a real concatenated-zstd log, the same shape DSH writes, so
// these tests exercise the decoder, the session walk, and the CLI rather than a mock.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { zstdCompressSync } from "node:zlib";

import * as transcripts from "../scripts/dsh-transcripts.mjs";

const { searchRecords, searchSessions, workspaceSlug } = transcripts;

const SCRIPT = fileURLToPath(new URL("../scripts/dsh-transcripts.mjs", import.meta.url));
const TEMP = mkdtempSync(join(tmpdir(), "dsh-transcripts-"));

after(() => rmSync(TEMP, { recursive: true, force: true }));

/** Write records as concatenated zstd frames at `<root>/<slug>/<id>/session.v4.jsonl.zstd`. */
function writeLog(root, cwd, id, records, modified) {
  const dir = join(root, workspaceSlug(cwd), id);
  mkdirSync(dir, { recursive: true });
  const frames = records.map((record) => zstdCompressSync(Buffer.from(`${JSON.stringify(record)}\n`)));
  const log = join(dir, "session.v4.jsonl.zstd");
  writeFileSync(log, Buffer.concat(frames));
  const stamp = new Date(modified);
  utimesSync(log, stamp, stamp);
  return log;
}

const header = (cwd, id) => ({ type: "session", id, cwd, createdAt: "2026-01-01T00:00:00.000Z" });

test("counts unreadable frames and lines instead of hiding them", () => {
  const good = zstdCompressSync(Buffer.from(`${JSON.stringify(header("D:\\work", "aaaa"))}\n`));
  // Truncated, and a frame header followed by junk. The decoder returns empty text for both
  // instead of throwing, so an empty decode has to count as unreadable.
  const truncated = good.subarray(0, 6);
  const junk = Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x01, 0x02, 0x03]);
  // A frame that decodes but holds an unterminated JSON object.
  const badLine = zstdCompressSync(Buffer.from('{"type": "session"\n'));
  const stats = {};
  const records = transcripts.decodeSession(Buffer.concat([good, truncated, junk, badLine]), stats);
  assert.ok(records.length >= 1, "the readable records must survive");
  assert.equal(stats.badFrames, 2, "truncated and junk frames are both unreadable");
  assert.equal(stats.badLines, 1, "an unterminated line is counted, not swallowed");
});

test("a search over a corrupted log reports what it could not read", () => {
  const root = join(TEMP, "corrupt-root");
  const log = writeLog(root, "D:\\corrupt", "cccc", [header("D:\\corrupt", "cccc")], "2026-01-01T00:00:00.000Z");
  writeFileSync(log, Buffer.concat([Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x09, 0x09, 0x09])]));
  const result = searchSessions("D:\\corrupt", "anything", { root });
  assert.equal(result.matches.length, 0);
  assert.equal(result.skipped.badFrames, 1, "the unreadable frame must be counted, not swallowed");
});

test("searchRecords finds a case-insensitive term in user and assistant text", () => {
  const records = [
    header("D:\\work", "aaaa"),
    { type: "session/title", time: "2026-01-01T00:00:01.000Z", data: { title: "Planning notes" } },
    { type: "user/message", time: "2026-01-01T00:00:02.000Z", data: { content: "Please find the ZEBRA token" } },
    {
      type: "assistant/message",
      time: "2026-01-01T00:00:03.000Z",
      data: { message: { content: [{ type: "text", text: "The zebra is in the second drawer." }] } },
    },
    { type: "assistant/message", time: "2026-01-01T00:00:04.000Z", data: { content: "Nothing useful here." } },
  ];

  const matches = searchRecords(records, "zEbRa");

  assert.deepEqual(matches.map((match) => match.kind), ["USER", "ASSISTANT"]);
  for (const match of matches) assert.match(match.snippet, /zebra/i);
  assert.equal(matches[0].time, "2026-01-01T00:00:02.000Z");
});

test("searchRecords finds a term inside a tool result and rejects an absent term", () => {
  const records = [
    {
      type: "tool/result",
      time: "2026-01-01T00:00:01.000Z",
      data: { message: { content: [{ type: "text", text: "Build finished with EXIT code 0" }] } },
    },
  ];

  const matches = searchRecords(records, "exit code");

  assert.equal(matches.length, 1);
  assert.equal(matches[0].kind, "RESULT");
  assert.match(matches[0].snippet, /exit code/i);
  assert.deepEqual(searchRecords(records, "not-present-anywhere"), []);
});

test("searchRecords caps the snippet around the match and keeps the term visible", () => {
  const text = `start ${"a ".repeat(400)}NEEDLE${" b".repeat(400)} end`;
  const [match] = searchRecords([{ type: "user/message", data: { content: text } }], "needle", 41);

  assert.ok(match, "expected one match");
  const window = match.snippet.replace(/^…/, "").replace(/…$/, "");
  assert.ok(window.length <= 41, `window ${window.length} exceeds max 41`);
  assert.match(match.snippet, /needle/i);

  const longTerm = "z".repeat(60);
  const [longMatch] = searchRecords([{ type: "user/message", data: { content: `prefix ${longTerm} suffix` } }], longTerm, 20);

  assert.ok(longMatch, "expected the long term to match");
  assert.ok(longMatch.snippet.includes(longTerm), "long term must stay visible");
  const longWindow = longMatch.snippet.replace(/^…/, "").replace(/…$/, "");
  assert.ok(longWindow.length >= longTerm.length, "window must be at least the term length");
});

test("searchSessions decodes the real on-disk zstd log and honors the session prefix", () => {
  const root = join(TEMP, "sessions");
  const cwd = join(TEMP, "workspace");
  mkdirSync(cwd, { recursive: true });
  const orange = "aaaaaaaa-1111-4aaa-8aaa-aaaaaaaaaaaa";
  const unrelated = "bbbbbbbb-2222-4bbb-8bbb-bbbbbbbbbbbb";
  writeLog(
    root,
    cwd,
    orange,
    [header(cwd, orange), { type: "user/message", data: { content: "the ORANGE submarine surfaced" } }],
    "2026-01-01T00:00:00.000Z",
  );
  writeLog(
    root,
    cwd,
    unrelated,
    [header(cwd, unrelated), { type: "user/message", data: { content: "another ORANGE sighting" } }],
    "2026-02-01T00:00:00.000Z",
  );

  const result = searchSessions(cwd, "orange", { root });

  assert.equal(result.dir, join(root, workspaceSlug(cwd)));
  assert.equal(result.sessions, 2);
  assert.equal(result.matches.length, 2);
  assert.deepEqual(result.matches.map((match) => match.session), [unrelated, orange]);
  assert.equal(result.matches[1].kind, "USER");

  const filtered = searchSessions(cwd, "orange", { root, session: unrelated });
  assert.equal(filtered.sessions, 1);
  assert.equal(filtered.matches.length, 1);
  assert.equal(filtered.matches[0].session, unrelated);

  const matching = searchSessions(cwd, "orange", { root, session: "aaaa" });
  assert.equal(matching.sessions, 1);
  assert.equal(matching.matches.length, 1);
});

test("the CLI searches real logs and list still works", () => {
  const home = join(TEMP, "home");
  const root = join(home, "sessions");
  const cwd = join(TEMP, "cli-workspace");
  mkdirSync(cwd, { recursive: true });
  const id = "cccccccc-3333-4ccc-8ccc-cccccccccccc";
  writeLog(
    root,
    cwd,
    id,
    [
      header(cwd, id),
      { type: "user/message", data: { content: "the orange submarine surfaced" } },
      { type: "assistant/message", data: { content: "Orange is the new black." } },
    ],
    "2026-01-01T00:00:00.000Z",
  );
  const env = { ...process.env, DSH_HOME: home };

  const json = execFileSync(process.execPath, [SCRIPT, "search", "orange", "--json"], {
    cwd,
    env,
    encoding: "utf8",
  });
  const matches = JSON.parse(json);
  assert.equal(matches.length, 2);
  assert.equal(matches[0].session, id);
  assert.deepEqual(matches.map((match) => match.kind), ["USER", "ASSISTANT"]);

  const plain = execFileSync(process.execPath, [SCRIPT, "search", "orange"], { cwd, env, encoding: "utf8" });
  assert.equal(plain.split("\n")[0], '# 2 matches across 1 session for "orange"');

  const empty = execFileSync(process.execPath, [SCRIPT, "search", "definitely-not-there"], {
    cwd,
    env,
    encoding: "utf8",
  });
  assert.match(empty.split("\n")[0], /^# 0 match/);

  const scoped = execFileSync(process.execPath, [SCRIPT, "search", "orange", "--session", id], {
    cwd,
    env,
    encoding: "utf8",
  });
  assert.equal(scoped.split("\n")[0], '# 2 matches across 1 session for "orange"');

  const zero = execFileSync(process.execPath, [SCRIPT, "search", "orange", "--limit", "-1"], {
    cwd,
    env,
    encoding: "utf8",
  });
  assert.equal(zero.trim(), '# 2 matches across 1 session for "orange"\n# 2 matches not shown');

  assert.throws(
    () => execFileSync(process.execPath, [SCRIPT, "search"], { cwd, env, encoding: "utf8" }),
    (error) => error.status === 1 && /missing search term/.test(String(error.stderr)),
  );

  const list = execFileSync(process.execPath, [SCRIPT, "list"], { cwd, env, encoding: "utf8" });
  assert.match(list.split("\n")[0], /^# /);
  assert.ok(list.includes(id), "list still reports the session");
});

test("searchRecords searches titles, tool calls, and todos", () => {
  const records = [
    { type: "session/title", data: { title: "Plan the QUARTZ migration" } },
    { type: "tool/call", data: { name: "read", arguments: '{"file_path":"quartz.md"}' } },
    { type: "todo/write", data: { todos: [{ status: "pending", content: "Ship quartz" }] } },
  ];

  const matches = searchRecords(records, "quartz");

  assert.deepEqual(matches.map((match) => match.kind), ["TITLE", "TOOL", "TODO"]);
  assert.match(matches[1].snippet, /read/);
  assert.match(matches[2].snippet, /pending/);
});

test("the CLI runs through the installed bundle's symlinked path", (t) => {
  const home = join(TEMP, "link-home");
  const root = join(home, "sessions");
  const cwd = join(TEMP, "link-workspace");
  mkdirSync(cwd, { recursive: true });
  const id = "dddddddd-4444-4ddd-8ddd-dddddddddddd";
  writeLog(
    root,
    cwd,
    id,
    [header(cwd, id), { type: "user/message", data: { content: "the ORANGE submarine surfaced" } }],
    "2026-01-01T00:00:00.000Z",
  );
  const link = join(TEMP, "linked-pstack");
  try {
    symlinkSync(fileURLToPath(new URL("..", import.meta.url)), link, "junction");
  } catch (error) {
    t.skip(`symlink unavailable: ${error.message}`);
    return;
  }

  const out = execFileSync(process.execPath, [join(link, "scripts", "dsh-transcripts.mjs"), "search", "orange", "--json"], {
    cwd,
    env: { ...process.env, DSH_HOME: home },
    encoding: "utf8",
  });
  const matches = JSON.parse(out);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].session, id);
});
