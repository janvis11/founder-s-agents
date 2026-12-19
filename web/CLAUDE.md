@AGENTS.md

# Dashboard notes (web/)

Next.js 16 App Router, React 19, TypeScript, Tailwind v4 present but styling
is plain CSS in `src/app/globals.css`.

## Layout

- `src/app/` pages: `/` front desk (signed out) or your offices (signed
  in), `/signup` build your office, `/new` open another office, `/claim`
  claim an office from before accounts, `/c/[id]` route handler that steps
  into one of your companies, `/office` office home, `/approvals` (in
  review, waiting on you, held, filed, decided), `/work-orders/[id]`,
  `/playbooks` and `/playbooks/[...slug]` (read and amend), `/ledger`
  (receipts), `/brain`, `/setup` (onboarding sources, proposed facts to
  accept or reject, and the essentials form), `/export` (JSON
  backup route), `/activity` (briefs as step timelines, Stop), `/drafts/[id]`
  (one draft in full, its review and attempts, Approve, Decline, Stop),
  `/data` (company data: CSV upload, read-only Stripe pull, preview,
  remove), `/briefing` (needs you now, the week from receipts, earned
  trust).
  `actions.ts` holds every server action, including `stopBrief`,
  `stopWorkOrder` and `setPaused`. Sending a brief only saves it; the
  runner does the rest.
- `src/components/LiveBar.tsx` the live status (runner, agents, what runs
  now, Pause), on the office under the stat tiles and on Activity;
  `StopControls.tsx` the stop and pause buttons; `LiveRefresh.tsx`
  re-renders every few seconds while work is in flight.
- `src/components/keycard/` sign in and sign up: `Keycard.tsx` (the card
  and reader), `KeycardSignIn.tsx`, `KeycardSignUp.tsx`, `SignaturePad.tsx`,
  `IssueKeycard.tsx`, `useSwipe.ts`. `src/components/Logo.tsx` the mark.
- `src/components/office/` the isometric office: `iso.ts` projection
  helpers, `zones.ts` room colours (shared by server and client),
  `Office.tsx` the SVG scene, room labels and the slide-in room drawer.
- `src/lib/`: `accounts.ts` the install's accounts database (accounts,
  sessions, memberships; `currentAccount()`); `session.ts` signed session
  cookie, header names, `sameHost()` for redirects; `companies.ts`
  registry (`web/.data/companies.json`), random company ids;
  `sql.ts` one database per company (`query` uses `currentCompany()`, which
  checks membership; `queryFor(id)` an explicit one); `db.ts` typed
  queries; `lock.ts` old passcodes, used only to claim; `office.ts` maps work orders onto rooms,
  `playbooks.ts` reads `../skills` (the shared default) and the company's
  own copies in `.data/companies/<id>/skills/` (amendments write there,
  never to `../skills`), `agents.ts` checks the six
  gateways' `/health` and reads the runner's heartbeat file
  (`../harness/logs/runner.heartbeat`), `teams.ts`, `workOrders.ts`, `format.ts`, `diff.ts`,
  `markdown.ts`, `rubric.ts`, `csv.ts` (CSV reader that keeps each row's
  line number), `trust.ts` (which playbooks may earn trust; same list as
  TRUSTABLE in `harness/runner.py`).
- `src/proxy.ts` (Next 16 name for middleware): `/` and `/signup` are
  open; `/new`, `/claim`, `/c/*` need a valid signed session; everything
  else also needs the `fc_company` cookie. It only checks the cookie
  signature (no database), and is the only place the `x-fc-account`,
  `x-fc-session` and `x-fc-company` headers are set (client copies are
  stripped). The server checks the session is live and the founder is a
  member before any company data is read.
- `src/instrumentation.ts` opens every company's database at server start
  so each is served on its port for the agents straight away.
- `scripts/dev.mjs` is `npm run dev`: starts `next dev` on 127.0.0.1. The
  dashboard process itself opens the databases and runs one PGlite socket
  server per company.

## Rules that matter

- Every server action inside a company calls `requireFounder()` first; it
  returns the company id only when the signed-in founder is a member. The
  proxy alone is not enough (Next docs, Data Security). Account actions
  (`signUp`, `signIn`, `createCompany`, `claimCompany`) use `queryFor(id)`.
- Isolation (D9): never list, count or name another founder's company;
  "not yours" and "does not exist" must look identical; company ids are
  random, never derived from names.
- Every founder action writes a receipt (`agent_run_logs`, agent
  `founder`).
- Blocked tier is enforced server side too, not just hidden in the UI.
- Never open a company's database folder from two processes at once:
  stop the running server before starting another, or before moving or
  deleting anything under `web/.data`.
- Bind to 127.0.0.1 (no login beyond the passcode).

## Gotchas hit before

- A class named `.contents` collided with Tailwind's `contents` utility
  (display: contents). Check class names against Tailwind utilities.
- A server component cannot read a constant exported from a "use client"
  file; shared constants go in a plain module (that is why `zones.ts`
  exists).
- New routes need `npx next typegen` before `tsc` knows `PageProps<"/x">`.
- The root layout (header) does not re-render on client navigation: after
  sign in or sign up use a full page load (`window.location.assign`), and
  call `revalidatePath("/", "layout")` before redirects in actions.
- In dev `request.url` can say `localhost` while the browser is on
  127.0.0.1, so redirects lose the session cookie. Build redirect URLs with
  `sameHost(request, path)`.
- `tsc` with the dev server running can fail on half-written files in
  `.next/dev/types`; stop the server or delete that folder first.
- After big edits the dev server can serve stale server HTML (hydration
  mismatch on colours). Restart it and delete `.next/dev` if so.
- `npx tsc --noEmit` takes minutes on this machine; run in background.
- Screenshots in the browser pane fail after programmatic scrolling with an
  emulated viewport; use a tall viewport instead, or read the page text.
- The Windows browser pane opens `localhost`, but the server binds
  127.0.0.1: navigate to http://127.0.0.1:3000.

## Design state

White theme, ink structure (no blue chrome), logo is an isometric block,
office fits one screen on landscape displays, large edge-to-edge office, every office object coloured,
each room its own colour (see `zones.ts`), amber for what needs the founder,
rose for blocked. `DESIGN.md` describes an earlier direction; the code is
the source of truth. Janvi rejects: plain or boring layouts, pure black and
white, bluish dark themes, glow effects.
