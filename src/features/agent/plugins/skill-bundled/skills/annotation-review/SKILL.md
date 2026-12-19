---
name: annotation-review
description: Review, compare or rank existing MSI annotations using engine evidence, candidate identity and biological plausibility. Verify pathway membership with KEGG compound and pathway lookups; use msi-analysis for de novo matching.
---

# Review existing annotations

**Non-negotiables**

- Annotation rows are hypotheses: accurate mass never confirms an identity, and every molecule gets exactly one label from the closed set under Verdicts.
- Run B1–B7 for the window to completion — a failed tool is a recorded gap, never a blocker — with a literature attempt for every judged molecule, common ones included.
- Never write an image reference, citation, number or verdict you did not receive or derive from a check.

## Workflow

Run these steps in order; the labels are the evidence steps cited under Verdicts. Adapt to the question: a single-row question needs only that row's evidence pass, a dataset-wide question may skip the per-molecule pass. Every judged molecule still gets its own evidence pass and verdict.

| Step      | What you do                                                                                                                    | Tool / skill                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------- |
| **A1**    | Load this skill                                                                                                                | `skill`                           |
| **A2**    | Confirm annotations and read the dataset context once                                                                          | `get_page`                        |
| **A3**    | Take the first window from the rank 1–10 preview; later windows follow B9                                                    | `get_page` / `get_annotation`     |
| **B1**    | Read the window's engine scores                                                                                                | —                                 |
| **B2**    | Ion images for the window's molecules                                                                                          | `get_ion_image_by_ranks`          |
| **B3**    | Batch identity checks of the window's candidate names                                                                          | `pubchem_compound_lookup`         |
| **B4**    | Tissue/disease context for the molecules whose tissue matters                                                                  | `sxo_hmdb_lookup`                   |
| **B5**    | Pathway membership                                                                                                             | `sxo_kegg_search` → `sxo_kegg_compound` |
| **B6**    | Pathway members or map, only when needed                                                                                       | `sxo_kegg_pathway`                  |
| **B7**    | Literature for every judged molecule                                                                                           | `literature-evidence`             |
| **B8**    | Assess each molecule independently (one entry per molecule, adduct rows merged); do not fix labels yet                         | —                                 |
| **B9**    | Stop only after finishing the current window, at ten `supported but putative` candidates or when the annotation set is exhausted; never skip an unjudged row to reach the ten | —                                 |
| **C0**    | Weak links: reason first, ask only about decisive unresolved issues                                                            | see Confirm the weak links        |
| **C**     | Association analysis over the judged molecules                                                                                 | —                                 |
| **D**     | Write the report                                                                                                               | `report-writing`                  |
| **X1–X5** | On demand: archived item, dataset panel, rows already discussed, same-peak mass check, a molecule across all loaded rows        | see tool list                     |

A2 → A3 → B1–B7 is one pass over one window; finish it before B8. B9 ends the scan only when ten distinct molecules carry `supported but putative` or the annotation set is exhausted — a candidate is a distinct molecule name, adduct rows merged. Finish the window you took before stopping, and never skip an unjudged row to reach the ten; a row only screened is unscanned. Only then reason through outstanding weak links yourself, ask only about truly unresolved decisive issues (C0), then run the association analysis (C) and write (D).

Read `get_page` once. For a broad audit, rank 1–10 is only the first window, not the whole review; B9 decides whether to fetch `11–20` and beyond. Page at once when the preview is truncated. With no annotations, say a review needs results and offer de novo matching only if it addresses the request.

Walk the ranking in order and count distinct molecule names, not rows — adduct rows of one molecule count once. For a broad audit, keep taking windows until ten distinct molecules carry `supported but putative` or the set is exhausted; finish the window you took. A window short of that is a reason for the next window, not a stopping point. `supported but putative` is the target itself, so do not wait for MS/MS-confirmed identities; other verdicts still get judged and reported but do not count toward the ten. Do not upgrade an ambiguous row to reach the quota. For a narrower question, stop when it is answered. Advance with `paging.nextRank` when a check contradicts the rows or the current window still falls short of the audit target; unresolved isomers, one adduct ion, low intensity and an uninformative spatial score are not reasons. A window may return fewer rows than requested — follow the cursor. Do not jump out of rank order to fetch `samePeak` rows; report them as alternatives and keep the row putative. An unexamined competitor alone is not `insufficient evidence`; later windows surface it. Use exact `ranks` only to re-read rows already discussed, never to pull competitors.

