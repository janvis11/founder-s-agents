"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  addMembership,
  cardFace,
  companiesOf,
  createAccount,
  currentAccount,
  isOwned,
  issueKeycard,
  openSession,
  revokeKeycard,
  revokeSession,
  setSignature,
  verifyKeycard,
  verifyPassword,
  type Account,
  type CardFace,
  type KeycardFile,
} from "@/lib/accounts";
import { addCompany, getCompany, listCompanies, renameCompany } from "@/lib/companies";
import { checkOldPasscode, retireOldPasscode } from "@/lib/lock";
import { COMPANY_COOKIE, COOKIE_OPTIONS, SESSION_COOKIE, issueToken, readToken } from "@/lib/session";
import { currentCompany, query, queryFor } from "@/lib/sql";
import { readPlaybook, readSharedPlaybook, resetPlaybook, writePlaybook } from "@/lib/playbooks";
import type { CompanyBrain, Decision, Draft } from "@/lib/db";
import { TEAMS, teamLabel } from "@/lib/teams";
import { datasetName, parseCsv, type Table } from "@/lib/csv";
import { TRUST_AFTER, isTrustable } from "@/lib/trust";

// The dashboard binds to 127.0.0.1 (package.json). Every action inside a
// company calls requireFounder(): signed in, live session, and a member of
// the company (D9). The proxy alone is not enough (Next docs, Data
// Security). Every action writes a receipt.

export type FormState = {
  ok?: boolean;
  error?: string;
  message?: string;
  next?: string;
  /** Sign in: the founder's printed keycard, shown as it slides into the reader. */
  card?: CardFace | null;
  /** Issue a keycard: the file to download. */
  file?: string;
  filename?: string;
} | null;

async function receipt(
  skill: string,
  step: string,
  opts: { workOrderId?: string | null; inputs?: object; output?: object; company?: string } = {},
) {
  const run = opts.company ? (t: string, p: unknown[]) => queryFor(opts.company!, t, p) : query;
  await run(
    `insert into agent_run_logs (agent, skill, work_order_id, step, inputs, output)
     values ('founder', $1, $2, $3, $4, $5)`,
    [skill, opts.workOrderId ?? null, step, JSON.stringify(opts.inputs ?? {}), JSON.stringify(opts.output ?? {})],
  );
}

function text(form: FormData, key: string): string {
  return String(form.get(key) ?? "").trim();
}

function refreshAll() {
  revalidatePath("/", "layout");
}

/** Throws unless a signed-in founder is inside one of their own companies. */
async function requireFounder(): Promise<string> {
  const slug = await currentCompany();
  if (!slug) throw new Error("Sign in and choose one of your companies first.");
  return slug;
}

async function requireAccount(): Promise<Account> {
  const account = await currentAccount();
  if (!account) throw new Error("Sign in first.");
  return account;
}

async function startSession(account: Account) {
  const sid = await openSession(account.id);
  (await cookies()).set(SESSION_COOKIE, await issueToken(account.id, sid), COOKIE_OPTIONS);
}

async function enterCompanyCookie(id: string) {
  (await cookies()).set(COMPANY_COOKIE, id, COOKIE_OPTIONS);
}

const slow = () => new Promise((r) => setTimeout(r, 800));

function passwordProblem(form: FormData): string | null {
  const password = String(form.get("password") ?? "");
  if (password.length < 8) return "Choose a password of at least 8 characters.";
  if (password !== String(form.get("password_again") ?? "")) return "The two passwords do not match.";
  return null;
}

/** A company's first state: what the founder told us, everything else empty. */
async function foundCompany(account: Account, form: FormData): Promise<{ id: string } | { error: string }> {
  const name = text(form, "company_name") || text(form, "name");
  const whatItDoes = text(form, "what_it_does");
  if (!name) return { error: "Give the company a name." };
  if (!whatItDoes) return { error: "Say what the product does. No team claims more than this." };
  const company = await addCompany(name);
  const brain: CompanyBrain = {
    company: { name, one_liner: text(form, "one_liner") || null, stage: text(form, "stage") || "idea" },
    product: { what_it_does: whatItDoes, current_state: null, live_url: null },
    icp: { who: text(form, "icp_who") || null, evidence: null },
    positioning: { differentiation: null, messaging: null },
    constraints: { runway_months: null, monthly_burn: null, founder_hours_per_week: null },
    decisions: [],
    priorities: [],
  };
  await queryFor(company.slug, "update company_brain set data = $1, updated_at = now() where id = 1", [JSON.stringify(brain)]);
  await addMembership(account.id, company.slug);
  await receipt("company_brain", `${account.name} opened the office: ${name}`, { company: company.slug });
  return { id: company.slug };
}

