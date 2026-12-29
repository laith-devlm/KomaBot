# Phase 06 final qualification

**Disposition: NOT full local PASS / NOT a released or independently reviewed build.** All automated content, export, search (`143/143`), cross-engine browser (`238/238`), axe (`306` states, `0` violations), bootstrap, and duplicate-download gates passed on the clean offline Node `26.15.1` rebuild **`helium-final-v2`**. Two environment-bound Windows DirectWrite cold-TTC LCP outliers remain open against the unchanged `2.50 s` budget: `/ja/docs/getting-started/installation` (`1/5` over `2.50 s` after switching to `Yu Gothic`, down from `4/5` baseline) and Hindi (`/hi/docs` `1/5`, `/hi/docs/getting-started/installation` `1/5`, where `Nirmala.ttc` is the only installed Devanagari font). Do not deploy, index, change external website links, or start Phase 07 from this report.

## Subphase results

| Subphase | Result | Summary |
| --- | --- | --- |
| **06.2 Foundation** | **PASS (local)** | Verified unified 17-locale registry (`lib/locales.mjs`), publication rules (`lib/publication.mjs`), unprefixed `/docs`, `/` + both legacy BYO VPS redirects (`vercel.json`), reciprocal `hreflang` with English `x-default`, lazy per-locale Orama indexes, per-page Markdown exports, no-JS 404, `noindex, nofollow`, and intact Phase 05 / pilot-freeze / pre-edit checkpoints. |
| **06.3 Source readiness & content gaps** | **PASS (local)** | Verified `#change-app-language` and `#connect-approved-server` already present; added 5 verified source-backed sections inside the existing 49-page corpus (`#keyboard-shortcuts`, `#voice-and-dictation`, `#tool-selection`, `#custom-domain`, `#linux-local-control`) and propagated translations across all 16 non-English locales (`87` `content/docs/*` files changed), keeping exact `src/locales/*.json` labels and explicit English fallback disclosures. Updated `translation-glossary.md` and `content/translation-revisions.json`. |
| **06.4 Pilot requalification & bootstrap** | **PASS (bootstrap, dedupe, EN/AR/DE/PT-BR, `/ja/docs`) / OPEN (`/ja/docs/getting-started/installation` `1/5`)** | Source-driven `scripts/delay-scripts.mjs` inserts delayed async `/_next/static/` scripts into `document.head` with `querySelector` dedupe, adds capture-phase `pointerdown`/`keydown`/`focusin` triggers, and retains `rAF`×2 / hidden `1000 ms` / stalled `8000 ms` / missing-`rAF` `0 ms` fallbacks (`0` dup JS across all runs). Switching JA to `'Yu Gothic'` cut `/ja/docs` from `4/5` (`2720 ms`) to **`0/5` (`1860 ms` median, `2136 ms` worst on `v2`)** and `/ja/docs/getting-started/installation` from `4/5` (`2740 ms`) to **`1/5` (`2344 ms` median, `3188 ms` worst on `v2`)**. |
| **06.5 17-locale corpus & search audit** | **PASS (automated gates; not independent human review)** | `833` HTML / `833` `.md`, `15` `lib/copy/*.json` dicts (`34/34` keys, `0` issues), `221` `meta*.json`, script purity fixes (`5` Simplified `检` → `檢` across `3` `zh-tw` files; `0` Russian-only Cyrillic in `uk`; `49/49` target script presence), `120` verified screenshots + explicit fallbacks. Fixed `lib/search-index.ts` phrase ranking so **`143/143`** built-index probes pass, including Vietnamese accented, NFD, and unaccented `đọc chính tả` at **rank #1** (and live browser search UI verified). |
| **06.6 Clean rebuild & qualification** | **PASS (automated gates on `helium-final-v2`; JA inst & HI cold-TTC open)** | Clean offline Node `26.15.1` build **`helium-final-v2`** (`742.98 s`, peak tree RSS `3,106,476,032 B`, `5,845` files / `190,440,093 B`), `validate:content`/`validate:export` (`833` routes, `120` screenshots), `types:check`, `lint` (`0` warnings/errors), `test` (`11/11`), `238/238` cross-engine matrix (`browser-chromium.json` `102/102`, `browser-firefox.json` `68/68`, `browser-webkit.json` `68/68`), `306` axe states (`0` violations), no-JS 404 in all 3 engines. |

