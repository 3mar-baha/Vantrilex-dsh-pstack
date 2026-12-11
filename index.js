// pstack for DeepSeek Harness: a Cordis plugin that registers one skill provider into the
// HOST layer of the `ctx.skills` registry, so every agent preset's scope chain merges these
// skills.
//
// The skill bodies are upstream pstack's own files, generated into `./skills/<name>/SKILL.md`
// by `tools/generate-dsh-tree.mjs` from the pinned checkout. The provider reads them; it does
// not rewrite them. Invocation flags are upstream behavior and are passed through:
// `disable-model-invocation: true` keeps a skill out of the model catalog and the `skill`
// tool, exactly as it does in Cursor, leaving `/name` as its entry point.
//
// @module pstack-dsh
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const name = "pstack";
const inject = ["skills"];

/** Registry precedence for packaged skill providers: ranks below the local bundled root. */
const PACKAGED_SKILL_RANK = 550;

/** The source bucket these skills advertise under (prompt-visible metadata). */
const SOURCE = "custom";

/** Absolute path of the skill tree this package ships. */
const SKILLS_ROOT = join(dirname(fileURLToPath(import.meta.url)), "skills");

/**
 * Resolve a YAML scalar from pstack frontmatter. Only the scalar forms the tree uses are
 * handled: plain, single- or double-quoted, and the folded/literal block scalars, whose
 * continuation lines belong to the preceding key.
 * @param text - the raw SKILL.md contents.
 * @returns the frontmatter metadata and the markdown body, or null without frontmatter.
 */
function parseFrontmatter(text) {
  if (!text.startsWith("---")) return null;
  const end = text.indexOf("\n---", 3);
  if (end === -1) return null;
  const block = text.slice(3, end);
  const body = text.slice(end + 4).replace(/^\n+/, "");
  const metadata = {};
  let key;
  let mode = "plain";
  for (const line of block.split("\n")) {
    if (line.trim() === "") continue;
    const indented = /^\s/.test(line);
    const match = !indented && /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (match) {
      key = match[1];
      const value = match[2].trim();
      mode = value === ">" || value === ">-" || value === "|" || value === "|-" ? (value.startsWith("|") ? "literal" : "folded") : "plain";
      metadata[key] = mode === "plain" ? value : "";
      continue;
    }
    if (key === undefined) continue;
    const continuation = line.trim();
    if (mode === "literal") metadata[key] = `${metadata[key]}${metadata[key] === "" ? "" : "\n"}${continuation}`;
    else metadata[key] = `${metadata[key]}${metadata[key] === "" ? "" : " "}${continuation}`;
  }
  for (const [field, value] of Object.entries(metadata)) {
    if (typeof value === "string" && value.length >= 2) {
      const first = value[0];
      if ((first === '"' || first === "'") && value.endsWith(first)) metadata[field] = value.slice(1, -1);
    }
  }
  return { metadata, body };
}

/**
 * Resolve a frontmatter boolean the way the skill registry does: a rejected spelling or a
 * non-boolean value must not silently permit a surface, so it falls back to `fallback`.
 * @param value - the raw frontmatter value.
 * @param fallback - the value to use when the field is absent or unreadable.
 */
function booleanField(value, fallback) {
  if (value === undefined) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (["true", "yes", "on", "1"].includes(normalized)) return true;
  if (["false", "no", "off", "0"].includes(normalized)) return false;
  return fallback;
}

/**
 * Build the invocation policy from upstream's two keys.
 * @param metadata - parsed frontmatter.
 */
function invocationOf(metadata) {
  return {
    modelInvocable: !booleanField(metadata["disable-model-invocation"], false),
    userInvocable: booleanField(metadata["user-invocable"], true),
  };
}

/**
 * Read and parse one skill directory's SKILL.md.
 * @param skillFile - absolute path to the SKILL.md file.
 * @param signal - optional cancellation; aborts the read.
 * @returns the parsed skill record, or undefined when the file is missing or malformed.
 */
