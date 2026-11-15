import type { Metadata } from "next";
import { attempt, listDatasets } from "@/lib/db";
import { stamp } from "@/lib/format";
import { teamLabel } from "@/lib/teams";
import { removeDataset } from "@/app/actions";
import { Broken } from "@/components/Broken";
import { StripePull, UploadDataset } from "@/components/DataForms";

export const metadata: Metadata = { title: "Company data · Aloft" };

export default async function Data() {
  const state = await attempt(listDatasets);
  if (!state.ok) return <Broken reason={state.reason} />;
  const datasets = state.value;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="display">
            Company data <span className="accent">the numbers your teams work from.</span>
          </h1>
          <p>
            Teams only cite what is here or in the company brain. Every row keeps its line number, so a figure in a draft
            points back to the exact line in your file.
          </p>
        </div>
      </div>

      <div className="data-grid">
        <section className="sheet sheet-body" aria-labelledby="upload-title">
          <h2 className="section-title" id="upload-title">
            Upload a CSV
          </h2>
          <UploadDataset />
        </section>
        <section className="sheet sheet-body" aria-labelledby="stripe-title">
          <h2 className="section-title" id="stripe-title">
            Read from Stripe
          </h2>
          <StripePull />
        </section>
      </div>

      <section aria-labelledby="datasets-title" style={{ marginTop: 40 }}>
        <h2 className="section-title" id="datasets-title">
          On file <span className="count">{datasets.length}</span>
        </h2>
        {datasets.length === 0 ? (
          <p className="empty">
            Nothing yet. Finance needs at least a bank export to work out burn and runway without asking you for numbers.
          </p>
        ) : (
          <div className="stack">
            {datasets.map((d) => (
              <article key={d.id} className="sheet" aria-labelledby={`ds-${d.id}`}>
                <div className="sheet-head">
                  <div>
                    <div className="draft-meta">
                      <span>{d.kind === "stripe" ? "Stripe" : "CSV"}</span>
                      <span>{d.source}</span>
                      <span>updated {stamp(d.updated_at)}</span>
                    </div>
                    <h3 className="draft-title mono" id={`ds-${d.id}`}>
                      {d.name}
                    </h3>
                  </div>
                  <form action={removeDataset}>
                    <input type="hidden" name="name" value={d.name} />
                    <button type="submit" className="btn btn-quiet">
                      Remove
                    </button>
                  </form>
                </div>
                <div className="sheet-body">
                  <p className="muted" style={{ marginTop: 0, fontSize: 14 }}>
                    {d.row_count} rows · read by {d.teams.map(teamLabel).join(", ")} · cited as{" "}
                    <span className="mono">{d.name}:&lt;row&gt;</span>
                  </p>
                  <div className="data-preview">
                    <table>
                      <thead>
                        <tr>
                          <th>row</th>
                          {d.columns.map((c) => (
                            <th key={c}>{c}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {d.preview.map((r) => (
                          <tr key={String(r.row)}>
                            <td>{r.row}</td>
                            {d.columns.map((c) => (
                              <td key={c}>{r[c]}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