## Build identities

| Build | Purpose / Difference | Node | Wall time | Peak tree RSS | Export files / bytes |
| --- | --- | --- | ---: | ---: | --- |
| `helium-final` (preserved) | First clean Helium build (06.3 + `delay-scripts.mjs` early-intent boot; `Yu Gothic UI`; prior `search-index.ts`). Evidence kept at `logs/helium-final-build.*`, `helium-export-audit.json`, `helium-paired-pilot.json`, `helium-settled-17.json`, `helium-bootstrap-checks.json`, `helium-matrix/`. | `v26.15.1` | `705.23 s` | `3,333,533,696 B` | `5,845` / `190,436,645 B` |
| **`helium-final-v2` (current final export)** | Adds principled phrase-ranking fix in `lib/search-index.ts` + VI regressions in `scripts/search-cases.mjs` & `scripts/docs.test.mjs`, JA `'Yu Gothic'` font stack in `app/global.css`, and matching JA assertion in `scripts/qualify-locales.mjs`. Evidence kept at `logs/helium-final-v2-build.*`, `helium-v2-export-audit.json`, `helium-v2-paired-pilot.json`, `helium-v2-ui-smoke.json`, `helium-v2-matrix/`, `helium-v2-source-diff.json`. | `v26.15.1` | `742.98 s` | `3,106,476,032 B` | `5,845` / `190,440,093 B` |

Both builds ran with `out/` deleted first, `DOCS_RELEASES_OFFLINE=1`, `NEXT_TELEMETRY_DISABLED=1`, Next `16.5.3` Turbopack (`helium-final-v2`: compile `54 s`, TS `9.8 s`, SSG `1690` pages `42 s`, `delayed framework scripts in 836 html files`). Peak RSS is the sum of `memory_info().rss` across the process tree sampled every `0.25 s` (may double-count shared pages).

## Publication contract & review provenance

- **17 complete locales:** `en`, `ar`, `de`, `es`, `fr`, `hi`, `ja`, `pt-br`, `zh`, `zh-tw`, `uk`, `vi`, `tr`, `pl`, `ru`, `it`, `ko`.
- **Parity on `helium-final-v2` (`helium-v2-export-audit.json`):** `833` HTML docs routes, `833` `/llms.mdx/**/*.md` exports, `17` `/api/search/*.json` indexes, `833` sitemap `<loc>` entries, `833` `llms.txt` links, `833` `llms-full.txt` headers, `badBootstrap: 0`, `missingRobotsNoindex: 0`, `anchorFailed: []`.
- **Redirects & no-JS 404:** `/` → `/docs` (307), `/docs/byo-vps` → `/docs/computers/byo-vps` (308), `/ar/docs/byo-vps` → `/ar/docs/computers/byo-vps` (308); no-JS 404 passed in Chromium, Firefox, and WebKit.
- **`lib/copy/*.json` & `meta.*.json`:** `34/34` keys across `15` copy dicts (`0` issues); `221` `meta*.json` files (`self-hosting/meta.it.json` and `self-hosting/index.it.mdx` retain loanword `Self-hosting`).
- **Script purity:** `5` Simplified `检` → `檢` fixed in `cli-and-api/index.zh-tw.mdx` (1), `cli-and-api/mcp-server.zh-tw.mdx` (2), `self-hosting/deploy-vps.zh-tw.mdx` (2). `0` Traditional-only hits in `zh`; `0` Russian-only Cyrillic (`ы`, `э`, `ё`, `ъ`) in `uk`; `49/49` target script presence for `hi`, `vi`, `tr`, `pl`, `uk`, `ru`, `ko`, `ja`, `ar`.

### Review provenance (`content/translation-revisions.json`, `784` translated pages)

| Provenance | Reviewer | Pages | Meaning |
| --- | --- | ---: | --- |
| `independent` | `Gemini 4 Neon High` | 4 | Unchanged pilot digests: `de` and `pt-br` `providers/index` & `providers/engine-setup`. |
| `independent` | `Grok 4.7 High` | 2 | Unchanged pilot digests: `ja` `providers/index` & `providers/engine-setup`. |
| `legacy` | `Phase 04 published Arabic corpus` | 44 | Untouched Phase 04 Arabic pages (no per-page historical digest existed). |
| `self-review` | `xAI Grok 4.7` | 652 | Prior Phase 06 full-corpus expansion pages not modified here. |
| `self-review` | `Gemini Helium (High)` | 82 | 80 pages updated for 06.3 (`16 × 5`) + 2 additional `zh-tw` pages fixed for `检` → `檢`. |

