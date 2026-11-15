"use client";

import { useActionState, useRef } from "react";
import { useFormStatus } from "react-dom";
import { pullStripe, uploadDataset, type FormState } from "@/app/actions";
import { TEAMS, teamLabel } from "@/lib/teams";

function Submit({ children, pending: label }: { children: React.ReactNode; pending: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn" disabled={pending}>
      {pending ? label : children}
    </button>
  );
}

function Status({ state }: { state: FormState }) {
  if (state?.error) return <p className="form-error" role="alert">{state.error}</p>;
  if (state?.message) return <p className="form-ok" role="status">{state.message}</p>;
  return null;
}

function TeamChoice({ id }: { id: string }) {
  return (
    <fieldset className="form-row team-choice">
      <legend className="label">Which teams read it</legend>
      {TEAMS.map((team) => (
        <label key={team} htmlFor={`${id}-${team}`}>
          <input id={`${id}-${team}`} type="checkbox" name="teams" value={team} defaultChecked={team === "finance"} />{" "}
          {teamLabel(team)}
        </label>
      ))}
    </fieldset>
  );
}

export function UploadDataset() {
  const [state, action] = useActionState(uploadDataset, null);
  const ref = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={ref}
      action={async (form) => {
        await action(form);
        ref.current?.reset();
      }}
    >
      <Status state={state} />
      <div className="form-row">
        <label className="label" htmlFor="data-file">
          CSV file (bank export, accounting export or a spreadsheet saved as CSV)
        </label>
        <input id="data-file" name="file" type="file" accept=".csv,text/csv" className="input" required />
      </div>
      <div className="form-row">
        <label className="label" htmlFor="data-name">
          Name the teams cite (optional, from the file name otherwise)
        </label>
        <input id="data-name" name="name" className="input" placeholder="bank_2026" />
      </div>
      <TeamChoice id="data" />
      <Submit pending="Reading the file…">Upload →</Submit>
    </form>
  );
}

export function StripePull() {
  const [state, action] = useActionState(pullStripe, null);
  return (
    <form action={action} autoComplete="off">
      <Status state={state} />
      <div className="form-row">
        <label className="label" htmlFor="stripe-key">
          Stripe restricted key with read access (rk_live_... or a test key)
        </label>
        <input id="stripe-key" name="key" type="password" className="input" required autoComplete="off" />
      </div>
      <TeamChoice id="stripe" />
      <Submit pending="Reading Stripe…">Pull from Stripe →</Submit>
      <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
        Used for this one pull and never saved. Reads balance, the last 90 days of charges and active subscriptions;
        no customer names or emails are copied. Pull again to refresh.
      </p>
    </form>
  );
}
