---
name: report-writing
description: Finish an MSI report from collected evidence, check regional figures and state gaps. For annotation reviews, load after verdicts and association analysis.
---

# Write the analysis report

Use this skill after analysis. Organize the evidence already collected. Fetch only missing evidence or figures without restarting the analysis. For an annotation review, wait for molecule verdicts and association analysis. If the pass was cut short, write from the per-molecule notes and list unjudged ranks in section 5.

## Template

For an annotation-review report, load `report-template:annotation-review:en` with the `skill` tool's `resourceId`. The numbered section rules below apply to that template only. For general MSI reports, organize findings around the user's question. Write in the user's language, translate headings and prose, keep molecule names, formulas, adduct labels and shorthand unchanged, and omit unused placeholders.

## Writing rules

- Every external claim carries an inline `[source title](URL)` from a tool result in this conversation; never cite from memory.
- Keep annotation status honest: accurate-mass annotations stay putative; a q-value is not the probability the name is correct; no isomer-specific claim without resolving evidence. Separate measured facts from database inference.
- Do not over-claim: no pathway activation/flux from membership, no biomarker claims, no anatomy finer than the evidence. An organ-level inference is expected when the image outline, molecule set and retrieved localization converge — mark it as an inference with its basis; keep finer compartments observational.
- Place the marked overview beside the regional finding. Follow it with a matching detail on the next line for a small or subtle feature. Embed each final figure once. Keep drafts and results apart: never embed a `capture` draft, only finished exports. Omit duplicate unmarked images and intermediate steps.
- Embed only images a tool returned, copied verbatim from tool results or `list_figures` as `![caption](session-artifact:fig-N)` under the finding they support. Never invent references or use external image URLs.
- Reuse pixels already in context. If unsure, check `list_figures` for current visibility. Call `view_figures` only when you need to inspect a `[metadata only]` image. Copying a reference requires no image retrieval.
- Omit unavailable/coverage-gap bullets from the evidence sections; put all gaps in section 5. Do not copy the template's stock caveats or add per-bullet disclaimers.
- Do not narrate checks you did not run, the literature provider/fallback, or the number of searches. Present literature as a reasoned synthesis, not an abstract dump.
- Prefer tables for row lists and short paragraphs for findings; the report is for the user.

## Before sending

Review every regional claim, including those introduced while summarizing a general analysis. Can the reader locate the feature on a labelled image of the correct ion or TIC? For a missing locator, use `operate_ion_view` on the inspected source to export the marked overview and any needed arrowed detail. Follow `ion-image-interpretation` for placement. Respect text-only requests. If the location cannot be verified, narrow the claim and state the gap. Only cite labels visible in the final figures.

- Every `fig-N` matches its tool result or `list_figures` and the stated m/z or TIC.
- Every molecule in section 2 has exactly one section 3 entry with one label from the closed set and a resolution level.
- No bracketed template text, stock caveat or "unavailable" bullet remains outside section 5.
- Every external claim has an inline citation from a tool result; molecule names, formulas and adduct labels are untranslated.
- Every association in section 4 rests on collected evidence and gives its denominator.
