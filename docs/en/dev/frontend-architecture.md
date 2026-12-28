<script setup>
import ArchDiagram from '../../.vitepress/theme/ArchDiagram.vue'
</script>

# Frontend Architecture

<ArchDiagram name="spatialxomics.architecture" title="System overview" />

## Directory Responsibilities

- `src/app`: application shell and global entry components.
- `src/views`: route pages that compose feature capabilities; existing pages may contain limited page-coordination logic.
- `src/shared`: HTTP, authentication, configuration, generic components, composables, types, and utilities that do not belong to one business feature.
- `src/features/<module>`: business modules with `api`, `components`, `composables`, `constants`, `mappers`, `services`, `stores`, `types`, or `utils` as needed. Current modules: `agent`, `auth`, `collections`, `databases`, `datasets`, `home`, `license`, `news`, `upload`, `users`, `vizworkbench`, `workspace`.
- `src/i18n`: the app-wide vue-i18n instance, type definitions, and locale messages. Messages are organized as `locales/{locale}/{namespace}.json`; core namespaces (`common`, `auth`) are loaded at startup, while feature namespaces are lazy-loaded alongside their routes.
- `src/services`: infrastructure-oriented readers and clients shared by multiple features — Zarr (`zarr`, including the `zarrFetch` HTTP reader), clustering, and PubChem.
- `src/router`: route declarations plus authentication/authorization guards.
- `src/workers`: the worker shared by the upload flow; feature-owned workers may remain inside their module.

## Dependency Direction

- `shared` should not depend on a concrete `features` module.
- Features may depend on `shared` and cross-module `services`.
- Avoid reaching directly into another feature's internals. Extract genuinely shared behavior to an appropriate `shared` or `services` API.
- Views and workspace pages may compose multiple features, while requests, calculations, and side effects should normally live in composables/services.
- **Locale message files must live under `src/i18n/locales/`, not `src/shared/`.** The `manualChunks` config in `vite.config.ts` merges `src/shared/**` (except `config/`) into a single eager chunk; placing locale files there would bundle every language and namespace into the initial load, defeating lazy loading.

These are maintenance conventions, not fully enforced import laws. The current ESLint architecture rule explicitly blocks deprecated root aliases such as `@/components/*`, `@/composables/*`, `@/utils/*`, `@/stores/*`, `@/types/*`, and `@/constants/*`; it does not automatically reject every cross-feature import. `src/features/agent` has its own plugin boundary rules, described below.

## Reuse First

Check this table before writing a new page or list. If something falls short, extend it instead of adding a near copy. Everything lives in `src/shared` unless noted.

| Need | Use |
| --- | --- |
| Requests, paging, page size, and stale responses of a paged list | `usePagedList`, with `PaginationFooter` below the list |
| Admin tables (header, skeleton rows, empty state, paging) | `DataTable` |
| List toolbar | `ListToolbar`, `SearchInput`, `FilterMenu`, `SortSelect` |
| Load failure with retry, full-block state | `LoadErrorAlert`, `StateCard` |
| Status badge | `StatusBadge` |
| File names, text containing *m/z* | `FileName`, `MzText` |
| A dataset row in a list | `DatasetRow` in `features/datasets` |
| Phone or tablet, regardless of window width | `useMobileDevice` |
| Confirmation dialog, delete flow | `ConfirmDialog`, `useConfirmDelete` |
| Form controls | `IconInput`, `IconSelect`, `SelectWithOther`, `TagInput` |
| Form validation and account field rules | `useFormValidation` and `validationRules.ts` in `features/auth` |
| Picking local files from a button | `useFileDialog` from VueUse |
| Ordering of other async requests | `useLatestRequest` |
| Error text, HTTP status, deliberate cancellation | `errorText`, `httpStatus`, `isAbortError` |
| Display of numbers, bytes, dates, and pixel sizes | `utils/format.ts` |
| Download, copy | `utils/download.ts`, `useCopyToClipboard` |
| Drag tracking, popover placement | `usePointerDrag`, `useAnchoredPosition` |
| JSON in `localStorage` | `utils/jsonStorage.ts` |
| Names and order of dataset metadata fields | `features/datasets/constants/fileMetadataFields.ts` |
| Normalizing different spellings of polarity | `normalizePolarity` in `chem/polarity.ts` |
| UI text used by more than one feature | `common.json`, for example `common.action.*` and `common.state.*` |

