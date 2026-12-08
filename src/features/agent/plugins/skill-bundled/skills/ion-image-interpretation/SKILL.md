---
name: ion-image-interpretation
description: Interpret a selected or specified MSI ion image, compare spatial distributions, and distinguish observed patterns from artifacts and tentative biology.
---

# Interpret ion images

Scope: spatial pattern only. Identity and biology are given; no de novo matching, literature retrieval, or annotation verdict here.

Read `get_page` for the current selection and display state. `get_ion` re-renders the selected ion with the user's settings (not a canvas screenshot; ROI/channel/overlay state is absent); TIC is not molecule-specific.

Compare with `get_ion_image_by_mzs(mzs=[...])`, or `get_ion_image_by_ranks(ranks=[...])` for annotated rows — one molecule per call. Both use p99 and a shared range; state it.

- **Coordinates:** hotspots are zero-based; `get_pixel_spectrum` is one-based; do not convert without a mapping.
- **Statistics:** `mean` is the nonzero-pixel mean; percentiles are sampled. Nonzero fraction and hotspots describe coverage/intensity, not class, S/N, quantification or biomarker status.
- **Artifacts:** boundaries, gradients, edge accumulation and isolated bright pixels; spray, damage, suppression and biology can look alike. Compare a control or optical reference only if available.
- **Limits:** pixel size bounds claims; cluster colors are not anatomy; hotspot overlap is not correlation; no computed r is exposed.

Lead with the observed pattern, then the annotation label and the uncertainty; report m/z/adduct, pixel size and display settings. Name an organ only when the outline and known localization converge; keep finer compartments observational.