async function parseSkillFile(skillFile, signal) {
  let text;
  try {
    text = await readFile(skillFile, "utf8");
  } catch {
    return undefined;
  }
  if (signal?.aborted) return undefined;
  const parsed = parseFrontmatter(text);
  if (parsed === null) return undefined;
  if (!parsed.metadata.name) return undefined;
  return {
    name: parsed.metadata.name,
    description: parsed.metadata.description ?? "",
    invocation: invocationOf(parsed.metadata),
    metadata: parsed.metadata,
    content: parsed.body,
  };
}

/**
 * Discover packaged skill candidates by scanning this package's `skills/` directory: one
 * subdirectory per skill, each carrying a SKILL.md. Deeper SKILL.md files are resources, not
 * skills, which is how upstream's playbooks and references stay references.
 * @param skillsRoot - absolute path to the skill tree.
 * @param signal - optional cancellation.
 */
/** One line per process when the skill tree cannot be read, so an empty catalog has a cause. */
let reportedUnreadableRoot = false;

async function discoverCandidates(skillsRoot, signal) {
  let entries;
  try {
    entries = await readdir(skillsRoot, { withFileTypes: true });
  } catch (error) {
    // The registry only sees an empty candidate list, which is indistinguishable from "no
    // skills installed". The host's own filesystem provider logs a failed root, so say it once.
    if (!reportedUnreadableRoot) {
      reportedUnreadableRoot = true;
      console.error(`[pstack] cannot read the skill tree at ${skillsRoot}: ${error?.message ?? error}`);
    }
    return [];
  }
  const candidates = [];
  for (const entry of entries) {
    if (signal?.aborted) break;
    if (!entry.isDirectory()) continue;
    const skillDir = join(skillsRoot, entry.name);
    const skillFile = join(skillDir, "SKILL.md");
    const parsed = await parseSkillFile(skillFile, signal);
    if (parsed === undefined) continue;
    candidates.push({
      name: parsed.name,
      description: parsed.description,
      invocation: parsed.invocation,
      source: SOURCE,
      provider: name,
      rank: PACKAGED_SKILL_RANK,
      locator: skillDir,
      path: skillFile,
      metadata: parsed.metadata,
    });
  }
  return candidates;
}

/**
 * Build the provider record DSH's skill registry consumes.
 * @param skillsRoot - absolute path to the skill tree.
 * @param control - the registration's lifecycle control; its signal cancels discovery.
 */
function createProvider(skillsRoot, control) {
  const aborted = (options) => Boolean(options?.signal?.aborted || control?.signal?.aborted);
  return {
    name,
    async list(options) {
      return discoverCandidates(skillsRoot, options?.signal ?? control?.signal);
    },
    async get(candidate, options) {
      if (aborted(options)) return undefined;
      // The registry hands the candidate back verbatim, so its opaque locator is the
      // directory to re-read; `path` is only display metadata.
      const skillDir = typeof candidate.locator === "string" ? candidate.locator : dirname(candidate.path);
      const parsed = await parseSkillFile(join(skillDir, "SKILL.md"), options?.signal ?? control?.signal);
      if (parsed === undefined) return undefined;
      return {
        name: parsed.name,
        description: parsed.description,
        invocation: parsed.invocation,
        source: SOURCE,
        provider: name,
        resourceBase: { kind: "directory", path: skillDir },
        path: join(skillDir, "SKILL.md"),
        metadata: parsed.metadata,
        content: parsed.content,
      };
    },
  };
}

/** Register the packaged pstack provider on `ctx.skills`. */
function apply(ctx) {
  ctx.skills.registerProvider((control) => createProvider(SKILLS_ROOT, control));
}

export { apply, name, inject, createProvider, parseFrontmatter, SKILLS_ROOT, PACKAGED_SKILL_RANK };
export default { apply, name, inject };
