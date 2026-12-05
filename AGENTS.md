# Repository instructions

## Ticket delivery

For ticket implementation, continue through review, branch push, PR merge into `main`, and verification that `origin/main` contains the merged commit. A narrower user-requested endpoint, such as a review or an open PR, takes precedence.

Obtain an independent code-review agent's explicit approval of the exact final commit before completing ticket implementation. Repeat review after any later change.

## Verification

`npm test` (which includes `tests/repo-contract.test.js`, the manifest and design rules) and `npm run check` don't cover LingQ's live DOM, which has no public API and changes without notice. Prove user-visible changes on the real LingQ reader in Logan's logged-in Aside Browser (see the README's install section): normal, narrow, and short desktop windows, light and dark.

## Scope

The extension improves LingQ's own Sentence View on YouTube lessons and stays visually subordinate to it: it never replaces or restyles LingQ's sentence, vocabulary, translation, or YouTube controls, with two exceptions: Sentence Visibility hides the real sentence in place, and Focus Mode lays out LingQ's own reader while it's on and restores it exactly on exit. Mobile browsers, non-YouTube lessons, publication, telemetry, accounts, and remote configuration are out of scope. GitHub issue #7 is the original product spec; `PRODUCT.md` and `DESIGN.md` hold the product principles and the design rules behind `src/styles.css`, and Impeccable reads both.

## Task-specific references

- For GitHub issue work, read `docs/agents/issue-tracker.md`.
- When triaging issues, use the label mapping in `docs/agents/triage-labels.md`.
- When domain terminology matters, read `CONTEXT.md`, the glossary (`docs/agents/domain.md` says how to use it).

## Keep going

Before you stop, ask yourself: "Is there a next step the user would want me to take?" If so, keep going until the requested work is complete. Stay within the user's authorized scope and pause when required approval or missing information blocks the next step.
