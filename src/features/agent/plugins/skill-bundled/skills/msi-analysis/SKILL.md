---
name: msi-analysis
description: Explore tissue regions, segmentation, dominant ions and quality in a loaded MSI dataset. Select evidence for reports. For a specific ion use ion-image-interpretation.
---

# MSI analysis

Use Dataset Context for metadata. Read `get_page(withImage=false)` for the state captured at question time and annotation ranks 1–10. Use `get_dataset` for the full panel.

## Explore tissue regions

- For a specific ion, respect the requested scope. For regional questions, compare prior peaks verified in this dataset or sample distinct `get_mean_spectrum_top_peaks` across m/z ranges.
- Inspect 2–4 at a time with `get_ion_image_by_mzs` (shared p99). If sparse, uniform, redundant or unavailable, try new peaks via `offset=nextOffset`, another mass range or annotated `get_ion_image_by_ranks`. Check faint ions separately if the shared scale hides detail.
- Keep complementary patterns. Stop sampling when the question is answered or further batches add no evidence. Report remaining gaps. Processed data may only expose TIC via `get_ion`. Check available `get_kmeans` and `get_umap` overlays for agreement.
- Copy each overlay's `figure` from its own tool result. Match KMeans cluster IDs and colors to the selected clusters in the discrete legend. UMAP colors show the embedding. Never infer cluster IDs from them or substitute one map for the other. If an image is missing, limit the finding to the returned data.

## Locate regional findings before reporting

- Review the patterns you plan to describe, including findings from a general reanalysis. For each distinct local pattern, choose a representative ion where the feature is clear. Diffuse or scattered signal alone needs no box.
- With vision, use `operate_ion_view` on the inspected single-ion `fig-N` to mark and export the location. Reuse matching labelled figures. Combine several locations on one overview when legible. For a small feature or thin band, add an arrowed crop. Follow `ion-image-interpretation` for current views, coordinates and comparisons.
- Refer to the visible labels in the explanation. Distinguish visual landmarks from computed segmentation and measured ROIs. If the location cannot be verified, limit the claim to what the evidence supports.

## Evidence

Page `get_annotation(rankFrom, rankTo)` for scores, siblings and alternatives. For verdicts use `annotation-review`. If empty, continue spatial analysis. For de novo identification request panel annotation. Mass searches yield candidates only. Use `metabolite-biology` for named molecules and `literature-evidence` for papers.

## Confirm the weak links

Gather evidence first, never block in the middle of a check. Check `dataset.sourceFile` before asking. For decisive gaps follow `annotation-review` with one `ask_user_question` call (max 4 questions, conservative `(Recommended)` defaults). Label pasted material `user-provided` with its URL.

## Reporting

Separate observation from interpretation. Coverage and intensity alone establish neither noise nor biomarkers. Cluster colors cannot identify anatomy. Report only recorded preprocessing. Use `report-writing` for reports.
