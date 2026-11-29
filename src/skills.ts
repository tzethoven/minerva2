/**
 * Skills (docs/issues/0015): v1's, as a system prompt section rebuilt for every request.
 *
 * A **Skill** is instructions the Model loads when a task matches (CONTEXT.md). There are
 * two kinds, as in v1 (its `src/skills.ts`, `src/agent-session.ts`):
 *
 *  - **Minerva's own**, in `skills/` in this repository: `module` (how to write a Module),
 *    `grill-me` and `handoff`. In the repository, not in the Space, so a Space cannot edit
 *    Minerva's instructions for writing Modules (v1 docs/adr/0009).
 *  - **Each Module's `MODULE.md`**: how to use that Module, so a Conversation knows the
 *    Modules in its Space and what their state means.
 *
 * Only the name, description and path are in the prompt, in pi's own format; the Model reads
 * the body with `read` when a task matches. The fence lets it read `skills/` for that
 * (`src/fence.ts`). Minerva's own come first, and a Module whose name collides with one of
 * them is left out, which is v1's first-wins rule.
 *
 * Rebuilt for every request, so a Module Minerva writes in a Turn is in the next request's
 * prompt, and a `MODULE.md` it edits is read fresh when used.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { defineExtension, section } from "@earendil-works/pi-durable";

import type { Space } from "./spaces.ts";
import { listModules, MODULE_DOC } from "./v1/modules.ts";

/** Where Minerva's own Skills are, from this file rather than from `cwd`. */
export const BUNDLED_SKILLS_DIR = fileURLToPath(new URL("../skills", import.meta.url));

export interface Skill {
  name: string;
  description: string;
  /** What the Model passes to `read`: absolute for Minerva's own, Space-relative for a Module's. */
  location: string;
}

/** `name` and `description` from a Skill's frontmatter, hand-parsed as in v1. */
export function frontmatter(file: string): { name?: string; description?: string } {
  let head: string;
  try {
    head = readFileSync(file, "utf8").slice(0, 4096);
  } catch {
    return {};
  }
  if (!head.startsWith("---")) return {};
  const end = head.indexOf("\n---", 3);
  if (end < 0) return {};
  const fields: { name?: string; description?: string } = {};
  for (const line of head.slice(3, end).split("\n")) {
    const match = /^(name|description)\s*:\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    const raw = match[2]!.trim();
    const value = /^".*"$/.test(raw) || /^'.*'$/.test(raw) ? raw.slice(1, -1) : raw;
    if (value) fields[match[1] as "name" | "description"] = value;
  }
  return fields;
}

/** Minerva's own Skills, in directory order. One without a description is not loaded, as in pi. */
export function bundledSkills(dir = BUNDLED_SKILLS_DIR): Skill[] {
  let names: string[];
  try {
    names = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
  return names.flatMap((directory) => {
    const location = join(dir, directory, "SKILL.md");
    const { name, description } = frontmatter(location);
    return description ? [{ name: name ?? directory, description, location }] : [];
  });
}

/** Minerva's own, then every Module with a `MODULE.md` that has a description and a free name. */
export function skillsFor(space: Space): Skill[] {
  const skills = bundledSkills();
  const taken = new Set(skills.map((s) => s.name));
  for (const module of listModules(space)) {
    if (!module.doc) continue;
    const location = `${module.path}/${MODULE_DOC}`;
    const description = module.description ?? frontmatter(join(space.dir, location)).description;
    if (!description || taken.has(module.name)) continue;
    taken.add(module.name);
    skills.push({ name: module.name, description, location });
  }
  return skills;
}

const escapeXml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** pi's prompt for Skills, word for word, so a Model that knows pi's format meets it here. */
export function skillsPrompt(skills: Skill[]): string | undefined {
  if (skills.length === 0) return undefined;
  return [
    "The following skills provide specialized instructions for specific tasks.",
    "Use the read tool to load a skill's file when the task matches its description.",
    "When a skill file references a relative path, resolve it against the skill directory (parent of SKILL.md / dirname of the path) and use that absolute path in tool commands.",
    "",
    "<available_skills>",
    ...skills.flatMap((s) => [
      "  <skill>",
      `    <name>${escapeXml(s.name)}</name>`,
      `    <description>${escapeXml(s.description)}</description>`,
      `    <location>${escapeXml(s.location)}</location>`,
      "  </skill>",
    ]),
    "</available_skills>",
  ].join("\n");
}

/** The section, per Space. Not selected by an Errand, which gets its one `MODULE.md` inlined. */
export function spaceSkills(space: Space) {
  return defineExtension({
    name: "minerva.skills",
    sections: [section("skills", () => skillsPrompt(skillsFor(space)), { tag: false })],
  });
}