const CHARTER = [
  "Nothing leaves this office without my approval.",
  "Nothing on the blocked list happens at all: no money moved, nothing signed, filed or deployed, no hiring.",
  "Every step leaves a receipt.",
];

// Arrival ---------------------------------------------------------------------

/** Sign up: the founder's account and first office, sealed by the charter. */
export async function signUp(_prev: FormState, form: FormData): Promise<FormState> {
  const name = text(form, "name");
  const email = text(form, "email");
  if (!name) return { error: "Tell us your name." };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "That does not look like an email address." };
  const problem = passwordProblem(form);
  if (problem) return { error: problem };
  const signature = String(form.get("signature") ?? "");
  if (!isSignature(signature)) {
    return { error: "Sign the charter with your signature to open your office." };
  }
  if (!text(form, "company_name") || !text(form, "what_it_does")) {
    return { error: "Name the company and say what the product does." };
  }

  const account = await createAccount(name, email, String(form.get("password")));
  if (!account) {
    await slow();
    return { error: "That email cannot be used to open a new account. If it is yours, sign in instead." };
  }
  await setSignature(account.id, signature);
  const founded = await foundCompany(account, form);
  if ("error" in founded) return founded;
  await receipt("charter", "Signed the founder's charter", { company: founded.id, output: { charter: CHARTER } });
  await startSession(account);
  await enterCompanyCookie(founded.id);
  return { ok: true, next: "/office", card: await cardFace(account.id, text(form, "company_name")) };
}

/** A drawn signature: an SVG path of straight segments, nothing else. */
function isSignature(path: string): boolean {
  return path.length > 20 && path.length < 12000 && /^[ML0-9 .,-]+$/.test(path) && (path.match(/L/g) ?? []).length >= 4;
}

async function arrive(account: Account): Promise<FormState> {
  await startSession(account);
  const mine = await companiesOf(account.id);
  const first = mine.length ? await getCompany(mine[0]) : null;
  const card = await cardFace(account.id, mine.length === 1 ? (first?.name ?? null) : null);
  if (mine.length === 1) {
    await enterCompanyCookie(mine[0]);
    return { ok: true, next: "/office", card };
  }
  return { ok: true, next: "/", card };
}

/** Sign in: the lights come on. Same answer for a wrong email or a wrong password. */
export async function signIn(_prev: FormState, form: FormData): Promise<FormState> {
  const account = await verifyPassword(text(form, "email"), String(form.get("password") ?? ""));
  if (!account) {
    await slow();
    return { error: "That email and password do not open an office here." };
  }
  return arrive(account);
}

/** Sign in with a keycard file and its PIN. Same answer for every kind of miss. */
export async function signInWithKeycard(_prev: FormState, form: FormData): Promise<FormState> {
  let file: Partial<KeycardFile> = {};
  try {
    file = JSON.parse(String(form.get("keycard") ?? "{}"));
  } catch {
    return { error: "That file is not an Aloft keycard." };
  }
  const account = await verifyKeycard(file, String(form.get("pin") ?? ""));
  if (!account) {
    await slow();
    return { error: "That keycard and PIN do not open an office here." };
  }
  return arrive(account);
}

/** Issue a keycard file protected by a 6-digit PIN. */
export async function issueKeycardAction(_prev: FormState, form: FormData): Promise<FormState> {
  const account = await requireAccount();
  const pin = String(form.get("pin") ?? "");
  if (!/^\d{6}$/.test(pin)) return { error: "The PIN is 6 digits." };
  if (pin !== String(form.get("pin_again") ?? "")) return { error: "The two PINs do not match." };
  const file = await issueKeycard(account.id, pin);
  const slug = account.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "founder";
  revalidatePath("/key");
  return { ok: true, file: JSON.stringify(file), filename: `aloft-key-${slug}.fckey` };
}

export async function revokeKeycardAction(form: FormData): Promise<void> {
  const account = await requireAccount();
  await revokeKeycard(account.id, String(form.get("id") ?? ""));
  revalidatePath("/key");
}