No page is certified as native-human reviewed. `scripts/validate-content.mjs` accepts `xAI Grok 4.7` and `Gemini Helium (High)` for `self-review` while keeping `independent` strictly bound to immutable digests in `content/translation-review-history.json` and `legacy` restricted to `ar`.

## 06.3 source readiness references & limitations

All source-backed wording remains unchanged and accurate against read-only product source:
- **Interface language (`getting-started/configuration#change-app-language`):** client-side picker (`src/components/AppSettingsRows.tsx`, `src/components/settings/pages/AppPages.tsx`), distinct from docs switcher and bot reply language.
- **Approved remote workspace (`troubleshooting/startup-and-ports#connect-approved-server`):** admin-approved address / single-use pairing (`electron/menu.mjs`, `electron/environments.cjs`, `src/components/RemoteComputerSection.tsx`); does not move conversations or grant remote desktop.
- **Keyboard shortcuts & send key (`getting-started/quick-tour#keyboard-shortcuts`):** `src/lib/keyboard-shortcuts.ts`, `src/lib/send-key.ts` (`SendKeyRow`); device-local; Japanese app language defaults to `Ctrl+Enter`/`⌘+Enter`.
- **Voice and dictation (`features/conversations#voice-and-dictation`):** `electron/capabilities.cjs`, `src/lib/speech.ts`, `src/lib/use-composer-dictation.ts`, `src/components/VoiceSettings.tsx`, `src/components/TalkShortcutRow.tsx`. macOS dictation is on-device `apple-speech`; Windows/Linux desktop uses `fish-audio` (not on-device; requires Fish Audio or own ElevenLabs key — included plan voice does not cover listening); unavailable in browser tabs or remote-server views. Hold-to-talk shortcut and built-in system voices are macOS-only. (Read-only note: `src/locales/en.json` still retains older string `composer.dictation.macOnly`.)
- **Tool selection (`connected-apps/app-access#tool-selection`):** `src/components/bot-settings/ToolSelectionCard.tsx`, `shared/tool-scope-support.ts`. Engine-level `toolScope`, separate from connected-app grants; lists `native-and-mcp` vs `mcp`-only engines and `grokAgent` `1.0.41` requirement. (Read-only note: `ToolSelectionCard.tsx` links to absent `docs/tool-selection.md` on GitHub; `apps/docs` does not link to it.)
- **Custom domains (`self-hosting/deploy-vps#custom-domain`):** `server/caddy.ts`, `server/cli.ts`, `server/cli-usage.ts`. Linux/macOS `serve --domain` with pinned Caddy `2.11.4`, bare public hostname, ports `80`/`443`, `setcap` note; **not available on Windows yet** (use own HTTPS reverse proxy + `--public-url`).
- **Linux local control (`computers#linux-local-control`):** `electron/capabilities.cjs`, `electron/cua-linux.cjs`, `electron/cua-linux-runtime.cjs`, `electron/cua-hyprland.cjs`. Opt-in x64 beta (`cua-local-control.json` schema `2`, pinned `cua-driver` `0.41.3`, `--no-overlay --permission-mode standard`), separate from screen preview. Supported on X11/Xorg (`linux-x11-supervised`) and Omarchy/Hyprland with active `cua-hyprland-plugin` (`linux-wayland-hyprland-supervised`, `abi.match === true`, `protocol >= 3`). General Wayland (including GNOME) is blocked in `electron/capabilities.cjs` (`linux-wayland-seat-safety-blocked`) despite `gnome-mutter` references in `electron/cua-linux.cjs`.

No packaged installer, signing, SmartScreen/Gatekeeper, updater, or org-SSO claims are made.

## Search fix & Vietnamese disposition (`helium-final-v2`)

**Root cause:** In `lib/search-index.ts`, Orama returned at most `12` hits before re-sorting, only boosted `title` (not `headings`/`body`), and used a phrase folder that did not map Vietnamese `đ` → `d` (or `pl` `ł` / `de` `ß`). Under `threshold: 1`, common syllables in `đọc chính tả` crowded `/vi/docs/features/conversations` out of the top `12` despite its heading `Giọng nói và đọc chính tả`.

