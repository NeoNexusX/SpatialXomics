---
name: report-writing
description: Close-out step: write the structured MSI report from evidence an analysis pass has ALREADY collected. Load it only after the verdicts and the association analysis exist — never to start an analysis — and make gaps explicit.
---

# Write the analysis report

Close-out only: load after the pass has judged its molecules and completed the association analysis. Organize evidence already collected; do not restart analysis. If a field is missing, fetch only that evidence or state the gap. If the pass was cut short, write from the per-molecule notes and list unjudged ranks in section 5.

## Template

Load the template for the report type with the `skill` tool's `resourceId`; for an annotation-review report use `report-template:annotation-review:en`. Write the report in the user's language, translate headings and prose, and keep molecule names, formulas, adduct labels and shorthand unchanged. The bracketed scaffold is instructions, not prose: omit unused placeholders, and put gaps in section 5.

## Writing rules

- Every external claim carries an inline `[source title](URL)` from a tool result in this conversation; never cite from memory.
- Keep annotation status honest: accurate-mass annotations stay putative; a q-value is not the probability the name is correct; no isomer-specific claim without resolving evidence. Separate measured facts from database inference.
- Do not over-claim: no pathway activation/flux from membership, no biomarker claims, no anatomy finer than the evidence. An organ-level inference is expected when the image outline, molecule set and retrieved localization converge — mark it as an inference with its basis; keep finer compartments observational.
- Embed only images a tool returned, copied verbatim from `## Session figures` as `![caption](session-artifact:fig-N)` under the molecule they support. Never invent references or use external image URLs.
- Omit unavailable/coverage-gap bullets from the evidence sections; put all gaps in section 5. Do not copy the template's stock caveats or add per-bullet disclaimers.
- Do not narrate checks you did not run, the literature provider/fallback, or the number of searches. Present literature as a reasoned synthesis, not an abstract dump.
- Prefer tables for row lists and short paragraphs for findings; the report is for the user.

## Before sending

Check the draft and fix any miss:

- Every `fig-N` is copied verbatim from `## Session figures` and sits under the molecule it shows.
- Every molecule in section 2 has exactly one section 3 entry with one label from the closed set and a resolution level.
- No bracketed template text, stock caveat or "unavailable" bullet remains outside section 5.
- Every external claim has an inline citation from a tool result; molecule names, formulas and adduct labels are untranslated.
- Every association in section 4 rests on collected evidence and gives its denominator.