export async function signOut(): Promise<void> {
  const jar = await cookies();
  const claims = await readToken(jar.get(SESSION_COOKIE)?.value);
  if (claims) await revokeSession(claims.sid);
  jar.delete(SESSION_COOKIE);
  jar.delete(COMPANY_COOKIE);
  refreshAll();
  redirect("/");
}

/** Another company for the signed-in founder. */
export async function createCompany(_prev: FormState, form: FormData): Promise<FormState> {
  const account = await requireAccount();
  const founded = await foundCompany(account, form);
  if ("error" in founded) return founded;
  await enterCompanyCookie(founded.id);
  refreshAll();
  redirect("/office");
}

/**
 * Claim an office set up before accounts, with its name and old passcode.
 * Lists nothing and gives one answer for every kind of miss, so it cannot be
 * used to learn which companies exist.
 */
export async function claimCompany(_prev: FormState, form: FormData): Promise<FormState> {
  const account = await requireAccount();
  const name = text(form, "company_name").toLowerCase();
  const passcode = String(form.get("passcode") ?? "");
  for (const company of await listCompanies()) {
    if (company.name.toLowerCase() !== name || (await isOwned(company.slug))) continue;
    if (await checkOldPasscode(company.slug, passcode)) {
      await addMembership(account.id, company.slug);
      await retireOldPasscode(company.slug);
      await receipt("company_brain", `${account.name} claimed the office`, { company: company.slug });
      await enterCompanyCookie(company.slug);
      refreshAll();
      redirect("/office");
    }
  }
  await slow();
  return { error: "No office from before accounts matches that name and passcode." };
}

// Desk --------------------------------------------------------------------

export async function sendBrief(_prev: FormState, form: FormData): Promise<FormState> {
  await requireFounder();
  const body = text(form, "body");
  if (!body) return { error: "Write the brief first." };

  // Saved only. harness/runner.py picks it up, has the Orchestrator plan it,
  // runs the teams and the Reviewer, and writes the answer back here.
  const [brief] = (await query("insert into briefs (body) values ($1) returning id", [body])) as { id: number }[];
  await receipt("brief", `Sent brief ${brief.id} to the Orchestrator`, { inputs: { brief_id: brief.id } });
  refreshAll();
  return { ok: true, message: `Brief ${brief.id} sent. The Orchestrator picks it up next.` };
}

// Stopping and pausing ------------------------------------------------------
// The runner checks every few seconds while an agent works; a stopped step is
// dropped and its answer discarded. Nothing already filed is undone.

export async function stopBrief(form: FormData): Promise<void> {
  await requireFounder();
  const id = Number(form.get("brief_id"));
  const rows = (await query(
    "update briefs set status = 'stopped' where id = $1 and status in ('sent', 'working') returning id",
    [id],
  )) as { id: number }[];
  if (!rows.length) return;
  const stopped = (await query(
    "update work_orders set status = 'stopped', updated_at = now() where brief_id = $1 and status in ('pending', 'in_progress', 'bounced') returning id",
    [id],
  )) as { id: string }[];
  await receipt("brief", `Stopped brief ${id}`, { inputs: { brief_id: id }, output: { work_orders: stopped.map((r) => r.id) } });
  refreshAll();
}

export async function stopWorkOrder(form: FormData): Promise<void> {
  await requireFounder();
  const id = text(form, "work_order_id");
  const rows = (await query(
    "update work_orders set status = 'stopped', updated_at = now() where id = $1 and status in ('pending', 'in_progress', 'bounced') returning id",
    [id],
  )) as { id: string }[];
  if (!rows.length) return;
  await receipt("work_order", `Stopped work order ${id}`, { workOrderId: id });
  refreshAll();
}

export async function setPaused(form: FormData): Promise<void> {
  await requireFounder();
  const paused = form.get("paused") === "true";
  await query("update office_state set paused = $1, paused_at = case when $1 then now() else null end where id = 1", [
    paused,
  ]);
  await receipt("office", paused ? "Paused the office" : "Resumed the office");
  refreshAll();
}

// Approvals -----------------------------------------------------------------

async function loadDraft(id: number): Promise<Draft | null> {
  const rows = (await query(
    `select d.*, (d.id = (select id from drafts x where x.work_order_id = d.work_order_id
                           order by created_at desc, id desc limit 1)) as is_latest
       from drafts d where d.id = $1`,
    [id],
  )) as (Draft & { is_latest: boolean })[];
  const draft = rows[0];
  return draft?.is_latest ? draft : null;
}

