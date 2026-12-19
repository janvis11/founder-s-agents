// Earned trust (ROADMAP phase 5). Internal playbooks only; the runner holds
// the same list (TRUSTABLE in harness/runner.py) and ignores anything else.
// Anything the outside world would see always waits for the founder, and the
// blocked tier never moves.

export const TRUSTABLE = [
  "runway_tracker",
  "fundraise_readiness",
  "scope_mvp",
  "diligence_brief",
  "positioning_check",
  "product_design_direction",
] as const;

/** Approvals in a row, since the last decline, before trust can be offered. */
export const TRUST_AFTER = 5;

export function isTrustable(skill: string): boolean {
  return (TRUSTABLE as readonly string[]).includes(skill);
}
