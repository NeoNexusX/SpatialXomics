---
name: literature-evidence
description: Retrieve and grade published evidence for MSI molecules, tissues or methods, or supply citations for a report. Use retrieved abstracts to assess support; title-only metadata cannot substantiate a mechanism.
---

# Literature evidence

Retrieve for the specific claim, not a molecule-name sweep. Keywords: molecule/class, tissue/compartment, modality, outcome/mechanism; start broad for common molecules and label class-level evidence.

Start with `pubmed_search(query=..., maxResults=3)`. If it errors or has no useful hits, try another source — `europepmc_search` or `web_search` — before concluding absence. PubMed and Europe PMC return abstracts; `web_search` returns page excerpts, so label its claims as web-source and never invent a DOI from a title. Zero hits across the sources you tried = no literature found; a tool failure = coverage gap; neither supports the claim. A second PubMed wording is not a source change: if only PubMed was searched, report "no PubMed results", not "no literature found". Preprints are not peer-reviewed by default.

A nonempty result is not support: judge the abstract against the exact molecule/class, tissue/compartment, modality and outcome; title-only, missing, irrelevant or contradictory records do not support it. If none supports the claim, make one complementary second search with different wording and the first pass's `paper_ids` as `excludeIds`; do not repeat the same search. Stop and report no supporting abstract retrieved — not that the claim is false. Keep this semantic second search separate from switching sources after a failure or zero hits.

Distinguish direct evidence (same molecule, tissue/modality), transferable evidence (other omics or class-level imaging), mechanism background and contradicting findings; state the applicability limit, including unconfirmed species/isomer/adduct specificity.

Synthesize: compare molecule/class, tissue/compartment, modality and outcome against the claim, then give a reasoned conclusion with its limit. Use only returned text and retrieved PMID/DOI values; never copy unverified citations. Do not dump abstracts; quote at most one short decisive phrase.

Return a verdict (supported / partially supported / unsupported / no supporting literature retrieved), key findings with sources, and the main limitation; a narrow interpretation needs one or two embedded citations. Tool/HTTP failures are coverage gaps, not evidence of absence.