Assess each candidate independently before relating molecules: run its engine reading and knowledge checks without borrowing another verdict, and merge the adduct rows carrying the same molecule name into one entry. Only after B9 ends the scan do you look for connections; a molecule first surfacing during association goes back through its own assessment. As each assessment completes, write a 2–4 line evidence note as assistant text — image observation, decisive citations with URLs, its `fig-N` handles and a draft label. These notes survive a cut-short turn.

## Evaluate evidence

- Read the weights from `panel.weights` (mass / adduct / spatial, normalised). Each row carries `totalScore`, `massScore`, `adductFit`, `chaos`, `spatialScore` and `q`. A q-value is not the probability a named isomer is correct. A `spatialScore` equal to `0.2 × chaos` is the engine floor: spatial evidence unavailable, not weak — do not downgrade for it.
- Intensity is not confidence: a weak ion is still a valid putative annotation; low intensity limits detectability and image quality, not identity.
- **Adducts.** Load `adduct-isotope-analysis` when adduct fit or ion-family support can move the verdict. Isotope patterns and MS/MS are out of scope: missing M+1/M+2 is a threshold gap, not evidence of absence.
- **Spatial evidence.** Load `ion-image-interpretation` to read the images, separate artifacts from pattern and describe anatomy at the supported level. An organ-level inference needs direct localization evidence, not tissue presence or plausibility; otherwise write "consistent with" rather than assigning the organ.
- **Origin** orders candidate names as a prior; it is not spectral evidence and is sometimes mislabelled. An origin inconsistent with the sample is a question to flag, never on its own a reason for `unsupported` or "false positive". Sum composition does not resolve fatty-acyl positions or stereochemistry.

## Target knowledge checks

- **Identity.** Judge the returned record as the tool describes; then check the formula against the annotation row and keep a sum composition as a class-level assignment, not a unique structure. Add `withImage=true` only when the report needs the structure.
- **Context and pathways.** Use `sxo_hmdb_lookup` for RefDB tissue/disease context where it matters; a missing record is limited coverage, not absence — if that gap would change a verdict, use the paste rescue under Confirm the weak links. Read pathway membership from `sxo_kegg_compound`; use `sxo_kegg_pathway` only when pathway members or a map are needed. Membership is descriptive — never enrichment, activity or flux — and formula-only KEGG hits remain ambiguous. Continue incomplete member pages before reporting totals. For live/current KEGG data, use official `kegg_*` only after a snapshot miss/unavailability or when the user specifically needs current official data. For a standalone question about a named molecule, load `metabolite-biology`.
- **Same-peak competitors.** A `sxo_kegg_mass_search` hit is a candidate, not an identity, and does not override spatial or adduct evidence. When candidates share one centroid and no measurement separates them, do not let tissue plausibility or literature about one candidate pick the winner: keep each assignment putative with the competitor flagged, or mark the peak unresolved; plausibility is not a check on this ion.
- **Literature.** Load `literature-evidence` and apply it to every judged molecule; report its synthesized conclusion and applicability limit, never abstracts.

For PubChem and ChEBI, batch distinct names (up to 25 inputs, default 5 queries per page, maximum 8). HMDB uses the SXO RefDB XML snapshot and accepts accessions only, paged by its input window. Submit independent KEGG searches separately. DEFAULT to `sxo_kegg_*`; use live official `kegg_*` only after a snapshot miss/unavailability or when current official data is specifically required. Do not routinely query both. A completed zero-hit reverse scan is a result, not a fallback trigger.

Use `pubchem_compound_lookup(names=[...])` for named candidate identities and judge the returned record as a whole: whether the returned name/synonyms denote the intended candidate, whether its formula is consistent with the annotation row, what its `description` says about biological context, and whether `inchikey` helps distinguish same-name structures. Formula is one consistency check, not the identity verdict. Add `withImage=true` when the report needs the molecule's 2D structure: it attaches one PNG per returned CID (1–4 names per call, no offset/limit) from the same record as the text, so it shows what the name resolved to — not proof that the resolution was right. A fuzzy name hit may be a related compound or derivative; verify the returned identity before using any mismatch against the row. `description` is background, not proof of the measured species. Library masses are not returned because they derive from the same formula and add no independent evidence; independent mass evidence starts from the observed m/z — the engine's `errPpm` or `sxo_kegg_mass_search`. Keep lipid shorthand and class evidence from the annotation result, and do not treat a sum composition as a unique structure. Use `sxo_hmdb_lookup(ids=[...])` for tissue/disease context; name mode is unavailable, so resolve accessions elsewhere first. A missing record means limited coverage, not absence from tissue. Call `chebi_lookup` only when an ontology definition or parent class is actually needed; it ranks by relevance and does not verify identity.