## State Boundaries

- Keep transient UI state in the component.
- Put page/module shared state in the owning feature's composable and use a store when warranted.
- Authentication is a global cross-cutting capability. Its current store is `src/shared/auth/authStore.ts`, not `features/auth/stores`.
- Keep server data in API/composable state unless it genuinely needs cross-page caching.
- Result-page typed arrays and reader instances are owned by composables/services and released when the run changes or the component unmounts.

<ArchDiagram name="auth.architecture" title="Authentication and permissions" />

## Background Work and Large Data

- Upload ZIP/MD5 work runs in `src/workers/zip-compress.worker.ts`.
- Annotation (database CSV parsing, feature matching, scoring, FDR and spatial-score computation) and KMeans run in workers owned by `vizworkbench` (`utils/annotation/annotation.worker.ts`, `kmeans.worker.ts`); the ion images used for annotation are read from Zarr on the main thread and handed to the worker.
- Zarr is read by `zarrFetch`: `GET /processes/{public_id}/zarr` returns the CDN URL of the Zarr root (`zarr_url`; the domain is the backend's `oss_cdn_domain`, shared with RAW downloads and set per environment), and a directory grant. The reader adds `?sxauth={access_token}` to object requests and renews the grant at `refresh_at` on the next read. `zarr.json` is revalidated on every read (`cache: 'no-cache'`) and chunks use the browser HTTP cache; the CDN domain must send CORS headers (`Access-Control-Allow-Origin`).
- The workbench starts root, coordinate and layout reads together. Processed images need TIC and coordinates. Continuous images use the shared m/z axis, selected ion slices and coordinates. If `spectra` metadata stalls for 300 ms, the reader checks `ion_image` in parallel. Descriptive metadata and mean spectrum follow the first image. Pixel spectra, continuous TIC normalization and UMAP load on demand.
- In continuous mode, the spectrum marker and annotation highlight follow `selectedMzIndex` immediately. A successful read updates the index, axis m/z, applied half-window in Da and matrix together in `loadedIonImage`. A failed read leaves the previous image visible. ROI and current-ion assistant statistics use the same display matrix. TIC normalization takes effect once its factors are available.
- Main data and UMAP share a `ZarrReader` per root URL within the open workbench. Zarrita parses Zarr v3. Missing sparse data chunks use `fill_value`. Missing offsets, coordinates, shared axes, statistics or UMAP chunks raise errors. Retrying reuses completed chunks still in memory. The last subscriber to cancel aborts the shared request. Leaving the workbench terminates workers, cancels tasks and releases data without persisting the run.
- The `zarr` section of `public/config.json` defaults to 64 concurrent requests, including at most 32 background requests. Timeouts are in milliseconds with a minimum of 20 seconds. The first image has a 120 s deadline (`initialLoadTimeoutMs`) covering URL lookup, reads and retries. The mean spectrum loads independently once the image is ready.
- All `zarr.json` files, including mean spectrum and UMAP metadata, use `metadataTimeoutMs`. The idle timeout defaults to 35 s for metadata, interactive chunks (`interactiveTimeoutMs`), mean spectrum chunks (`meanSpectrumTimeoutMs`) and UMAP chunks (`umapTimeoutMs`). Other background chunks (`backgroundTimeoutMs`) default to 45 s. The timer starts when a request begins and resets on headers and each incoming data block. Each attempt lasts at most four times its idle timeout. Transient failures trigger up to two retries, or one for UMAP. Assistant tools that fetch ion images have a 120 s overall deadline.
- Each reader allocates its decoded chunk LRU on demand with a default and maximum of 512 MiB. Whole arrays, indices, images and worker scratch space use additional memory. Up to two workers handle decompression, spatial mapping, ion sums and regional statistics. Ion sums use batches of up to eight slices. Region scans read 16 chunk positions at a time by default, use selected pixel offsets and ask for confirmation when the estimated download exceeds 2 GiB.
- RAW downloads go through `downloadHelper`: `GET /files/{public_id}/download_raw` (login required, `auth_api` only) returns signed CDN links for the imzML + ibd pair, and each link opens in its own hidden iframe so one download cannot cancel the other. The CDN's `Content-Disposition: attachment` header starts the download; a CDN error page fails silently inside the iframe and the page cannot detect it.
- UMAP is generated by the backend. KMeans is a local calculation over the UMAP embedding. Do not describe them as one backend job.

<ArchDiagram name="upload-architecture" title="Upload and resume" />

<ArchDiagram name="workspace.architecture" title="Analysis tasks and workspace" />

<ArchDiagram name="vizworkbench.architecture" title="Visualization workbench" />

<ArchDiagram name="zarr-service.architecture" title="Zarr reader service" />

## Text Size and Language

Text size starts from the `--kawaru-fs` base and splits into numeric `kawaru-text-*` steps and named curves; the interface language affects Chinese font synthesis through `html lang`.

<ArchDiagram name="text-size-architecture" title="Text size and language" />

## Narrow Layouts

When content does not fit, change the arrangement instead of shrinking the picture: name, picture, text, and actions, from top to bottom.

- Cards switch by their own width, using `@container` and container variants such as `@lg:`; see `DatasetCard`. The tablet list has two columns, so each card is as narrow as on a phone and viewport breakpoints would pick the wrong arrangement.
- Lists that span the full page width switch at viewport breakpoints; see `stack` on `DatasetRow`.
- Limit the lines of a name with `line-clamp-*`, not `truncate`: the `<wbr>` in `FileName` still wraps under `truncate`.

## SXO-Harness Plugin Structure

`src/features/agent` is a browser-side plugin application assembled by `@deepseek-ai/cordis`. See [Agent Architecture](./agent-architecture) for execution flow, event contracts, and recovery semantics.

- `bundles/base.ts` is the production composition; plugins declare service dependencies through `inject`. `bootstrap.ts` exposes `whenAgentReady()` to await every plugin.
- `bridge/` is the lightweight static page boundary for dataset identity, loading generation, and analysis selection. It must not import Cordis or plugins.
- `plugins/agent` provides the UI-facing `ctx.agent` facade for admission, session transitions, and snapshots. `plugins/agent-loop` registers the driver for turns, steps, attempts, and tool dispatch. Compaction, retries, binding, and result archives attach through events.
- `plugins/session` persists event batches before publishing facts. `session-projection` manages consistent read models; `session-transcript`, `token-meter`, and `agent-instructions` own transcript, statistics, and instruction projections. Streaming is an overlay; failed attempt output never enters model message history.
- `session-persistence` is the contract, and OPFS is its production implementation. Dataset-scoped conversations support recovery, cross-tab read-only access, temporary fallback, and ZIP migration with images. The log, model-visible surface, and UI message array represent different views.
- `connection` resolves address/key pairs, `llm` defines protocol-independent contracts, `llm-anthropic` isolates SDK dependencies, and `model-catalog` probes actual vision support. Registries supply domain tools and bundled skills.
- `FloatingAgent.vue` loads the workspace asynchronously the first time the panel opens. Closing the panel retains the module-level runtime; stopping a turn requires an explicit action.

ESLint restricts inter-plugin imports to `index.ts`, prohibits plugin-to-UI imports, isolates Anthropic SDK use to `llm-anthropic`, and keeps the bridge runtime-free. Assign new capabilities to the facade, driver, policy, or read-model boundary before implementation.

## Automated Checks

- `npm run type-check`: Vue/TypeScript type checking.
- `npm run lint:check`: ESLint, the deprecated-root-alias restriction above, and the SXO-Harness plugin boundaries.
- `npm run test:unit:run`: one-shot unit test run.
- `npm run check`: runs those three commands in parallel.
- `npm run format:check`: checks Prettier for `src/` only and is not part of `check`.
- `npm run test:e2e:offline`: fixed-response regression in Chromium and Firefox without an account; see [Testing and E2E](./testing) for live integration boundaries.
- `npm run docs:type-check` / `npm run docs:build`: separately validate documentation types, production output, and most internal links.

When adding code, follow the responsibilities of the current neighboring implementation. If documentation and code disagree, confirm runtime behavior and update both.
