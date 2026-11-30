---
name: metabolite-biology
description: Explain a named metabolite in its tissue or disease context using identity, HMDB context, KEGG membership and retrieved literature. For user-named or already-accepted molecules, not a dataset annotation review.
---

# Metabolite biology

Explain one named molecule at a time. Do not run the annotation-review workflow or issue annotation verdicts.

1. **Identity**: `pubchem_compound_lookup(names=[...])` for name/synonyms, formula and identifiers; `kegg_compound(ids=[...])` or `kegg_find` when no C id is known. Formula alone is not identity, and fuzzy hits may be derivatives. Use `chebi_lookup` only when a role or ontology definition matters.
2. **Context**: `hmdb_lookup(ids=[...])` for the tissue/role/disease profile; resolve the accession first. A missing or unreachable profile is limited coverage, not biological absence.
3. **Pathways**: read the `pathways` list returned by `kegg_compound`. Membership is not enrichment, pathway activity or causality.
4. **Literature**: start with `pubmed_search` for the molecule/tissue/claim; if it errors or has no useful hits, try `europepmc_search` or `web_search`, labelling web results as web-source. Use abstracts, not titles; synthesize, do not dump.
5. **Concentration sanity**: HMDB normal ranges can flag implausible claims, but MSI is not quantitative without standards.

State the identity and its uncertainty, the tissue/function/pathway evidence with citations, and the main applicability limit. Keep isomer-specific claims putative.