import { promises as fs } from "node:fs";
import path from "node:path";
import { companyDir } from "./companies";

// skills/ lives at the repo root, one level above web/, and is the shared
// default every company starts from. A company's amendments are saved as its
// own copy in web/.data/companies/<id>/skills/<slug>/SKILL.md and change only
// that company's teams (harness/store.py read_skill reads the same place).
export const SKILLS_ROOT = path.resolve(process.cwd(), "..", "skills");

export type PlaybookRef = {
  /** Path under skills/, e.g. "growth/outreach_draft". */
  slug: string;
  /** "growth", or "shared" for top-level playbooks like business_rules. */
  group: string;
  name: string;
  description: string;
  title: string;
};

export type Section = { heading: string | null; body: string };

export type Playbook = PlaybookRef & {
  /** True when this company has its own amended copy. */
  own: boolean;
  raw: string;
  /** Repo-relative file path, shown as record. */
  file: string;
  /** Text between the title and the first "## " heading. */
  lead: string;
  sections: Section[];
};

export const GROUP_ORDER = ["shared", "orchestrator", "growth", "technical", "finance", "design"];

/** This company's own copy of a playbook (it may not exist). */
export function companySkillFile(company: string, slug: string): string {
  skillFile(slug); // validates the slug
  return path.join(companyDir(company), "skills", slug, "SKILL.md");
}

/** Resolve a slug to its SKILL.md, refusing anything outside skills/. */
export function skillFile(slug: string): string {
  if (!/^[a-z0-9_]+(\/[a-z0-9_]+)?$/.test(slug)) {
    throw new Error(`not a playbook path: ${slug}`);
  }
  const file = path.resolve(SKILLS_ROOT, slug, "SKILL.md");
  if (!file.startsWith(SKILLS_ROOT + path.sep)) {
    throw new Error(`not a playbook path: ${slug}`);
  }
  return file;
}

export function parseFrontmatter(raw: string): { meta: Record<string, string>; rest: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { meta: {}, rest: raw };
  const meta: Record<string, string> = {};
  let key: string | null = null;
  for (const line of match[1].split(/\r?\n/)) {
    const field = line.match(/^([a-zA-Z_]+):\s*(.*)$/);
    if (field) {
      key = field[1];
      meta[key] = field[2].trim();
    } else if (key && /^\s+\S/.test(line)) {
      // Folded continuation line.
      meta[key] = `${meta[key]} ${line.trim()}`.trim();
    }
  }
  return { meta, rest: raw.slice(match[0].length) };
}

export function parsePlaybook(slug: string, raw: string, own = false): Playbook {
  const { meta, rest } = parseFrontmatter(raw);
  const lines = rest.split(/\r?\n/);
  let title = meta.name ?? slug;
  const titleIndex = lines.findIndex((l) => /^# /.test(l));
  if (titleIndex >= 0) title = lines[titleIndex].replace(/^# /, "").trim();
  const body = titleIndex >= 0 ? lines.slice(titleIndex + 1) : lines;

  const sections: Section[] = [];
  const lead: string[] = [];
  let current: Section | null = null;
  let inFence = false;
  for (const line of body) {
    if (/^```/.test(line)) inFence = !inFence;
    if (!inFence && /^## /.test(line)) {
      current = { heading: line.replace(/^## /, "").trim(), body: "" };
      sections.push(current);
      continue;
    }
    if (current) current.body += `${line}\n`;
    else lead.push(line);
  }
  for (const s of sections) s.body = s.body.trim();

  return {
    slug,
    group: slug.includes("/") ? slug.split("/")[0] : "shared",
    name: meta.name ?? slug.split("/").pop()!,
    description: meta.description ?? "",
    title,
    own,
    raw,
    file: own ? `this company's copy of skills/${slug}/SKILL.md` : `skills/${slug}/SKILL.md`,
    lead: lead.join("\n").trim(),
    sections,
  };
}

async function readOr(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** The company's own copy if it has one, otherwise the shared playbook. */
export async function readPlaybook(slug: string, company?: string | null): Promise<Playbook | null> {
  const own = company ? await readOr(companySkillFile(company, slug)) : null;
  if (own !== null) return parsePlaybook(slug, own, true);
  const shared = await readOr(skillFile(slug));
  return shared === null ? null : parsePlaybook(slug, shared);
}

/** The shared version, whatever the company has. */
export async function readSharedPlaybook(slug: string): Promise<Playbook | null> {
  return readPlaybook(slug, null);
}

/** Save an amendment as this company's own copy; skills/ stays the shared default. */
export async function writePlaybook(slug: string, text: string, company: string): Promise<void> {
  const file = companySkillFile(company, slug);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text, "utf8");
}

/** Drop the company's copy so its teams follow the shared playbook again. */
export async function resetPlaybook(slug: string, company: string): Promise<void> {
  await fs.rm(companySkillFile(company, slug), { force: true });
}

/** Every SKILL.md under skills/, one or two levels deep, as this company sees it. */
export async function listPlaybooks(company?: string | null): Promise<(PlaybookRef & { own: boolean })[]> {
  const refs: (PlaybookRef & { own: boolean })[] = [];
  const entries = await fs.readdir(SKILLS_ROOT, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const top = path.join(SKILLS_ROOT, entry.name);
    const children = await fs.readdir(top, { withFileTypes: true });
    if (children.some((c) => c.isFile() && c.name === "SKILL.md")) {
      const pb = await readPlaybook(entry.name, company);
      if (pb) refs.push(strip(pb));
    }
    for (const child of children) {
      if (!child.isDirectory()) continue;
      const pb = await readPlaybook(`${entry.name}/${child.name}`, company);
      if (pb) refs.push(strip(pb));
    }
  }
  return refs.sort(
    (a, b) =>
      GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || a.slug.localeCompare(b.slug),
  );
}

function strip(pb: Playbook): PlaybookRef & { own: boolean } {
  const { slug, group, name, description, title, own } = pb;
  return { slug, group, name, description, title, own };
}

/** Headings of sections whose text differs between two versions of a playbook. */
export function changedSections(before: string, after: string): Set<string> {
  const a = parsePlaybook("x", before);
  const b = parsePlaybook("x", after);
  const beforeBy = new Map(a.sections.map((s) => [s.heading ?? "", s.body]));
  const changed = new Set<string>();
  for (const s of b.sections) {
    if (beforeBy.get(s.heading ?? "") !== s.body) changed.add(s.heading ?? "");
  }
  if (a.lead !== b.lead || a.title !== b.title || a.description !== b.description) changed.add("");
  return changed;
}
