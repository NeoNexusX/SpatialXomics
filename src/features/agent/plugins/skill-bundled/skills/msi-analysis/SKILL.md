---
name: msi-analysis
description: Analyze a loaded MSI dataset, assess data quality, or collect the evidence for an analysis report using page evidence, annotations and targeted knowledge queries. For one ion image load ion-image-interpretation; to audit annotation rows load annotation-review; for an adduct question load adduct-isotope-analysis; to format a finished pass load report-writing.
---

# MSI analysis

Scope: dataset-level analysis and evidence selection. Route focused work to `annotation-review` (judged rows), `adduct-isotope-analysis`, `ion-image-interpretation`, `literature-evidence`, `metabolite-biology` and `report-writing`.

Use static metadata already in Dataset Context. Call `get_page` once when the request depends on the current selection or annotation results; its annotation block previews rank 1-10, and `get_annotation(rankFrom=..., rankTo=...)` pages deeper. `get_dataset` gives the full panel. These tools only read data and render images.

## Choose the next evidence

- **Quality / dominant ions:** `get_mean_spectrum_top_peaks(offset=..., limit=..., mzMin=..., mzMax=...)` reads the continuous mean spectrum by descending intensity, paged by a zero-based window. Processed data may expose TIC without extractable ion images.
- **Spatial overview:** `get_ion_image_by_mzs(mzs=[...])` for specified m/z, `get_ion_image_by_ranks(ranks=[...])` for annotation rows; both fix p99 and a shared range. Hotspots are zero-based; `get_pixel_spectrum` is one-based — do not convert without a mapping.
- **Selected ion:** `get_ion` re-renders with the user's display parameters; processed-data TIC also comes from it.
- **Segmentation:** `get_kmeans` and `get_umap` return overlays; cluster colors are not anatomy and neither exposes inter-ion correlation.

## Annotations

`get_annotation` rows carry scores, `adductFit`, `spatialScore`/`chaos`, `siblings` and same-peak alternatives; read exact rows by ranks. Summarize the panel here; send a full judgement to `annotation-review`. If there are no annotations, say so; for de novo matching ask the user to run the annotation panel, then inspect its candidates. `kegg_mass_search` and `pubchem_formula_search` establish candidates, not identities.

## Biology and literature

Use the identity and knowledge tools as needed; load `metabolite-biology` for a named molecule and `literature-evidence` for a literature task.

## Confirm the weak links

Gather evidence first — never block in the middle of a check; a failed tool is a coverage gap. Ask only when a decisive issue remains unresolved after your analysis: one `ask_user_question` call (max 4), with a conservative `(Recommended)` default (treat as unverified / not enough to judge / skip). Do not ask for facts already in `get_page`'s `dataset.sourceFile` (organism, part, condition, matrix, solvent). Pasted content is `user-provided` evidence, labelled with its URL. Full three-check wording: `annotation-review`.

## Quality and reporting

Separate observation from interpretation: a nonzero-pixel mean is not S/N, nonzero fraction is not a biomarker classifier, cluster colors are not anatomy. Describe preprocessing only if recorded. For a report load `report-writing`; accurate-mass annotations remain putative.