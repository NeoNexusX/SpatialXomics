---
name: literature-evidence
description: Retrieve and grade published evidence for MSI molecules, tissues or methods, or supply citations for a report. Use retrieved abstracts to assess support; title-only metadata cannot substantiate a mechanism.
---

# Literature evidence

Retrieve for the specific claim, not a molecule-name sweep. Keywords: molecule/class, tissue/compartment, modality, outcome/mechanism; start broad for common molecules and label class-level evidence.

Choose freely between `pubmed_search` and `europepmc_search` by need (either can be used first, or both together with `excludeIds`): PubMed excels at precise peer-reviewed journal searches using MeSH (`[MeSH Terms]`), field tags (`[tiab]`), and `pubType`; Europe PMC covers preprints, open-access full-text availability, citation counts, sorting by citations or date, and cursor pagination (do not pass PubMed `[tiab]`/`[MeSH Terms]` syntax to Europe PMC). When an abstract lacks critical method or localization details and an open-access PMCID is available, inspect specific sections or keyword-matched passages with `europepmc_fulltext`. If results are thin, off-topic, or errored, reformulate, broaden or narrow terms/filters, switch to the other literature database, or use web search (`web_search` or `exa_web_search`) — label web-search claims as web-source and never invent a DOI from a title. Zero hits across the sources you tried = no literature found; a tool failure = coverage gap; neither proves the claim is false. Rewording within one database is not a source change: if only one database was searched, report no results in that database, not "no literature found". Preprints are not peer-reviewed and must be flagged as such.

A nonempty result is not support: judge the abstract (or retrieved full-text passage) against the exact molecule/class, tissue/compartment, modality and outcome; title-only, missing, irrelevant or contradictory records do not support it. When initial hits do not settle the claim, iterate from a different angle — broaden or narrow terms/filters, switch database, or paginate — passing seen `paper_ids` in `excludeIds` when helpful, until evidence is sufficient or absence is reasonably confirmed; do not repeat the exact same query. When nothing supports the claim, report no supporting evidence retrieved — not that the claim is false.

Distinguish direct evidence (same molecule, tissue/modality), transferable evidence (other omics or class-level imaging), mechanism background and contradicting findings; state the applicability limit, including unconfirmed species/isomer/adduct specificity.

Synthesize: compare molecule/class, tissue/compartment, modality and outcome against the claim, then give a reasoned conclusion with its limit. Use only returned text and retrieved PMID/DOI values; never copy unverified citations. Do not dump abstracts; quote at most one short decisive phrase.

Return a verdict (supported / partially supported / unsupported / no supporting literature retrieved), key findings with sources, and the main limitation; a narrow interpretation needs one or two embedded citations. Tool/HTTP failures are coverage gaps, not evidence of absence.