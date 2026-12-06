# Domain Docs

Single-context repo. `CONTEXT.md` at the root is the glossary, and ADRs go in `docs/adr/`. If any of these files don't exist, proceed silently. Don't flag their absence; don't suggest creating them upfront. `/domain-modeling` creates them when a term or decision is first resolved.

- Name domain concepts (issue titles, proposals, test names) with the glossary's terms, not the synonyms it marks _Avoid_. A concept missing from the glossary is either invented language or a gap to note for `/domain-modeling`.
- For architectural work, read the ADRs that touch the area you're working in, when present.
- If your output contradicts an ADR, say so explicitly rather than overriding it silently.