For pathway membership, read the `pathways` list returned by `sxo_kegg_compound(ids=[...])`. HMDB pathway lines carry the KEGG map id, so use it directly; take the KEGG Compound ID from an HMDB profile instead of guessing with search. To reverse-search a pathway across all loaded annotations, use `sxo_kegg_pathway_reverse_search(pathwayId="map...")`; it reports matched ranks, member counts and coverage. Use `sxo_kegg_pathway(ids=[...], withImage=true)` for pathway details and a map. Membership is descriptive, not activity or enrichment. Continue incomplete member pages before reporting totals. Formula-only hits remain ambiguous candidates.

A proxy/API failure is unavailable evidence, not an unmapped molecule; never build a local KEGG index.

## Confirm the weak links

Run B1–B7 to completion first — **never block in the middle of a check**: a failed tool is a recorded coverage gap and the scan continues. Then reason through the outstanding items yourself. Ask only when a **decisive** issue remains unresolved and the tools cannot settle it: one `ask_user_question` call (at most 4 questions), apply the answers, then give verdicts.

**1. An identity match you could not settle.** Compare the record yourself first; ask only when the name/synonyms point elsewhere, the formula disagrees, or one name covers several structures. Show the returned name, CID, formula and `inchikey`. Options: `treat as unverified, record this dimension unavailable (Recommended)` / `same molecule` / `related compound or derivative, not the same molecule` / `salt or adduct form, same parent`. Until answered, never use a mismatch from an unverified hit against the row.

**2. A literature conclusion you could not settle.** Synthesize the abstracts first. Ask only about the decisive claim that would flip a verdict or carry the spatial–tissue correspondence, at most 1–2 per turn. Options: `not enough to judge, record unavailable (Recommended)` / `supports the claim` / `supports only a weaker claim, soften the wording` / `not relevant, search again with different keywords`. `supports the claim` does not upgrade the evidence class — record "the user confirmed this abstract is relevant", never "the literature confirmed it".

**3. A failed knowledge tool the user can rescue by pasting.** Only for a proxy/network failure, never a 404 or empty record. Give the exact page URL and the one section you need; the box holds 2000 characters. Options: `skip, record unavailable and continue (Recommended)` only. Ask for the section in the free-text box. A reply without pasted text is a skip. Pasted content is **user-provided evidence, not a tool result**: label it "user-provided, excerpted from \<URL\>".

Rules for all three:

- The first option carries `(Recommended)` and must be the safe default for a user who walked away — never `same molecule` or `supports the claim`; timeout auto-submits it.
- Empty `selected` with no `custom` is a skip: continue and do not ask again. `auto: true` was filled by the timer — say you proceeded with the default.
- Never ask for facts the tools already read — organism, part, condition, matrix, application and solvent are in `dataset.sourceFile` (matrix/solvent also `acquisition`); ask only if the field is empty. Never ask for a verdict label, approval of a read-only call, or the report language. Beyond those, ask whenever the answer would change the result.
- Saying a tool failed and where to look is a statement, not a question: put the URL in the answer and continue. Use `ask_user_question` only when you will wait for the paste.

## Verdicts

Run the B1–B7 pass for the window, but record only the dimensions that can move this label and actually did; an unchecked dimension is unavailable, never filled from another molecule. Include an evidence bullet only when it carries actual supporting or contradicting evidence; put all gaps in section 5.

| Dimension                                                                   | What to say, briefly                                                                                                             | Evidence step |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| Mass evidence                                                               | `errPpm` against instrument resolution; any independent mass-search finding                                                      | A3            |
| Adduct & acquisition                                                        | `adductFit` and the adduct-ion count (`siblings.length + 1`); whether spacings fit the proposed shifts                           | A3            |
| Spatial evidence                                                            | what the images show, including differences between adduct ions                                                                  | B2            |
| Chemical identity                                                           | whether the record denotes the candidate and fits the row; candidate count feeds the resolution level, not the verdict          | B3 / B5       |
| **Biological background (read with the image, checked against literature)** | image distribution against literature and HMDB in this molecule's own assessment; cite the basis                               | B2 + B4 / B7  |
| Competing identities                                                        | `samePeak` alternatives, and whether any check actually favours one                                                              | A3            |