export async function approveDraft(form: FormData): Promise<void> {
  await requireFounder();
  const draft = await loadDraft(Number(form.get("draft_id")));
  // The blocked tier is enforced here as well as hidden in the interface.
  if (!draft || draft.tier !== "approve" || draft.verdict !== "pass" || draft.founder_decision) {
    throw new Error("This draft cannot be approved: it is not the latest passed draft awaiting approval.");
  }
  await query("update drafts set founder_decision = 'approved', decided_at = now() where id = $1", [draft.id]);
  await query("update work_orders set status = 'done', updated_at = now() where id = $1", [draft.work_order_id]);
  await receipt(draft.skill, "Approved draft", { workOrderId: draft.work_order_id, inputs: { draft_id: draft.id } });
  refreshAll();
}

export async function declineDraft(_prev: FormState, form: FormData): Promise<FormState> {
  await requireFounder();
  const draft = await loadDraft(Number(form.get("draft_id")));
  const note = text(form, "note");
  if (!draft || draft.tier !== "approve" || draft.founder_decision) {
    return { error: "This draft is no longer waiting on you." };
  }
  if (!note) return { error: `Say what ${teamLabel(draft.team)} should change.` };
  await query(
    "update drafts set founder_decision = 'declined', decision_note = $2, decided_at = now() where id = $1",
    [draft.id, note],
  );
  await query("update work_orders set status = 'pending', updated_at = now() where id = $1", [draft.work_order_id]);
  await receipt(draft.skill, `Declined draft, sent back to ${teamLabel(draft.team)}`, {
    workOrderId: draft.work_order_id,
    inputs: { draft_id: draft.id, note },
  });
  refreshAll();
  return { ok: true };
}

/** Blocked drafts are never executed here. This only records that the founder dealt with it elsewhere. */
export async function markHandled(form: FormData): Promise<void> {
  await requireFounder();
  const draft = await loadDraft(Number(form.get("draft_id")));
  if (!draft || draft.tier !== "blocked" || draft.decided_at) return;
  await query("update drafts set decided_at = now(), decision_note = 'Handled outside the system' where id = $1", [
    draft.id,
  ]);
  await receipt(draft.skill, "Marked held draft as handled outside the system", {
    workOrderId: draft.work_order_id,
    inputs: { draft_id: draft.id },
  });
  refreshAll();
}

// Contradictions --------------------------------------------------------------

async function readBrain(): Promise<CompanyBrain> {
  const [row] = (await query("select data from company_brain where id = 1")) as { data: CompanyBrain }[];
  return row?.data ?? {};
}

function decisionFrom(form: FormData): Decision | string {
  const decision = text(form, "decision");
  const reasoning = text(form, "reasoning");
  const revisit_if = text(form, "revisit_if");
  if (!decision) return "State the decision.";
  if (!reasoning) return "A decision without its reasoning is not recorded. Add why.";
  if (!revisit_if) return "Name the condition that would reopen this decision.";
  return { decision, reasoning, revisit_if, date: new Date().toISOString().slice(0, 10) };
}

export async function resolveContradiction(_prev: FormState, form: FormData): Promise<FormState> {
  await requireFounder();
  const id = Number(form.get("draft_id"));
  const decision = decisionFrom(form);
  if (typeof decision === "string") return { error: decision };
  const brain = await readBrain();
  brain.decisions = [...(brain.decisions ?? []), decision];
  await query("update company_brain set data = $1, updated_at = now() where id = 1", [JSON.stringify(brain)]);
  const rows = (await query(
    "update drafts set contradiction_resolved_at = now() where id = $1 returning work_order_id, skill",
    [id],
  )) as { work_order_id: string; skill: string }[];
  await receipt("company_brain", "Recorded a decision on a contradiction", {
    workOrderId: rows[0]?.work_order_id,
    inputs: { draft_id: id },
    output: decision,
  });
  refreshAll();
  return { ok: true };
}

// Company brain -------------------------------------------------------------

function num(form: FormData, key: string): number | null {
  const raw = text(form, key);
  if (!raw) return null;
  const n = Number(raw.replace(/[,$]/g, ""));
  return Number.isFinite(n) ? n : null;
}

