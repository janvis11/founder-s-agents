"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { grantTrust } from "@/app/actions";

function Submit() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn btn-quiet" disabled={pending}>
      {pending ? "Saving…" : "Let it skip approval"}
    </button>
  );
}

export function TrustForm({ skill }: { skill: string }) {
  const [state, action] = useActionState(grantTrust, null);
  return (
    <form action={action} className="intake-row" style={{ marginTop: 8 }}>
      <input type="hidden" name="skill" value={skill} />
      <label className="sr-only" htmlFor={`trust-${skill}`}>
        Why you trust {skill}
      </label>
      <input id={`trust-${skill}`} name="reason" className="input" required placeholder="why you trust it" />
      <Submit />
      {state?.error && (
        <p className="form-error" role="alert" style={{ flexBasis: "100%" }}>
          {state.error}
        </p>
      )}
    </form>
  );
}
