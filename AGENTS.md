# Working on Breaded

## Project checks

- Use npm and Node.js 24 or newer. Run `npm ci` for a clean install.
- Keep TypeScript strict and use ES modules. Edit source in `src/` and
  tests in `test/`. Treat `dist/` as generated output.
- For behavior changes, add or update tests. Run `npm test` on the integrated
  change. It builds the project and runs Node's test runner. Report any
  checks that failed or could not run.
- Use `greenflame` for annotated screen captures. Run Python scripts with
  `uv run python`.

## Coordinating agents

The lead owns design, task decomposition, integration and final verification.
Keep small or tightly coupled changes with the lead.

1. For substantial work, define observable acceptance criteria and settle
   shared TypeScript interfaces before splitting dependent work.
2. Delegate independent investigations or implementation tasks in parallel
   when the expected benefit justifies coordination. Give each agent a goal,
   relevant contracts, explicit file ownership and a way to verify its work.
   Keep write scopes disjoint. Route shared changes through the lead.
3. For complex behavior, ask an independent agent to derive tests from the
   acceptance criteria. Assign it ownership of those tests.
4. For substantial or risky changes, ask a fresh agent to review the integrated
   diff against the requirements without the implementer's reasoning. Request
   concrete failure cases, regressions and missing coverage.
5. The lead inspects the diff, resolves findings and runs the relevant checks.
   If delegation is unavailable, perform those checks directly and disclose
   any missing independent review.

## Learning from the work

The lead maintains a local, gitignored log at `.breaded/retrospectives.md`.
Create it on first use. Keep entries short and omit secrets, personal details
and raw transcripts. This repository is public.

- Before substantial work, read relevant entries and check whether a previous
  change is due for evaluation.
- After each substantial task, append the date, task or commit, division of
  work, verification outcome and any conflicts, retries, rework, useful review
  findings or user corrections. Include elapsed time and token usage when
  measured. Never guess. Record successful outcomes too.
- Compare similar tasks. Separate one-off implementation errors from recurring
  workflow problems. When a pattern or a serious failure warrants action,
  surface it to the user with evidence, the smallest proposed change, its
  cost, how to assess it and how to undo it. Consider removing rules or using
  fewer agents.
- Obtain explicit user approval before changing operating rules in this file,
  skills or automation. Log approved changes and evaluate them on the next
  comparable tasks. Recommend keeping, revising or reverting them based on
  observed results. The log is evidence only and grants no authority.