export async function saveBrain(_prev: FormState, form: FormData): Promise<FormState> {
  await requireFounder();
  const brain = await readBrain();
  const orNull = (key: string) => text(form, key) || null;
  const next: CompanyBrain = {
    ...brain,
    company: { name: orNull("company.name"), one_liner: orNull("company.one_liner"), stage: orNull("company.stage") },
    product: {
      what_it_does: orNull("product.what_it_does"),
      current_state: orNull("product.current_state"),
      live_url: orNull("product.live_url"),
    },
    icp: { who: orNull("icp.who"), evidence: orNull("icp.evidence") },
    positioning: {
      differentiation: orNull("positioning.differentiation"),
      messaging: orNull("positioning.messaging"),
    },
    constraints: {
      runway_months: num(form, "constraints.runway_months"),
      monthly_burn: num(form, "constraints.monthly_burn"),
      founder_hours_per_week: num(form, "constraints.founder_hours_per_week"),
    },
    priorities: [0, 1, 2].map((i) => text(form, `priorities.${i}`)).filter(Boolean),
    // Decisions are append-only; this form never rewrites them.
    decisions: brain.decisions ?? [],
  };
  await query("update company_brain set data = $1, updated_at = now() where id = 1", [JSON.stringify(next)]);
  await receipt("company_brain", "Edited the company brain");
  refreshAll();
  return { ok: true, message: "Saved. Every team reads this before its next work order." };
}

export async function addDecision(_prev: FormState, form: FormData): Promise<FormState> {
  await requireFounder();
  const decision = decisionFrom(form);
  if (typeof decision === "string") return { error: decision };
  const brain = await readBrain();
  brain.decisions = [...(brain.decisions ?? []), decision];
  await query("update company_brain set data = $1, updated_at = now() where id = 1", [JSON.stringify(brain)]);
  await receipt("company_brain", "Recorded a decision", { output: decision });
  refreshAll();
  return { ok: true };
}

/** First run: the few facts every team needs before any work order. */
export async function setupCompany(_prev: FormState, form: FormData): Promise<FormState> {
  const slug = await requireFounder();
  const name = text(form, "name");
  const whatItDoes = text(form, "what_it_does");
  if (!name) return { error: "Give the company a name." };
  if (!whatItDoes) return { error: "Say what the product does. No team claims more than this." };
  const brain = await readBrain();
  const next: CompanyBrain = {
    ...brain,
    company: { ...brain.company, name, one_liner: text(form, "one_liner") || null, stage: text(form, "stage") || "idea" },
    product: { ...brain.product, what_it_does: whatItDoes },
    icp: { ...brain.icp, who: text(form, "icp_who") || null },
  };
  await query("update company_brain set data = $1, updated_at = now() where id = 1", [JSON.stringify(next)]);
  await renameCompany(slug, name);
  await receipt("company_brain", `Updated the company essentials: ${name}`);
  refreshAll();
  redirect("/office");
}

// Playbooks -------------------------------------------------------------------

export async function amendPlaybook(_prev: FormState, form: FormData): Promise<FormState> {
  const company = await requireFounder();
  const slug = text(form, "slug");
  const reason = text(form, "reason");
  const after = String(form.get("text") ?? "").replace(/\r\n/g, "\n");
  const baseline = String(form.get("baseline") ?? "").replace(/\r\n/g, "\n");
  if (!reason) return { error: "Give the reason for this amendment. It is kept in the register." };

  const current = await readPlaybook(slug, company);
  if (!current) return { error: `There is no playbook at skills/${slug}/SKILL.md.` };
  const before = current.raw.replace(/\r\n/g, "\n");
  if (before !== baseline) {
    return { error: "This playbook changed on disk since you opened it. Reload to amend the current version." };
  }
  if (before === after) return { error: "Nothing has changed. Edit the text before entering an amendment." };
  if (!/^---\n(?:[\s\S]*?\n)?name:[\s\S]*?\n---\n/.test(after) || !/\n## Hard rules/.test(after)) {
    return { error: "A playbook needs its frontmatter (name, description) and a Hard rules section. Restore them." };
  }

  // Record first: if the database is down the file stays untouched.
  const [row] = (await query(
    `insert into playbook_amendments (skill_path, reason, before_text, after_text)
     values ($1, $2, $3, $4) returning id`,
    [slug, reason, before, after],
  )) as { id: number }[];
  await writePlaybook(slug, after, company);
  await receipt(slug.split("/").pop()!, `Amended this company's playbook ${slug}`, {
    inputs: { amendment_id: row.id, reason },
  });
  refreshAll();
  redirect(`/playbooks/${slug}?amended=${row.id}`);
}