**Fix (shared across non-EN/AR locales; zero aliases, zero prose edits, zero threshold easing; EN/AR unchanged):**
- Added shared `normalizeExact` / `normalizeFolded` helpers reusing `foldSearch` (locale-aware lowercasing, NFC/NFD parity, `đ`→`d`, `ł`→`l`, `ß`→`ss`, `hi` ZWJ/ZWNJ stripping).
- Expanded internal Orama candidate `limit` from `12` to `64` (still returning `.slice(0, 12)`), then ranked by exact/folded phrase match in `title` (`6`/`5`), `headings` (`4`/`3`), and `body` (`2`/`1`), preserving Orama BM25 order as tie-breaker.

**Verification on `helium-final-v2`:**
- Unit regression in `scripts/docs.test.mjs` (`11/11` tests pass).
- Built-index validation (`helium-v2-export-audit.json` + `validate:export`): **`143/143` passed** (`0` failures, `0` foreign results) — includes all `115` prior core/no-result probes, `25` 06.3 topic probes, and the `3` new `vi` regressions in `scripts/search-cases.mjs`.
- Live Chromium search dialog UI (`helium-v2-ui-smoke.json`, UTF-8 `.mjs` input): `đọc chính tả`, decomposed NFD `đọc chính tả`, unaccented `doc chinh ta`, and `fish-audio` all returned **`Hội thoại và trò chuyện nhóm`** (`/vi/docs/features/conversations`) at **rank #1**; `zzxqvjkwnn` displayed **`Không có kết quả`**. (Note: `helium-v2-ui-smoke.json` recorded `pass: false` only because the smoke assertion checked the literal string `'Cuộc trò chuyện'` instead of the actual page title `'Hội thoại và trò chuyện nhóm'`.)

## JA & HI typography investigation & disposition

### Local Windows font inventory & trace

Installed fonts in `C:\Windows\Fonts` for JA/HI:
- **JA:** `YuGothR.ttc` (`13.84 MB`), `YuGothM.ttc` (`13.91 MB`), `YuGothL.ttc` (`13.97 MB`), `YuGothB.ttc` (`14.73 MB`), `msgothic.ttc` (`8.99 MB`). No `Meiryo`, `BIZ UDPGothic`, or `Noto Sans JP`.
- **HI:** `Nirmala.ttc` (`5.30 MB`) **only**. No `Mangal`, `Aparajita`, or `Noto Sans Devanagari`.
- **`apps/docs/public/fonts/`:** Only `Geist`, `Geist Mono`, `IBM Plex Sans Arabic`, and `Bricolage Grotesque`.

Direct Blink tracing (`0` Next.js JS, `0` webfonts, `0` flight scripts; 390×844 cold gzip, 4× CPU, 150 ms RTT, 1.6 Mbps) pinned the critical path to Windows DirectWrite/Skia cold `.ttc` loading and fallback lookup: `FontDataManager::onLegacyMakeTypeface` (`1140–1813 ms`), `InlineNode::ShapeTextIncludingFirstLine` (`1586 ms`), with mapped `.ttc` reads of `8.99–14.73 MB`.

### Controlled 5-run alternative comparison (`helium-font-alternatives/summary.json`)

Same design, content, first-paint geometry, 390×844 cold gzip, 4× CPU, 150 ms RTT, 1.6 Mbps down / 0.75 Mbps up, settled after `data-docs-framework="ready"` + `networkidle`, 5 runs after warm-up:

