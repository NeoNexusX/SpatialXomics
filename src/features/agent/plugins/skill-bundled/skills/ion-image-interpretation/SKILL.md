---
name: ion-image-interpretation
description: Interpret a selected or specified MSI ion image, compare spatial distributions, and distinguish observed patterns from artifacts and tentative biology.
---

# Interpret ion images

Stay with the requested ion for targeted questions. For a broader regional survey, follow `msi-analysis` and compare other measured peaks even if the selected ion is uninformative.

Read `get_page(withImage=false)` for display settings. `get_ion` re-renders the selection without overlays. TIC is nonspecific.

Compare `get_ion_image_by_mzs` or annotated `get_ion_image_by_ranks` on shared p99. Group by molecule only for individual annotation reviews.

## Show where the pattern is

With vision, use `operate_ion_view` whenever your explanation depends on finding a specific feature. Reuse an existing labelled view if it already shows the feature clearly. A whole-field description alone needs no marks.

1. **Inspect the source.** Always pass `source`: use the `fig-N` from an m/z or rank query (plus `panel` for a montage), or `source="current"` with `trim` then `capture` for the current selection and pass the returned draft `fig-N` as the next source. `source="current"` excludes viewport margins; for the exact screen use `source="viewport"` and `capture` without trim. Use `get_ion(withImage=false)` for separate statistics.
2. **Locate the feature.** Use `{"type":"mark","box":[100,200,700,800],"label":"A"}` then `{"type":"export"}` for a labelled overview. Replace example coordinates and masses with verified values. A box defaults to a rectangle. Use `shape:"ellipse"` for a compact patch, `points` for a polygon or an `arrow` for a point.
3. **Export detail directly.** Use `{"type":"export","target":"A"}` for a marked shape on this source. For an unmarked area supply `box` instead of `target`. Use `capture` with the same fields for a draft. Both preserve the working frame. Omit `padding` for 8% per side or set it to 0 for a tight crop. The target outline is hidden in the detail.
4. **Compare like with like.** Put the region and masses on one action, e.g. `{"type":"export","box":[100,200,700,800],"mzs":[500,600]}`. This returns separate raw ion images on a shared p99 scale. If the source is already cropped, omit both `box` and `target`. Keep raw comparisons separate from masked or composite views.
5. **Show the result once.** Keep drafts and results apart: `capture` makes drafts for checking, `export` makes results. Embed only finished exports, overview then detail on consecutive lines when both are needed. Refer to visible labels and arrows. Describe the shape and location separately from possible anatomy. Omit drafts, superseded versions, action logs and routine tool disclaimers. Zoom does not increase measurement resolution.

Use `{"type":"crop","target":"A"}` only when later steps need a new frame, such as placing an arrow on a thin band. Start from the marked overview and check the detail with `capture` first. For arrow tips use `point` in that frame or `pixel` as an original zero-based [column,row].

Use the reported grid edges. A `box` is `[left,top,right,bottom]` with distinct edges, measured from the top left on a 0–1000 scale per axis of the current frame. Locate again after cropping or zooming. If a box misses the image, use `trim` and `capture` to locate it again on the returned draft `fig-N`. Never repeat invalid coordinates or guess a location.

## Evidence and limits

- **Coordinates:** hotspots are zero-based; `get_pixel_spectrum` is one-based; do not convert without a mapping.
- **Statistics:** `mean` is the nonzero-pixel mean; percentiles are sampled. Nonzero fraction and hotspots describe coverage/intensity, not class, S/N, quantification or biomarker status.
- **Artifacts:** boundaries, gradients, edge accumulation and isolated bright pixels; spray, damage, suppression and biology can look alike. Compare a control or optical reference only if available.
- **Limits:** pixel size bounds claims; cluster colors are not anatomy; hotspot overlap is not correlation; no computed r is exposed.

Lead with the observed pattern, then the annotation label and the uncertainty; report m/z/adduct, pixel size and display settings. Name an organ only when the outline and known localization converge; keep finer compartments observational.