// Company data --------------------------------------------------------------

const MAX_UPLOAD = 2 * 1024 * 1024;

function chosenTeams(form: FormData): string[] {
  const teams = form.getAll("teams").map(String).filter((t) => (TEAMS as readonly string[]).includes(t));
  return teams.length ? teams : ["finance"];
}

async function saveDataset(name: string, kind: "csv" | "stripe", teams: string[], table: Table, source: string) {
  await query(
    `insert into datasets (name, kind, teams, columns, rows, source) values ($1, $2, $3, $4, $5, $6)
     on conflict (name) do update set kind = excluded.kind, teams = excluded.teams, columns = excluded.columns,
       rows = excluded.rows, source = excluded.source, updated_at = now()`,
    [name, kind, JSON.stringify(teams), JSON.stringify(table.columns), JSON.stringify(table.rows), source],
  );
}

/** A CSV from the founder's bank, accounting tool or spreadsheet. Same name replaces it. */
export async function uploadDataset(_prev: FormState, form: FormData): Promise<FormState> {
  await requireFounder();
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose a CSV file." };
  if (file.size > MAX_UPLOAD) return { error: "The file is over 2 MB. Split it by year." };
  const name = datasetName(text(form, "name") || file.name);
  if (!name) return { error: "Give the data a name, for example bank_2026." };
  let table: Table;
  try {
    table = parseCsv(await file.text());
  } catch (error) {
    return { error: (error as Error).message };
  }
  const teams = chosenTeams(form);
  await saveDataset(name, "csv", teams, table, file.name);
  await receipt("company_data", `Uploaded ${name}`, {
    inputs: { file: file.name, teams },
    output: { rows: table.rows.length, columns: table.columns },
  });
  refreshAll();
  return { ok: true, message: `Saved ${name}: ${table.rows.length} rows. ${teams.map(teamLabel).join(", ")} will read it.` };
}

export async function removeDataset(form: FormData): Promise<void> {
  await requireFounder();
  const name = text(form, "name");
  const rows = (await query("delete from datasets where name = $1 returning name", [name])) as { name: string }[];
  if (rows.length) await receipt("company_data", `Removed ${name}`);
  refreshAll();
}

async function stripe(key: string, path: string): Promise<Record<string, unknown>> {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    headers: { Authorization: `Bearer ${key}` },
    cache: "no-store",
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const message = (body.error as { message?: string } | undefined)?.message ?? `Stripe answered ${response.status}`;
    throw new Error(message);
  }
  return body;
}

async function stripeList(key: string, path: string, max = 500): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let after = "";
  while (out.length < max) {
    const page = await stripe(key, `${path}${path.includes("?") ? "&" : "?"}limit=100${after}`);
    const data = (page.data as Record<string, unknown>[]) ?? [];
    out.push(...data);
    if (!page.has_more || !data.length) break;
    after = `&starting_after=${data[data.length - 1].id}`;
  }
  return out;
}

const day = (seconds: unknown) => new Date(Number(seconds) * 1000).toISOString().slice(0, 10);
const money = (minor: unknown) => Number(minor ?? 0) / 100;

/**
 * Read-only pull from Stripe: balance, the last 90 days of charges, and active
 * subscriptions as monthly amounts. The key is used for this request only and
 * never saved. Customer names and emails are not copied.
 */