**Read the images and literature together in each molecule's own review**, saying how directly the evidence applies to the observed distribution. Follow `literature-evidence` for depth and stopping.

**Biological background is a consistency check, never a veto.** An origin inconsistent with the sample, or a compartment the tissue should not contain, is flagged and carried into the unresolved-identity section. On its own it never produces `unsupported` or "false positive" and does not demote a verdict whose other dimensions agree; it becomes `conflicting evidence` only when a check on the measured ion favours a competing identity — not because the competitor is biologically plausible or has tissue literature. Plausible biology is not corroboration either.

Give every molecule exactly one verdict from the closed set, using the labels verbatim in the user's language and no qualifiers such as `(flagged)`.

| English                  | 中文       | Meaning                                                                                                                         |
| ------------------------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `supported but putative` | 支持但推定 | Engine and external checks agree; identity not confirmed by MS/MS or a standard                                                  |
| `conflicting evidence`   | 证据冲突   | A check actively contradicts the row, or favours a competing identity                                                            |
| `insufficient evidence`  | 证据不足   | The decisive check could not be run and nothing else settles it                                                                  |
| `unsupported`            | 不支持     | Positive evidence against the assignment after verifying the record is the intended candidate, not a fuzzy hit or circular mass comparison |

Report resolution level separately: composition / class / isomer (组成级 / 类别级 / 异构体级). Unresolved isomers keep `supported but putative`. A long candidate list, unresolved sn-/double-bond position, an unexamined same-peak name, one adduct ion, low intensity and an implausible `origin` are not downgrades — state the limitation. A timed-out HMDB or failed proxy is a coverage gap, not `insufficient evidence`, when the remaining checks agree.

## Association analysis

For a broad audit, enter this section only after ten `supported but putative` molecules exist or the annotation set is exhausted. Compare molecules only after each has its own verdict, using the evidence already collected. Start from spatial co-distribution, adduct-ion counts, metabolic relationships, shared mechanisms or origins, and shared pathways or classes. For each association name the molecules, the supporting observation or source and what it supports; give the coverage denominator; embed the relevant ion images when the finding rests on spatial overlap. Only `supported but putative` molecules enter claims; list `unsupported` and `conflicting evidence` molecules in section 5.

- **Regional evidence.** For a localized claim with vision, reuse its single-ion fig-N in operate_ion_view to export a labelled locator and a crop or arrow when helpful. Use that marked evidence under the same molecule. Describe the visible pattern without assigning anatomy from intensity alone.
- **Spatial co-distribution.** Reuse section 3 images; fetch a joint figure only when side-by-side adds information.
- **Adduct-ion count.** Compare `siblings.length + 1`; a recurring family describes preparation, not biology.
- **Metabolic branch, mechanism or contamination.** Assess with identities and retrieved literature; a negative finding is still a result.
- **Shared pathways or classes.** Intersect the `pathways` lists from B5; for dataset-wide coverage use `kegg_pathway_annotations`, and for a molecule seen in a pathway or the literature use `get_annotation(molecules=[...])` across loaded rows. Report mapped/matched counts and the denominator; an empty intersection is a result.

Do not run extra KEGG queries to fill the section or widen claims until something appears. Co-occurrence is not enrichment, activation, flux or causation; spatial co-distribution is not identity. A molecule first surfacing here goes back through its full independent assessment; a formula lookup alone is not one.

## Respond

Load `report-writing` and follow its Template section; the resource is `report-template:annotation-review:en`. Write in the user's language, keep molecule names, formulas and adduct labels unchanged, and use the template's five sections and ion table with the verdict labels and resolution level. A short answer to a narrow row question needs no template.

Put images under the evidence of the molecule they support, as the template's image rules specify; reuse fetched images and never build a gallery. For a 2D structure use `pubchem_compound_lookup(..., withImage=true)`, say which CID it belongs to — the image is not identity proof — and link the record if unavailable.

Report associations after the verdicts, include pathway coverage when queried, do not imply checks you did not run, and recommend MS/MS, a standard or isomer resolution for the remaining uncertainty. Avoid fixed score cutoffs.