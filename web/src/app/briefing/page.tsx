import Link from "next/link";
import type { Metadata } from "next";
import {
  attempt,
  listBriefs,
  listEscalated,
  listLatestDrafts,
  listOpenContradictions,
  listProposals,
  modelUse,
  teamWeek,
  trustRows,
  weekNumbers,
} from "@/lib/db";
import { age } from "@/lib/format";
import { teamLabel } from "@/lib/teams";
import { TRUST_AFTER, isTrustable } from "@/lib/trust";
import { revokeTrust } from "@/app/actions";
import { Broken } from "@/components/Broken";
import { TrustForm } from "@/components/TrustForm";

export const metadata: Metadata = { title: "Briefing · Aloft" };

export default async function Briefing() {
  const state = await attempt(() =>
    Promise.all([
      listLatestDrafts(),
      listEscalated(),
      listOpenContradictions(),
      listProposals(),
      listBriefs(50),
      weekNumbers(),
      teamWeek(),
      modelUse(),
      trustRows(),
    ]),
  );
  if (!state.ok) return <Broken reason={state.reason} />;
  const [drafts, escalated, contradictions, proposals, briefs, week, teams, models, trust] = state.value;

  const waiting = drafts.filter((d) => d.tier === "approve" && d.verdict === "pass" && !d.founder_decision);
  const held = drafts.filter((d) => d.tier === "blocked" && !d.decided_at);
  const broken = briefs.filter((b) => b.status === "broken");
  const needs = contradictions.length + waiting.length + held.length + escalated.length + proposals.length + broken.length;
  const firstTime = week.reviewed_orders ? Math.round((100 * week.passed_first_time) / week.reviewed_orders) : null;
  const tokens = models.reduce((sum, m) => sum + m.tokens, 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="display">
            Briefing <span className="accent">what needs you, and what your office did.</span>
          </h1>
          <p>
            The few things only you can decide, batched in one place, then the last seven days from the receipts.
            Disagreements between teams come first and stay unresolved until you decide.
          </p>
        </div>
      </div>

      <section aria-labelledby="needs-title">
        <h2 className="section-title" id="needs-title">
          Needs you now <span className="count">{needs}</span>
        </h2>
        {needs === 0 ? (
          <p className="empty">Nothing waits on you. Send a brief from the office when there is something to do.</p>
        ) : (
          <ul className="filed-list">
            {contradictions.map((d) => (
              <li key={`c${d.id}`}>
                <Link className="mono" href={`/drafts/${d.id}`}>
                  {d.work_order_id}
                </Link>
                <span>Teams disagree</span>
                <span className="serif" style={{ fontSize: 16 }}>
                  {teamLabel(d.team)} and {d.contradiction?.with}: {d.contradiction?.about ?? d.contradiction?.why_it_matters}
                </span>
                <span className="mono muted" style={{ fontSize: 12 }}>
                  {age(d.created_at)} ago
                </span>
              </li>
            ))}
            {waiting.map((d) => (
              <li key={`w${d.id}`}>
                <Link className="mono" href={`/drafts/${d.id}`}>
                  {d.work_order_id}
                </Link>
                <span>Waiting on your approval</span>
                <span className="serif" style={{ fontSize: 16 }}>
                  {d.summary ?? d.skill}
                </span>
                <span className="mono muted" style={{ fontSize: 12 }}>
                  {age(d.created_at)} ago
                </span>
              </li>
            ))}
            {held.map((d) => (
              <li key={`h${d.id}`}>
                <Link className="mono" href={`/drafts/${d.id}`}>
                  {d.work_order_id}
                </Link>
                <span>Held: only you can do it</span>
                <span className="serif" style={{ fontSize: 16 }}>
                  {typeof d.content.blocked_action === "string" ? d.content.blocked_action : d.summary}
                </span>
                <span className="mono muted" style={{ fontSize: 12 }}>
                  {age(d.created_at)} ago
                </span>
              </li>
            ))}
            {escalated.map((w) => (
              <li key={`e${w.id}`}>
                <Link className="mono" href={`/work-orders/${w.id}`}>
                  {w.id}
                </Link>
                <span>Escalated after three tries</span>
                <span className="serif" style={{ fontSize: 16 }}>
                  {teamLabel(w.team)}: {w.summary}
                </span>
                <span className="mono muted" style={{ fontSize: 12 }}>
                  {age(w.updated_at)} ago
                </span>
              </li>
            ))}
            {proposals.length > 0 && (
              <li>
                <Link className="mono" href="/setup">
                  set up
                </Link>
                <span>Facts to confirm</span>
                <span className="serif" style={{ fontSize: 16 }}>
                  {proposals.length} fact{proposals.length === 1 ? "" : "s"} your teams read from your sources
                </span>
                <span />
              </li>
            )}
            {broken.map((b) => (
              <li key={`b${b.id}`}>
                <Link className="mono" href="/activity">
                  brief {b.id}
                </Link>
                <span>Brief could not be planned</span>
                <span className="serif" style={{ fontSize: 16 }}>
                  {b.error ?? b.body.slice(0, 120)}
                </span>
                <span className="mono muted" style={{ fontSize: 12 }}>
                  {age(b.created_at)} ago
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="week-title" style={{ marginTop: 40 }}>
        <h2 className="section-title" id="week-title">
          Your office this week
        </h2>
        <div className="week-tiles">
          <div className="sheet sheet-body">
            <b>{week.answered}</b>
            <span>of {week.briefs} briefs answered</span>
          </div>
          <div className="sheet sheet-body">
            <b>{week.drafts}</b>
            <span>drafts from {week.work_orders} work orders</span>
          </div>
          <div className="sheet sheet-body">
            <b>{firstTime === null ? "none yet" : `${firstTime}%`}</b>
            <span>passed review first time</span>
          </div>
          <div className="sheet sheet-body">
            <b>{week.bounces}</b>
            <span>sent back by the Reviewer, {week.escalated} escalated</span>
          </div>
          <div className="sheet sheet-body">
            <b>
              {week.approved} / {week.declined}
            </b>
            <span>you approved / declined</span>
          </div>
          <div className="sheet sheet-body">
            <b>{tokens.toLocaleString("en")}</b>
            <span>model tokens used</span>
          </div>
        </div>

        {teams.length > 0 && (
          <ul className="filed-list" style={{ marginTop: 18 }}>
            {teams.map((t) => (
              <li key={t.team}>
                <span className="mono">{t.team}</span>
                <span>{teamLabel(t.team)}</span>
                <span className="serif" style={{ fontSize: 16 }}>
                  {t.drafts} drafts, {t.passed} passed, {t.bounced} sent back
                </span>
                <span />
              </li>
            ))}
          </ul>
        )}
        {models.length > 0 && (
          <details style={{ marginTop: 14 }}>
            <summary className="mono muted" style={{ fontSize: 13, cursor: "pointer" }}>
              Model use by agent
            </summary>
            <ul className="filed-list" style={{ marginTop: 10 }}>
              {models.map((m) => (
                <li key={`${m.agent}-${m.model}`}>
                  <span className="mono">{m.agent}</span>
                  <span className="mono">{m.model ?? "unknown model"}</span>
                  <span className="serif" style={{ fontSize: 16 }}>
                    {m.calls} calls, {m.tokens.toLocaleString("en")} tokens
                  </span>
                  <span />
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <section aria-labelledby="trust-title" style={{ marginTop: 40 }}>
        <h2 className="section-title" id="trust-title">
          Earned trust
        </h2>
        <p className="muted" style={{ margin: "-6px 0 12px", fontSize: 14 }}>
          After {TRUST_AFTER} approvals in a row, an internal playbook can file its work without waiting on you. Anything
          the outside world would see always waits, and held work never moves.
        </p>
        {trust.length === 0 ? (
          <p className="empty">No playbook has drafts you have decided on yet.</p>
        ) : (
          <div className="stack">
            {trust.map((t) => (
              <div key={t.skill} className="sheet sheet-body">
                <div className="draft-meta">
                  <span className="mono">{t.skill}</span>
                  <span>
                    {t.streak} approved in a row, {t.approvals} in all
                  </span>
                </div>
                {t.granted_at ? (
                  <div className="intake-row" style={{ marginTop: 8 }}>
                    <span>
                      Files internal work without approval. Your reason: {t.reason}
                    </span>
                    <form action={revokeTrust}>
                      <input type="hidden" name="skill" value={t.skill} />
                      <button type="submit" className="btn btn-quiet">
                        Take it back
                      </button>
                    </form>
                  </div>
                ) : !isTrustable(t.skill) ? (
                  <p className="muted" style={{ fontSize: 14, margin: "8px 0 0" }}>
                    Outside-facing: always waits for you.
                  </p>
                ) : t.streak >= TRUST_AFTER ? (
                  <TrustForm skill={t.skill} />
                ) : (
                  <p className="muted" style={{ fontSize: 14, margin: "8px 0 0" }}>
                    {TRUST_AFTER - t.streak} more approval{TRUST_AFTER - t.streak === 1 ? "" : "s"} in a row before it can
                    skip approval.
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