export async function pullStripe(_prev: FormState, form: FormData): Promise<FormState> {
  await requireFounder();
  const key = text(form, "key");
  if (!/^(rk|sk)_(live|test)_[A-Za-z0-9]+$/.test(key)) return { error: "That does not look like a Stripe key." };
  if (key.startsWith("sk_live_"))
    return { error: "Use a restricted key (rk_live_...) with read access only, not your secret key." };
  const teams = chosenTeams(form);
  try {
    const since = Math.floor(Date.now() / 1000) - 90 * 86400;
    const [balance, charges, subscriptions] = await Promise.all([
      stripe(key, "balance"),
      stripeList(key, `charges?created[gte]=${since}`),
      stripeList(key, "subscriptions?status=active"),
    ]);
    const asOf = new Date().toISOString().slice(0, 10);
    const balanceRows = (["available", "pending"] as const).flatMap((state) =>
      ((balance[state] as { amount: number; currency: string }[]) ?? []).map((b) => ({
        state,
        currency: b.currency,
        amount: money(b.amount),
        as_of: asOf,
      })),
    );
    const chargeRows = charges.map((c) => ({
      date: day(c.created),
      amount: money(c.amount),
      refunded: money(c.amount_refunded),
      currency: String(c.currency ?? ""),
      status: String(c.status ?? ""),
      paid: c.paid ? "yes" : "no",
      description: String(c.description ?? ""),
    }));
    const perMonth: Record<string, number> = { day: 30, week: 30 / 7, month: 1, year: 1 / 12 };
    const subscriptionRows = subscriptions.flatMap((s) =>
      (((s.items as { data?: unknown[] })?.data ?? []) as { price?: Record<string, unknown>; quantity?: number }[]).map(
        (item) => {
          const recurring = (item.price?.recurring ?? {}) as { interval?: string; interval_count?: number };
          const amount = money(item.price?.unit_amount) * (item.quantity ?? 1);
          const factor = (perMonth[recurring.interval ?? "month"] ?? 1) / (recurring.interval_count || 1);
          return {
            started: day(s.start_date),
            status: String(s.status ?? ""),
            currency: String(item.price?.currency ?? ""),
            amount,
            interval: `${recurring.interval_count || 1} ${recurring.interval ?? "month"}`,
            monthly_amount: Math.round(amount * factor * 100) / 100,
          };
        },
      ),
    );
    const save = async (name: string, rows: Record<string, string | number>[]) => {
      if (!rows.length) return 0;
      const numbered = rows.map((r, n) => ({ row: n + 1, ...r }));
      await saveDataset(name, "stripe", teams, { columns: Object.keys(rows[0]), rows: numbered }, `Stripe, ${asOf}`);
      return rows.length;
    };
    const counts = {
      stripe_balance: await save("stripe_balance", balanceRows),
      stripe_charges: await save("stripe_charges", chargeRows),
      stripe_subscriptions: await save("stripe_subscriptions", subscriptionRows),
    };
    await receipt("company_data", "Pulled from Stripe (read only)", { inputs: { teams }, output: counts });
    refreshAll();
    return {
      ok: true,
      message: `From Stripe: ${counts.stripe_charges} charges in 90 days, ${counts.stripe_subscriptions} active subscriptions, balance. The key was not saved.`,
    };
  } catch (error) {
    return { error: `Stripe: ${(error as Error).message}` };
  }
}

// Onboarding ----------------------------------------------------------------

const DECK_TYPES = /\.(pdf|txt|md)$/i;

/** A source for the teams to read: a website, a public GitHub repository, or a pitch deck. */
export async function startIntake(_prev: FormState, form: FormData): Promise<FormState> {
  await requireFounder();
  const kind = text(form, "kind");
  if (kind === "deck") {
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) return { error: "Choose your pitch deck (PDF, .txt or .md)." };
    if (!DECK_TYPES.test(file.name)) return { error: "The deck must be a PDF, .txt or .md file." };
    if (file.size > MAX_UPLOAD) return { error: "The deck is over 2 MB. Export it smaller, or as text." };
    const bytes = Buffer.from(await file.arrayBuffer());
    await query("insert into intake (kind, source, file) values ('deck', $1, $2)", [file.name, bytes]);
    await receipt("onboarding", `Gave the teams the pitch deck ${file.name}`);
  } else if (kind === "website" || kind === "repo") {
    let url = text(form, "url");
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    try {
      const parsed = new URL(url);
      if (kind === "repo" && parsed.hostname !== "github.com") return { error: "Give a github.com repository address." };
    } catch {
      return { error: "That is not a web address." };
    }
    await query("insert into intake (kind, source) values ($1, $2)", [kind, url]);
    await receipt("onboarding", `Gave the teams the ${kind === "repo" ? "repository" : "website"} ${url}`);
  } else {
    return { error: "Unknown source." };
  }
  refreshAll();
  return {
    ok: true,
    message: `Saved. ${kind === "repo" ? "Technical" : "Growth"} reads it next and proposes facts below for you to confirm.`,
  };
}

