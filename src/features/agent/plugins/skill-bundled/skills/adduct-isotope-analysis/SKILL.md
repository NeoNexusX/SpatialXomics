---
name: adduct-isotope-analysis
description: Assess adduct assignments for MSI annotation rows from acquisition fit, observed mass differences and the size of the molecule's adduct-ion family. Use for adduct plausibility or ion-family questions; isotope-pattern fitting and MS/MS search are unavailable.
---

# Adduct evidence

Scope: adduct labels only. Identity and biology are given; no lookups, no overall verdict.

Read `adductFit`, `siblings` (the molecule's other adduct ions, including rows outside the window) and `samePeak` from `get_annotation(ranks=[...])`.

1. **Count `siblings.length + 1` and name the adducts.** Each additional adduct ion strengthens the assignment; one ion is less corroborated, not disproof.
2. **Check spacings and `adductFit`** against polarity/matrix/additives and acquisition tolerance: Na–H ≈ 21.9819 Da, K–H ≈ 37.9559 Da (singly charged only). Trust the row over a remembered table. Consistent spacings and several ions support an ion family; isomers remain unresolved.

Return the evidence; keep the annotation putative.