| Variant | Route | Med LCP | Worst LCP | >2.50 s | Max CLS | Platform fonts (`.docs-prose p`) | Disposition |
| --- | --- | ---: | ---: | ---: | ---: | --- | --- |
| `hi-baseline-index` | `/hi/docs` | 1564 ms | 2572 ms | **1/5** | 0 | `Nirmala UI (251)` | Replicated outlier (only installed Devanagari font). |
| `hi-baseline-inst` | `/hi/docs/getting-started/installation` | 2000 ms | 3084 ms | **1/5** | 0.0080 | `Nirmala UI (229)` | Retained; no faster installed Devanagari font exists. |
| `hi-nirmala-text` | `/hi/docs/getting-started/installation` | 2500 ms | 2996 ms | 2/5 | 0.0079 | `Nirmala Text (229)` | Rejected (worse). |
| `hi-no-synth` | `/hi/docs/getting-started/installation` | 2052 ms | 2676 ms | 1/5 | 0.0080 | `Nirmala UI (229)` | Rejected (no improvement). |
| `hi-regular-only` | `/hi/docs/getting-started/installation` | 2292 ms | 2820 ms | 1/5 | 0.0080 | `Nirmala UI (229)` | Rejected (worse + design change). |
| `ja-baseline-index` | `/ja/docs` | 2720 ms | 3104 ms | **4/5** | 0 | `Yu Gothic UI (156)` | Replaced. |
| `ja-baseline-inst` | `/ja/docs/getting-started/installation` | 2740 ms | 3084 ms | **4/5** | 0 | `Yu Gothic UI Semibold (17), Yu Gothic UI (158)` | Replaced. |
| **`ja-yu-gothic`** | **`/ja/docs` & installation** | **2036 / 2240 ms** | **2324 / 2540 ms** | **0/5 / 1/5** | **0** | **`Yu Gothic (159), Yu Gothic Medium (17)`** | **ADOPTED** (modern vector outlines; −500 to −684 ms median; `ja-desktop-yugothic-dark.png` verified crisp). |
| `ja-ms-pgothic` | `/ja/docs/getting-started/installation` | 1636 ms | 1812 ms | 0/5 | 0 | `MS PGothic (175)` | **REJECTED**: `1440×900` 1× DPR desktop screenshots (`ja-desktop-mspgothic-dark.png`, `light.png`) show jagged legacy embedded bitmap glyphs in sidebar, TOC, and body text — clear design regression. |
| `ja-yu-ui-only` | `/ja/docs/getting-started/installation` | 2660 ms | 3112 ms | 3/5 | 0 | `Yu Gothic UI Semibold (17), Yu Gothic UI (158)` | Rejected. |
| `ja-yu-ui-regular-only` | `/ja/docs/getting-started/installation` | 2476 ms | 3148 ms | 2/5 | 0 | `Yu Gothic UI Semibold (17), Yu Gothic UI (158)` | Rejected (still loads Semibold + design change). |

**Adopted change in `app/global.css`:** `html:lang(ja)` now uses `'Hiragino Sans', 'Hiragino Kaku Gothic ProN', 'Noto Sans CJK JP', 'Noto Sans JP', 'Yu Gothic', system-ui, sans-serif` (zero payload cost, modern vector glyphs on every OS; minor 1-character wrap on `セキュリティとプライバシー` and `ローカルワークスペースを開く` at 1440 px with zero overflow).

### Self-hosted Fontsource Noto WOFF2 bounded trial — REJECTED (`font-trial/results/summary.json`)

Downloaded strictly under ignored scratch (`apps/docs/.phase06-evidence/font-trial/`, zero `package.json`/lockfile edits, zero OS font redistribution, zero remote runtime URLs) and verified by npm SHA-512 integrity:

- `@fontsource/noto-sans-devanagari@6.0.0` (`OFL-1.1`, `LICENSE` retained): `https://registry.npmjs.org/@fontsource/noto-sans-devanagari/-/noto-sans-devanagari-6.0.0.tgz` (`sha512-gDOWkfmsrB/ohAcqm3tH8VHktFpp6mm/ykY3E563Qs4ytUBWx6kZHqZPlyUUo0PVzsQgjW8HOJOjyMxBF3o2Bg==`). Devanagari-only slices (`U+0900-097F` + Vedic/currency/ZWJ ranges, omitting `U+20`/`U+A0` so `Geist` owns Latin/space): `400` (`46,816 B`) + `600` (`50,364 B`) = `97,180 B`.
- `@fontsource/noto-sans-jp@6.0.0` (`OFL-1.1`, `LICENSE` retained): `https://registry.npmjs.org/@fontsource/noto-sans-jp/-/noto-sans-jp-6.0.0.tgz` (`sha512-lBzmqE1RtFobYYG/YBDA7EdVw77bY704uz20iy0jDpwG75/dllVHIyAcVgd/Tafgcvnz9nRlfAnhSj0AtQBnkA==`). All `120` `japanese` `unicode-range` slices for `400` (`2,675,852 B` total) and `600` (`2,712,340 B` total), omitting `latin`/`latin-ext`/`cyrillic`/`vietnamese`. The inline `@font-face` CSS alone measured `208,746 B` raw / **`62,059 B` gzipped**. (Whole 49-page JA corpus uses `41` slices per weight: `405,160 B` for `400` and `409,124 B` for `600`.)