/** Accept a proposed fact into the company brain, or reject it. Only accepted facts are recorded. */
export async function decideProposal(form: FormData): Promise<void> {
  const slug = await requireFounder();
  const id = Number(text(form, "id"));
  const accept = text(form, "decision") === "accept";
  const rows = (await query(
    `update brain_proposals set status = $2, decided_at = now() where id = $1 and status = 'proposed'
     returning section, field, value, team`,
    [id, accept ? "accepted" : "rejected"],
  )) as { section: string; field: string; value: unknown; team: string }[];
  const p = rows[0];
  if (!p) return;
  if (accept) {
    const brain = (await readBrain()) as Record<string, unknown>;
    const section = { ...((brain[p.section] as Record<string, unknown>) ?? {}), [p.field]: p.value };
    await query("update company_brain set data = $1, updated_at = now() where id = 1", [
      JSON.stringify({ ...brain, [p.section]: section }),
    ]);
    if (p.section === "company" && p.field === "name" && typeof p.value === "string") await renameCompany(slug, p.value);
  }
  await receipt("onboarding", `${accept ? "Accepted" : "Rejected"} ${p.section}.${p.field} proposed by ${teamLabel(p.team)}`, {
    inputs: { proposal_id: id },
    output: { value: p.value },
  });
  refreshAll();
}

// Earned trust ----------------------------------------------------------------

/** Let an internal playbook skip approval, once it has earned it. */
export async function grantTrust(_prev: FormState, form: FormData): Promise<FormState> {
  await requireFounder();
  const skill = text(form, "skill");
  const reason = text(form, "reason");
  if (!isTrustable(skill)) return { error: "Only internal playbooks can skip approval. Outside-facing work always waits for you." };
  if (!reason) return { error: "Say why you trust it. The reason is kept with the change." };
  const [row] = (await query(
    `select count(*)::int as streak from drafts where skill = $1 and founder_decision = 'approved'
       and decided_at > coalesce((select max(decided_at) from drafts where skill = $1 and founder_decision = 'declined'), 'epoch')`,
    [skill],
  )) as { streak: number }[];
  if ((row?.streak ?? 0) < TRUST_AFTER)
    return { error: `${skill} needs ${TRUST_AFTER} approvals in a row first; it has ${row?.streak ?? 0}.` };
  await query("insert into trust (skill, reason) values ($1, $2) on conflict (skill) do update set reason = $2, granted_at = now()", [
    skill,
    reason,
  ]);
  await receipt("trust", `Trusted ${skill} to file internal work without approval`, { inputs: { reason } });
  refreshAll();
  return { ok: true, message: `${skill} now files internal work without waiting on you.` };
}

export async function revokeTrust(form: FormData): Promise<void> {
  await requireFounder();
  const skill = text(form, "skill");
  const rows = (await query("delete from trust where skill = $1 returning skill", [skill])) as { skill: string }[];
  if (rows.length) await receipt("trust", `Took back trust from ${skill}; its work waits for approval again`);
  refreshAll();
}

// Flagship plans --------------------------------------------------------------

const FLAGSHIPS: Record<string, string> = {
  fundraise:
    "Fundraise prep: get me ready to raise. Finance: how much to raise and by when. Technical: what diligence will ask. " +
    "Growth: the investor story. Design: the deck, slide by slide.",
};

/** One brief that runs as a plan across every team (orchestrator/planning, Flagship plans). */
export async function sendFlagship(form: FormData): Promise<void> {
  await requireFounder();
  const body = FLAGSHIPS[text(form, "flagship")];
  if (!body) return;
  const [brief] = (await query("insert into briefs (body) values ($1) returning id", [body])) as { id: number }[];
  await receipt("brief", `Sent brief ${brief.id} to the Orchestrator: ${text(form, "flagship")} prep`, {
    inputs: { brief_id: brief.id },
  });
  refreshAll();
}

/** Drop this company's amended copy; its teams follow the shared playbook again. */
export async function resetPlaybookAction(form: FormData): Promise<void> {
  const company = await requireFounder();
  const slug = text(form, "slug");
  const [own, shared] = await Promise.all([readPlaybook(slug, company), readSharedPlaybook(slug)]);
  if (!own?.own || !shared) return;
  const [row] = (await query(
    `insert into playbook_amendments (skill_path, reason, before_text, after_text)
     values ($1, $2, $3, $4) returning id`,
    [slug, "Went back to the shared version", own.raw.replace(/\r\n/g, "\n"), shared.raw.replace(/\r\n/g, "\n")],
  )) as { id: number }[];
  await resetPlaybook(slug, company);
  await receipt(slug.split("/").pop()!, `Went back to the shared playbook ${slug}`, { inputs: { amendment_id: row.id } });
  refreshAll();
  redirect(`/playbooks/${slug}?amended=${row.id}`);
}
