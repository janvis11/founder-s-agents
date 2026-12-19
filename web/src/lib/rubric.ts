import { readPlaybook } from "./playbooks";
import { currentCompany } from "./sql";

/** Check id -> its line in review_rubric (this company's copy if amended), so a bounce names its rule. */
export async function rubricChecks(): Promise<Record<string, string>> {
  const rubric = await readPlaybook("review_rubric", await currentCompany());
  const checks: Record<string, string> = {};
  if (!rubric) return checks;
  for (const match of rubric.raw.matchAll(/^- `([A-Z]\d+)` (.+(?:\n {2,}.+)*)/gm)) {
    checks[match[1]] = match[2].replace(/`/g, "").replace(/\s+/g, " ").trim();
  }
  return checks;
}
