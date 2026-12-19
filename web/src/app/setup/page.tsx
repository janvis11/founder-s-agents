import Link from "next/link";
import type { Metadata } from "next";
import { attempt, getCompanyBrain, listIntake, listProposals, type CompanyBrain } from "@/lib/db";
import { age } from "@/lib/format";
import { teamLabel } from "@/lib/teams";
import { decideProposal } from "@/app/actions";
import { Broken } from "@/components/Broken";
import { IntakeForm } from "@/components/IntakeForms";
import { LiveRefresh } from "@/components/LiveRefresh";
import { SetupForm } from "@/components/SetupForm";

export const metadata: Metadata = { title: "Set up · Aloft" };

const SOURCE = { website: "website", repo: "repository", deck: "pitch deck" } as const;

function current(brain: CompanyBrain, section: string, field: string): string | null {
  const value = (brain as Record<string, Record<string, unknown> | undefined>)[section]?.[field];
  return value === null || value === undefined || value === "" ? null : String(value);
}

export default async function Setup() {
  const state = await attempt(() => Promise.all([getCompanyBrain(), listIntake(), listProposals()]));
  if (!state.ok) return <Broken reason={state.reason} />;
  const [row, sources, proposals] = state.value;
  const brain = row?.data ?? {};
  const reading = sources.some((s) => s.status === "waiting" || s.status === "reading");

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="display">
            Company essentials <span className="accent">the five things every team reads first.</span>
          </h1>
          <p>
            Give the teams what you already have and they propose the facts, each with the words it came from. You
            confirm every one. Runway, positioning, priorities and decisions can be added later in the{" "}
            <Link href="/brain">company brain</Link>.
          </p>
        </div>
      </div>

      <LiveRefresh active={reading} />
      <section className="sheet sheet-body" aria-labelledby="intake-title" style={{ maxWidth: 960, marginBottom: 32 }}>
        <h2 className="section-title" id="intake-title">
          Start from what you have
        </h2>
        <div className="intake-grid">
          <IntakeForm kind="website" />
          <IntakeForm kind="deck" />
          <IntakeForm kind="repo" />
        </div>
        {sources.length > 0 && (
          <ul className="filed-list" style={{ marginTop: 18 }}>
            {sources.slice(0, 6).map((s) => (
              <li key={s.id}>
                <span className="mono">{SOURCE[s.kind]}</span>
                <span>
                  {s.status === "waiting"
                    ? "Waiting for the runner"
                    : s.status === "reading"
                      ? "Being read now"
                      : s.status === "failed"
                        ? "Could not be read"
                        : "Read"}
                </span>
                <span className="serif" style={{ fontSize: 15, overflowWrap: "anywhere" }}>
                  {s.source}
                  {s.error && (
                    <span className="muted" style={{ display: "block", fontSize: 13 }}>
                      {s.status === "failed" ? s.error : `Dropped: ${s.error}`}
                    </span>
                  )}
                </span>
                <span className="mono muted" style={{ fontSize: 12 }}>
                  {age(s.created_at)} ago
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {proposals.length > 0 && (
        <section aria-labelledby="proposals-title" style={{ maxWidth: 960, marginBottom: 32 }}>
          <h2 className="section-title" id="proposals-title">
            Proposed by your teams <span className="count">{proposals.length}</span>
          </h2>
          <p className="muted" style={{ margin: "-6px 0 12px", fontSize: 14 }}>
            Nothing here is in the company brain until you accept it.
          </p>
          <div className="stack">
            {proposals.map((p) => {
              const now = current(brain, p.section, p.field);
              return (
                <article key={p.id} className="sheet sheet-body proposal">
                  <div className="draft-meta">
                    <span className="mono">
                      {p.section}.{p.field}
                    </span>
                    <span>
                      {teamLabel(p.team)}, from your {SOURCE[p.kind]}
                    </span>
                  </div>
                  <p className="serif" style={{ fontSize: 18, margin: "8px 0" }}>
                    {String(p.value)}
                  </p>
                  <blockquote className="proposal-quote">&ldquo;{p.quote}&rdquo;</blockquote>
                  {now && (
                    <p className="muted" style={{ fontSize: 13 }}>
                      Replaces: {now}
                    </p>
                  )}
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                    <form action={decideProposal}>
                      <input type="hidden" name="id" value={p.id} />
                      <input type="hidden" name="decision" value="accept" />
                      <button type="submit" className="btn btn-amber">
                        Accept
                      </button>
                    </form>
                    <form action={decideProposal}>
                      <input type="hidden" name="id" value={p.id} />
                      <input type="hidden" name="decision" value="reject" />
                      <button type="submit" className="btn btn-quiet">
                        Reject
                      </button>
                    </form>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      <h2 className="section-title">Or type them</h2>
      <SetupForm
        mode="edit"
        defaults={{
          name: brain.company?.name,
          one_liner: brain.company?.one_liner,
          stage: brain.company?.stage,
          what_it_does: brain.product?.what_it_does,
          icp_who: brain.icp?.who,
        }}
      />
    </>
  );
}
