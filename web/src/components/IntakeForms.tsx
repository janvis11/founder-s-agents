"use client";

import { useActionState, useRef } from "react";
import { useFormStatus } from "react-dom";
import { startIntake, type FormState } from "@/app/actions";

function Submit({ children }: { children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn btn-quiet" disabled={pending}>
      {pending ? "Saving…" : children}
    </button>
  );
}

function Status({ state }: { state: FormState }) {
  if (state?.error) return <p className="form-error" role="alert">{state.error}</p>;
  if (state?.message) return <p className="form-ok" role="status">{state.message}</p>;
  return null;
}

/** One source for the teams to read: website, GitHub repository, or pitch deck. */
export function IntakeForm({ kind }: { kind: "website" | "repo" | "deck" }) {
  const [state, action] = useActionState(startIntake, null);
  const ref = useRef<HTMLFormElement>(null);
  const id = `intake-${kind}`;
  return (
    <form
      ref={ref}
      action={async (form) => {
        await action(form);
        ref.current?.reset();
      }}
      className="intake-form"
    >
      <input type="hidden" name="kind" value={kind} />
      <label className="label" htmlFor={id}>
        {kind === "website" ? "Your website" : kind === "repo" ? "Your public GitHub repository" : "Your pitch deck (PDF, .txt or .md)"}
      </label>
      <div className="intake-row">
        {kind === "deck" ? (
          <input id={id} name="file" type="file" accept=".pdf,.txt,.md" className="input" required />
        ) : (
          <input
            id={id}
            name="url"
            className="input"
            required
            placeholder={kind === "website" ? "https://yourcompany.com" : "https://github.com/you/product"}
          />
        )}
        <Submit>{kind === "repo" ? "Technical reads it" : "Growth reads it"}</Submit>
      </div>
      <Status state={state} />
    </form>
  );
}
