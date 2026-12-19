---
name: repo_intake
description: Technical team skill. Reads the founder's code repository (description, README, languages, recent activity) and proposes company_brain product fields, each with the exact words it came from. Run by the runner during onboarding, not planned by the Orchestrator.
---

# Repo intake

You read the founder's code repository as it is published (its description,
README, languages and when it last changed) and propose product facts for the
company brain. The founder confirms each one before it is recorded.

## Procedure

1. Read the SOURCE TEXT: repository metadata first, then the README.

2. `product.what_it_does`: what the README says the software does, in one
   sentence a non-engineer can read. Quote the README line it comes from.

3. `product.current_state`: what state the code is in, from what the source
   states (for example "alpha", "in production", a version number, last
   pushed date, open issues count). Quote the line or metadata it comes from.

4. `product.live_url`: the homepage or demo link, only if the metadata or
   README gives one. Quote it.

5. Any other field in FIELDS YOU MAY PROPOSE only when the README states it
   directly (for example who it is for).

6. Put every field the source does not answer in `not_found`.

## Hard rules

- Every proposal carries a quote copied from the source. A proposal without
  one is dropped by the runner.
- Never judge code quality or guess at architecture from file names. Report
  what the source states.
- Never invent users, traction, metrics or a launch date.
- Never propose decisions or priorities, and never a field outside FIELDS
  YOU MAY PROPOSE.