Paired alternate-order benchmark against `helium-final-v2` (same 390×844 cold gzip, 4× CPU, 150 ms RTT, 1.6 Mbps down / 0.75 Mbps up, settled after `data-docs-framework="ready"` + `networkidle`, 5 recorded runs after discarded warm-up, zero concurrent CPU load):

| Route | Config | Med LCP | Worst LCP | >2.50 s | Max CLS | Total bytes | Trial fonts | Glyph mix (`.docs-prose p`) | `pRect` (px) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- | --- |
| `/hi/docs` | `v2` | **1812 ms** | **2008 ms** | **0/5** | **0** | 404,918 B | 0 (`0 B`) | `Nirmala UI (251,sys)` | `358×182` |
| `/hi/docs` | `noto` | 2152 ms | 2192 ms | 0/5 | **0.1339** | 595,058 B | 2 (`97,780 B`) | `Geist (72,custom), Noto Sans Devanagari (181,custom)` | `358×152` |
| `/hi/docs/getting-started/installation` | `v2` | **2188 ms** | **2360 ms** | **0/5** | **0.0080** | 433,361 B | 0 (`0 B`) | `Nirmala UI (229,sys)` | `358×152` |
| `/hi/docs/getting-started/installation` | `noto` | 2268 ms | 2560 ms | **2/5** | 0.0130 | 623,541 B | 2 (`97,780 B`) | `Geist (71,custom), Noto Sans Devanagari (166,custom)` | `358×152` |
| `/ja/docs` | `v2` | **2156 ms** | **2276 ms** | **0/5** | **0** | 404,729 B | 0 (`0 B`) | `Yu Gothic (156,sys)` | `358×196` |
| `/ja/docs` | `noto` | 2516 ms | 2560 ms | **3/5** | 0 | 836,587 B | 34 (`369,220 B`) | `Noto Sans JP Thin (156,custom)` | `358×196` |
| `/ja/docs/getting-started/installation` | `v2` | **2064 ms** | **2548 ms** | 2/5 | **0** | 433,508 B | 0 (`0 B`) | `Yu Gothic (159,sys), Yu Gothic Medium (17,sys)` | `358×224` |
| `/ja/docs/getting-started/installation` | `noto` | **3076 ms** | **3128 ms** | **4/5** | 0 | 896,501 B | 37 (`400,348 B`) | `Noto Sans JP Thin (176,custom)` | `358×224` |

