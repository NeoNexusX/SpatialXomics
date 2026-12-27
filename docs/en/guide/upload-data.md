# Upload Data

Upload paired imzML/ibd files, fill in metadata, and manage the datasets you contribute.

**Author:** Chen Kejiang

**Feedback:** Found a bug or have a suggestion? Open a [GitHub Issue](https://github.com/NeoNexusX/SpatialXomics/issues) or email **jydong@xmu.edu.cn**.

## Upload a Dataset

Click **Upload New Dataset** to open the upload dialog.

![Upload button](https://cdn.neonexus.top/docs/20260908174622409.jpg_view)

![Upload dialog](https://cdn.neonexus.top/docs/20260908174725075.jpg_view)

### 1. Select Files

Click **Choose Files** and select both the `.imzML` and `.ibd` files. They must share the same base filename.

![File picker](https://cdn.neonexus.top/docs/20260908175048689.jpg_view)

### 2. Visibility

**Make dataset public** is selected by default. The `.ibd` file of a public dataset must be at least **10 MB**.

Clear the checkbox to keep the dataset off the public list. Anyone with the share link can sign in to view the details and download the original files.

![Visibility toggle](https://cdn.neonexus.top/docs/20260908175221284.jpg_view)

### 3. Fill in Metadata

Fields marked with \* are required. The spectrum and storage modes are read from the imzML header and pre-filled — changing one asks for confirmation.

If a value isn't listed, choose **Other** and type it in English (Greek letters, µ and ° are allowed). The case is kept as typed; full-width punctuation, curly quotes and dashes are converted automatically. Organism, organism part and ionisation source become part of the file name, so they cannot contain `% / \ < > : " | ? *`.

![Metadata form](https://cdn.neonexus.top/docs/20260908193210320.jpg_view)

#### Acquisition Parameters

Selecting a model suggests an analyzer and ionisation source. For example, choosing **timsTOF fleX** fills in **Q-TOF** and **MALDI**. Check both against the actual configuration and edit as needed. When importing imzML, explicit acquisition parameters take precedence over suggestions. Leave the model blank if unknown.

| Field | Required | Description | Values |
|---|---|---|---|
| **Polarity** | Yes | Ion polarity | Positive / Negative |
| **Ionisation Source** | Yes | Ionization method | MALDI, DESI, ESI, SIMS, AP-MALDI, AP-SMALDI, nano-DESI, AFADESI, LDI, SALDI, MALDI-2, LAESI, IR-MALDESI, Other |
| **Instrument Model** | No | Model, grouped by manufacturer | timsTOF fleX, Orbitrap Exploris 480, iMScope QT, SYNAPT XS, Other |
| **Analyzer** | Yes | Mass analyzer type | Orbitrap, FTICR, TOF, TOF/TOF, Q-TOF, Q-MRT, IT-TOF, Ion Trap, Quadrupole, FTMS, Other |
| **Pixel Size X (μm)** | Yes | Horizontal pixel size | Integer, 1–200 |
| **Pixel Size Y (μm)** | Yes | Vertical pixel size | Integer, 1–200 |
| **Spectrum Mode** | Yes | Spectrum type | profile (continuous) / centroid (peak-picked) |
| **Storage Mode** | Yes | imzML storage mode | continuous / processed |
| **Solvent** | Depends | Solvent composition | Shown as **Matrix Solvent** for MALDI sources: the solvent used to prepare the matrix solution; leave empty if none was used, e.g. for sublimation. Each entry is "amount + unit + component". Units: `%` (composition, ≤100), `mM`, `μM`, `nM`, `M`, `mg/mL`, `μg/mL` (mass concentration requires a volume); choose `Other` to type a custom unit. Components include Water, ACN, Acetic acid, Ammonium fluoride, etc. |
| **MALDI Matrix** | Depends | Matrix compound | CHCA, DHB, Super-DHB, NEDC, Sinapinic acid, 9-AA, Norharmane, DAN, DAN-HCl, 2,6-DHAP, 2,5-DHAP, FMP-10, DCTB, MBT, Ionic liquid matrices, Gold / Silver nanoparticle |
| **Matrix Application** | Depends | How matrix was applied | Spraying, Airbrush, Automated sprayer, Vibrational vaporization, Sublimation, Spotting, Droplet deposition, Inkjet printing |
| **m/z** | No | Reference m/z for resolving power | Number |
| **Resolving Power** | No | Resolution value | Number |

#### Dynamic Fields by Ion Source

Whether Solvent, MALDI Matrix, and Matrix Application are required depends on the selected ion source:

| Ion Source Family | Solvent | MALDI Matrix | Matrix Application |
|---|---|---|---|
| MALDI / MALDI-2 / AP-MALDI / AP-SMALDI | Optional | Required | Required |
| ESI / DESI / nano-DESI / AFADESI / IR-MALDESI / LAESI | Required | Optional | Optional |
| SIMS / LDI / SALDI / Other / (none) | Optional | Optional | Optional |

#### Sample Information

| Field | Required | Description | Example Values |
|---|---|---|---|
| **Organism** | Yes | Species | Human, Mouse, Rat, Pig, Chicken, Zebrafish, Fruit fly, Arabidopsis, Maize, Wheat, Barley, Tomato, Rapeseed, Grapevine, E. coli, Yeast |
| **Organism Part** | Yes | Tissue location | Brain, Heart, Liver, Lung, Kidney, Colon, Breast, Ovary, Prostate, Lymph node, Tumor, Cells, Root, Leaf, Seed, Microbial colony, Whole organism |
| **Condition** | Yes | Experimental condition | Control, Wild type, Healthy, Disease, Cancer, Infection, Injury, Drug-treated, Exposure, Genetic modification, Time-course |
| **Sample Stabilization** | Yes | Preservation method | Fresh, Fresh frozen, Snap frozen, FFPE, Fixed (formalin), Fixed (paraformaldehyde), Ethanol fixed, Dried |
| **Growth Conditions** | No | How sample was grown | In vivo, Ex vivo, Surgical specimen, In vitro, Cell culture, 2D culture, 3D culture, Organoid, Agar culture, Growth chamber, Field-collected |
| **Tissue Modification** | No | Tissue pre-processing | None, CMC embedding, Gelatin embedding, HPMC/PVP embedding, OCT embedding, Sucrose cryoprotection, Sectioned, Cryosectioned, Microdissected, Homogenized, Washed, Digested, Stained |
| **Ethics Approval Number** | Depends | Approval number from the ethics committee | Required for human samples, optional for other species. Enter it as printed on the approval letter, e.g. KY-2026-001 (up to 128 characters, Chinese allowed). If no approval was needed, enter Exempt and the reason |

## What Happens During Upload

The upload runs entirely in the browser and streams to Alibaba Cloud OSS. The combined size of the source files in one upload is capped at **200 GB**:

1. A Web Worker hashes the source files with MD5 and asks the server whether the content already exists. A hit reuses the stored copy immediately.
2. On a miss, the client fetches temporary STS credentials and initializes a multipart upload.
3. The pair is compressed to a ZIP64 archive and uploaded part by part while it is still being produced, so the archive is never written to disk.
4. A credit gate, a part queue, and a concurrency governor keep memory bounded and adapt the upload parallelism to the measured bottleneck.
5. Progress, speed, and per-part retry are reported in **Upload Progress**. A part that exhausts its retries stops the pipeline and leaves a resumable session behind.

Interrupted uploads can be resumed from the banner at the top of the upload dialog. The session is kept in a single `localStorage` entry (`oss_upload_session_v2`) that records the dataset's public id, source filenames, and compression settings, because a resumed part must reproduce the exact same archive bytes. Only one resumable session exists at a time — starting another upload overwrites it. Sessions left by older releases are discarded rather than migrated.

## My Datasets

After uploading, your dataset appears under **Datahub > My Datasets**. See [Dataset Overview](./dataset-overview) for how to view details, download, and share.

![My Datasets](https://cdn.neonexus.top/docs/20260908203828434.jpg_view)