- **Isolation:** `/docs` (`Geist (262,custom)`) and `/ar/docs` (`IBM Plex Sans Arabic (217,custom), Geist (50,custom)`) both fetched **`0` trial font requests (`0 B`)** with the trial CSS injected.
- **Visual inspection:** Both Noto renders (`hi-noto-390-dark.png`, `hi-noto-1440-light.png`, `ja-noto-390-dark.png`, `ja-noto-1440-light.png`) are clean and properly shaped (`Noto Sans JP Thin` is the internal family name reported by Fontsource 6.0.0's weight-400 slice, rendered visually at Regular weight).
- **Methodological note:** The combined trial stylesheet injected JP's `~62.1 kB` gzipped `@font-face` rules onto HI HTML too; even excluding that CSS overhead, HI `Noto Sans Devanagari` adds `97,780 B` WOFF2 + `~29,700 B` `Geist` (`~635 ms` raw wire time on 1.6 Mbps) **and** caused **`CLS = 0.1339`** (`> 0.10`) on `/hi/docs` from `182 → 152 px` paragraph reflow.
- **Verdict:** **Retain `helium-final-v2` unchanged.** Self-hosted `Noto Sans JP` (`+432–463 kB`, `+360–1,012 ms` slower, `3/5` and `4/5` > `2.50 s`) and `Noto Sans Devanagari` (`CLS 0.1339` on `/hi/docs`, `2/5` > `2.50 s` on installation, `+127 kB` fonts) are both strictly worse than `v2` on the `1.6 Mbps` mobile pipe.

**Exact decision required to close the remaining JA (`1/5`–`2/5` on installation) and earlier HI (`1/5`) Windows 4× CPU cold-TTC outliers:**
- Both local installed-font alternatives (`MS PGothic` failed 1× DPR visual quality; `Nirmala Text` was slower) **and** self-hosted licensed Fontsource WOFF2 (`Noto Sans JP` and `Noto Sans Devanagari` both regressed LCP/CLS/payload on `1.6 Mbps`) are now measured and exhausted inside approved limits.
- Remaining options require an owner/product decision outside local static-docs tuning: (a) qualify JA/HI cold LCP on representative non-Windows / mobile OS hardware (which do not pay Windows DirectWrite cold `.ttc` loading cost), (b) explicitly waive the Windows DirectWrite 4× CPU cold-TTC tail as a local harness artifact, or (c) approve a custom build-time font-subsetting pipeline (e.g. `fontTools`/`pyftsubset` + CDN/infrastructure evaluation) — noting that even a corpus-wide Japanese `400`+`600` subset is `~267–409 kB` per weight on `1.6 Mbps`, so static font delivery cannot beat `2.50 s` under this pipe without dropping glyph coverage.

## `helium-final-v2` paired EN/AR regression & pilot 5× cold mobile (`helium-v2-paired-pilot.json`)

Alternate order vs `pilot-freeze/export` for EN/AR, 5 samples after warm-up, 390×844 cold gzip, 4× CPU, 150 ms RTT, 1.6 Mbps down / 0.75 Mbps up, settled after `data-docs-framework="ready"` + `networkidle`, zero concurrent workloads:

| Route | Pilot med LCP | `v2` med LCP | `v2` worst LCP | >2.50 s | Pilot transfer | `v2` transfer | JS (`v2` / pilot) | Dup JS | Dialogs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `/docs` | 1720 ms | 1588 ms | 1896 ms | 0/5 | 430,094 B | 431,905 B | 342,564 / 342,441 B | 0 | 5/5 |
| `/docs/getting-started/installation` | 1940 ms | 1688 ms | 1988 ms | 0/5 | 458,343 B | 460,365 B | 342,564 / 342,441 B | 0 | 5/5 |
| `/ar/docs` | 2300 ms | 2064 ms | 2344 ms | 0/5 | 521,586 B | 523,734 B | 342,564 / 342,441 B | 0 | 5/5 |
| `/ar/docs/getting-started/installation` | 2280 ms | 2316 ms | 2408 ms | 0/5 | 550,109 B | 552,282 B | 342,564 / 342,441 B | 0 | 5/5 |
| `/de/docs` | — | 1672 ms | 1820 ms | 0/5 | — | 433,339 B | 342,564 B | 0 | 5/5 |
| `/de/docs/getting-started/installation` | — | 1728 ms | 1776 ms | 0/5 | — | 462,268 B | 342,564 B | 0 | 5/5 |
| `/ja/docs` | — | **1860 ms** | **2136 ms** | **0/5** | — | 404,729 B | 342,564 B | 0 | 5/5 |
| `/ja/docs/getting-started/installation` | — | **2344 ms** | **3188 ms** | **1/5** | — | 433,508 B | 342,564 B | 0 | 5/5 |
| `/pt-br/docs` | — | 1628 ms | 2000 ms | 0/5 | — | 433,093 B | 342,564 B | 0 | 5/5 |
| `/pt-br/docs/getting-started/installation` | — | 1292 ms | 1720 ms | 0/5 | — | 461,827 B | 342,564 B | 0 | 5/5 |

Note: `/ja/docs/getting-started/installation` recorded runs `[2144, 2344, 2184, 3188, 2432]`. Full 17-locale settled transfer/isolation (`settled-17`, `34/34` `dup=0`, `search=0`, `foreign=0`, `dialog=true`) was run on `helium-final` (`helium-settled-17.json`) and is retained accurately as `helium-final` evidence (not re-run on `v2`; `v2` only changed `lib/search-index.ts`, which is lazy-loaded and never requested on cold load, and the JA CSS font stack).

## `helium-final-v2` cross-engine matrix & verification gates

| Gate / Engine | Result | Evidence |
| --- | --- | --- |
| `types:check` | PASS | Pre-build run before `helium-final-v2` |
| `lint` (`oxlint .`) | PASS (`0` warnings, `0` errors; `55` files, `96` rules) | Pre-build run before `helium-final-v2` |
| `validate:content` | PASS (`833` routes, `120` screenshots) | Pre-build + `helium-final-v2` prebuild |
| `test` (`node --test scripts/*.test.mjs`) | PASS (`11/11`, `8145.95 ms`, includes VI phrase-ranking regression) | Pre-build run before `helium-final-v2` |
| `validate:export` | PASS (`833` routes, `120` screenshots) | `logs/helium-final-v2-build.log` |
| Bootstrap fallback & live anchors | PASS (`no-raf-fallback`, `stalled-raf-early-pointerdown` `752 ms`, `stalled-raf-bounded-timeout` `8340 ms`, `9/9` anchors) | `helium-bootstrap-checks.json` (`helium-final`; `delay-scripts.mjs` unchanged in `v2`) |
| Chromium (`320`, `390`, `1440` px, both themes, 17 locales) | **102/102 PASS** (`306` axe states, `0` violations; `34` PNGs; `ja`: `Yu Gothic \| Yu Gothic Medium`, `hi`: `Nirmala UI`, `vi`: `Segoe UI Semibold \| Geist \| Segoe UI`) | `helium-v2-matrix/browser-chromium.json` |
| Firefox (`390`, `1440` px, both themes, 17 locales) | **68/68 PASS** | `helium-v2-matrix/browser-firefox.json` |
| WebKit (`390`, `1440` px, both themes, 17 locales) | **68/68 PASS** | `helium-v2-matrix/browser-webkit.json` |
| No-JS 404 | PASS in all 3 engines | Inside each `qualify-locales.mjs` loop |

## Edits, recovery archives & hashes

Writes stayed strictly inside `apps/docs/`. No staging, commits, pushes, deploys, indexing changes, external edits, or Phase 07 work.

Diff vs `pre-helium-checkpoint` (excluding `out/`): **`98` changed files, `0` added, `0` removed** (full list in `qualification/helium-v2-source-diff.json`):
- `app/global.css` (`28dc57ee25b1`)
- `lib/search-index.ts` (`09451becac8b`)
- `scripts/delay-scripts.mjs` (`11ed57d019e6`)
- `scripts/docs.test.mjs` (`ade882e7a434`)
- `scripts/qualify-locales.mjs` (`520fd2ee0373`)
- `scripts/search-cases.mjs` (`5c6ab4dbe9fa`)
- `scripts/validate-content.mjs` (`d9881fc91ce3`)
- `content/translation-revisions.json` (`71a0a804975c`)
- `translation-glossary.md` (`456d5360ee5e`)
- `phase-06-final-qualification.md` (updated here)
- `tsconfig.tsbuildinfo` (`3335300a84a1`)
- `87` files under `content/docs/` (`5` English MDX, `80` propagated translated MDX, `2` additional `zh-tw` script-purity fixes)

### Preserved archives & SHA-256

| Path | Contents | SHA-256 |
| --- | --- | --- |
| `apps/docs/.phase06-evidence/phase05-recovery.zip` | Phase 05 recovery archive (`10,790,032 B`) | `58dd49f6ced5adc840f237b3e6dab7fd626ee71ff78dc5f442cf9b6eb00706bc` |
| `apps/docs/.phase06-evidence/pilot-freeze/sha256.json` | Frozen 12-page pilot source + export (`1,213` files, `30,703,861 B`) | `b8a1c8ca874ecb32f94e436b96772dafaa3193a5abbd6900d027f3c52dccffd6` |
| `apps/docs/.phase06-evidence/pre-helium-checkpoint/sha256.json` | Pre-Helium checkpoint (`7,137` files, `194,161,988 B`) | `03df1988006bbde781657c7db4f6002b1d302be0e7e4b777a6b42be1fbaf4175` |

## Release readiness (separated from local evidence)

This report does **not** authorize release, indexing, or external website changes:
- Resolve the owner decision on JA (`1/5` on installation) and HI (`1/5` on overview and installation) Windows cold-TTC LCP outliers above.
- Complete independent linguistic review of the `652` Grok self-reviewed, `82` Helium self-reviewed, and `44` legacy Arabic pages (and human review where required).
- Verify hosted TLS/CDN latency, real-user Core Web Vitals (RUM), and non-Windows OS font stacks / native OS IMEs.
- Keep packaged installer signing, SmartScreen/Gatekeeper, updater, and organization SSO separate from this docs qualification.
