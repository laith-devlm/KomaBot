# Phase 06 — Docs localization qualification

**06.2 foundation: PASS locally. 06.3 source readiness: PASS for the two approved changes. 06.4 bounded pilot: CONDITIONAL PASS locally.** Export, independent review disposition, search, browser, and screenshot gates passed within the scope below. Japanese installation exceeded the 2.50 s local LCP reference in 2 of 5 cold runs; keep that performance exception open. This is not release or indexing approval. Phase 06.5 remains an owner decision.

## Publication contract

| Edition | Route family | Docs | Markdown exports | Status |
| --- | --- | ---: | ---: | --- |
| English | `/docs` | 49 | 49 | Complete |
| Arabic | `/ar/docs` | 49 | 49 | Complete |
| German | `/de/docs` | 12 | 12 | Bounded preview candidate |
| Japanese | `/ja/docs` | 12 | 12 | Bounded preview candidate |
| Brazilian Portuguese | `/pt-br/docs` | 12 | 12 | Bounded preview candidate |
| Other website locales | Not emitted | 0 | 0 | Planned only |

The 12-page slice covers the overview; Getting Started, installation, first bot, quick tour and configuration; Providers and engine setup; Security and approvals; Troubleshooting and no reply. These locales were selected to test region tags, long labels, and CJK fonts and search, not by readership. Locale path keys and BCP 47 tags are independent (`pt-br` → `pt-BR`). `x-default` is English. Locale navigation opens the corresponding article when published; otherwise it visibly offers the locale’s overview. The pilot prose links to 14 distinct out-of-slice destinations, all on the canonical English routes with visible language labels. There are no English filler articles on translated routes. The 404 has recovery links without JavaScript. `/` and both legacy BYO VPS redirects remain intact. The export retains `noindex, nofollow`; there were no external changes.

An EN/AR-only checkpoint reproduced all 98 Phase 05 HTML route paths and Markdown exports; normalized search records, sitemap, `llms.txt`, `llms-full.txt`, and robots matched. The recorded checkpoint also passed the existing all-engine behavior suite. The final export adds only the intended four changes to EN/AR Markdown: the app-language instructions in configuration and the approved-server instructions in startup and ports, in both languages. The app language setting is distinct from the docs switcher and bot reply language. The server procedure requires an admin-approved address and disposable pairing credentials; it does not transfer conversations or grant a bot desktop access. Product source and isolated environment/native locale checks support the wording, not a packaged end-to-end pairing claim. Dedicated keyboard/send-key and provider/platform-specific voice guides remain deferred.

## Translation review and effort

| Locale | Draft author | Independent reviewer | Draft timing | Review findings (high / medium / low) |
| --- | --- | --- | --- | --- |
| German | xAI Grok 4.7 High via Pi | Gemini 4 Neon High via Antigravity | 4m 34s draft writes; excludes earlier reading | 1 / 5 / 11 |
| Japanese | Gemini 4 Neon High via Antigravity; parent added the app-language section | xAI Grok 4.7 High via Pi | 4m 49s logged draft run; excludes parent edits | 1 / 3 / 6 |
| Brazilian Portuguese | Parent coding agent (GPT-6.2 Sol) | Gemini 4 Neon High via Antigravity | 84s between the first and last MDX draft write timestamps; not total work | 3 / 5 / 6 |

German and Portuguese shared one recorded 361s review window; no per-locale split was recorded. Japanese review finished at `2026-12-27T08:45:03Z`; no start clock was recorded. Review covered 36 MDX pages, 15 navigation files, and three shell dictionaries. Times exclude uninstrumented source research, integration, corrections and qualification. Codex (`gpt-6.3-astra`) hit its usage limit; the parent took over search, source readiness, and PT-BR drafting. Do not extrapolate the draft-write windows into all-in costs or native-level quality scores.

- **German:** Replaced the literal shell placeholder; distinguished **Computer** from **Bildschirm**, documented the English provider refresh control where it actually falls back, and clarified device/workspace scope, outbound approvals, and request terminology. The shorter installation headings and wrapping preserve names and commands.
- **Japanese:** Removed the literal shell placeholder and unused keys; matched the desktop labels **最初の役割**, **代理での送信**, and **既定**; retained **連携とプロバイダ** and **再チェック** where the product uses them. Clarified picture alt/caption, analytics, and first-reply prose. The approved screenshot annotation identifies its English help paragraph.
- **Brazilian Portuguese:** Corrected the view-vs-control capability distinction, used the exact refresh, permissions and usage-statistics labels, aligned conversation terminology and provider host scope, and restored desktop beta and fixture qualifiers.

The substantive review findings were addressed; some optional wording remained. For example, German shell ellipsis spacing follows the product pack, Portuguese keeps `Claro`/`Escuro` in the docs shell and `conversa em grupo` in running prose, and Japanese keeps the distinct product-provider spellings and generic prose `デフォルトで`. These are independent first-pass AI linguistic and technical reviews, followed by parent integration and export/interaction checks, not a second independent sign-off on every post-review edit. `content/translation-revisions.json` binds all 36 pages to reviewed English and integrated target text with LF-normalized SHA-256 and reviewer identity. [Translation glossary](translation-glossary.md) explains how to update it without silently accepting source drift. Source technical tokens, external URLs, code, image IDs, and navigation shape remain enforced by validation and tested fixtures.

## Screenshot qualification

120 assets validated; all 104 pre-existing EN/AR files and manifest records match the Phase 05 snapshot. The pilot retains 16 lossless WebPs across 8 of 9 P0 locale/scenario pairs. First bot and Windows desktop are present in all three locales in both themes; approvals is localized only for Japanese and Brazilian Portuguese. German lacked all 12 primary approval-task strings in the desktop pack and uses the reviewed English pair with a visible disclosure. The German first-bot/Windows sidebar has a non-task English label; the Japanese approval help paragraph is English; Portuguese’s 320px product approval control truncates text even though the selected chip remains fully visible. Reviewed P1 exceptions are in `content/screenshot-fallbacks.json`; they are not silent locale fallbacks.

The renderer captures are disposable loopback fake-engine fixtures. The Windows views use the real unpackaged Electron 43.7.9 app and isolated profile/fixture at product revision `79a87a047e58de7304e3ee8eb285608d480f308e`. They do not qualify installer signing, SmartScreen, packaged bundling, or the updater. Desktop dictionary coverage is not proof of a task screen: German 4,043, Japanese 8,138, and PT-BR 10,785 entries versus English’s 10,785.

## Export and search

Fumadocs 16.14.5, Next 16.5.3 static export, Orama 3.1.18. Content/export validation checks the exact 134 routes, 134 Markdown files, reciprocal alternates/canonical/sitemap, aggregate inventories, language attributes, rendered internal links and fragments, exact locale search membership, and screenshots. Drafts, gated pages, and planned locales are not published. Eight unit tests, lint, and the explicit type check passed.

Five separately loaded indexes are never requested on the cold page. EN/AR analyzer behavior is preserved; pilots use accent/ß folding, exact technical tokens, and Japanese `Intl.Segmenter` boundaries. All 26 representative searches returned the expected article in the top two; all five nonsense probes returned no hits. Japanese’s six probes were rank 1; German compound `Bot-Freigaben` and pilot `--data-dir` probes were rank 1. English `--data-dir` and Arabic `الموافقات` were rank 2. The gate accepts top three, not every conceivable inflection or synonym.

| Index | Phase 05 gzip bytes | Pilot gzip bytes | Pilot raw bytes |
| --- | ---: | ---: | ---: |
| EN | 126,307 | 127,944 | 636,644 |
| AR | 166,616 | 168,787 | 901,186 |
| DE | — | 47,260 | 268,067 |
| JA | — | 48,798 | 253,596 |
| PT-BR | — | 41,758 | 242,722 |

## Browser and accessibility

70 production-export cases passed: Chromium at 320/390/1440px, Firefox and WebKit at 390/1440px, across all five locales and both themes. The matrix exercises keyboard and focus return, locale switcher and labeled overview fallback, drawer and outline links, theme, search and clear/no-results, paste-safe code copy, fit/actual-size zoom, 404, and page/installation-table overflow. JavaScript-disabled recovery links passed in all three engines. Zero violations were reported across 90 sampled Chromium axe states; this is not a full manual accessibility audit. English and Arabic long code blocks copied intact at 320px. The first DE table check overflowed; the narrower headings and mobile wrapping passed the rerun. WebKit initially exposed a race in the English 404 assertion; the test now waits for both hydrated language and direction, and the complete 20-case WebKit rerun passed without changing the site code for that race.

Japanese composition Enter did not accept a search result in the synthetic `isComposing` keyboard test. That does not qualify an OS IME or all keyboards. On Windows Chromium at 390px, actual glyph inspection reported Yu Gothic UI for Japanese title/headings/body and Geist for Latin text; the screenshot showed no missing characters in the sampled overview. No extra Japanese web font is shipped. Other OS font availability and native IMEs remain to be checked before release.

## Build and payload

The final Node 26.15.1 production-format offline-release build took **59.87s**, including prebuild/postbuild validators, with a **2,727,583,744-byte** peak aggregate process-tree working set sampled at 250 ms. This is not isolated process RSS and may double-count shared pages. Next reported 7.4s compilation, 4.1s type checking, and 5.6s static generation for 280 entries. The Node 24.22.3 build before the final link-prefetch fix took 60.88s and measured 2,830,106,624 bytes; the initial pilot build before reviews and screenshots took 87.87s and measured 2,823,786,496 bytes. These are build snapshots across different revisions and runtimes, not a speed trend. The Phase 05 archive contains 751 files (23,039,403 bytes); the final candidate contains 1,034 files (30,398,795 bytes), an increase of 7,359,392 bytes. There is no same-protocol Phase 05 build-wall or memory measurement to subtract. Archive size and cold-route transfer are different metrics.

The first mobile trace caught Next prefetching the English `/docs/features` fallback from the Japanese overview. Cross-locale MDX destinations now use ordinary anchors with `hreflang` and load only when followed. The visible labels and canonical targets are unchanged. The final browser rerun verifies the labeled fallback still opens the English page.

### Paired cold mobile measurements

Windows Chrome, loopback gzip, cold contexts at 390×844, 4× CPU throttling, 150 ms latency, 1.6 Mbps down / 0.75 Mbps up. Five recorded samples per route and version after a discarded warm-up; alternate baseline/candidate order for EN and AR. The three pilot locales have no Phase 05 counterpart. Transfer is the median sum of navigation and resource `transferSize`, including observed prefetch, in decimal kB. This is a controlled local comparison, not a hosted or RUM result.

| Locale · route | Phase 05 median LCP | Phase 06 median LCP | Phase 06 worst LCP | Phase 05 transfer | Phase 06 transfer |
| --- | ---: | ---: | ---: | ---: | ---: |
| EN · overview | 1.73 s | 1.68 s | 1.75 s | 430.3 kB | 430.1 kB |
| EN · installation | 1.60 s | 1.50 s | 1.60 s | 458.6 kB | 458.3 kB |
| AR · overview | 1.93 s | 1.86 s | 2.19 s | 521.1 kB | 521.6 kB |
| AR · installation | 1.91 s | 1.71 s | 2.17 s | 549.6 kB | 550.1 kB |
| DE · overview | — | 1.51 s | 2.00 s | — | 426.3 kB |
| DE · installation | — | 1.56 s | 1.91 s | — | 455.3 kB |
| JA · overview | — | 2.00 s | 2.12 s | — | 426.8 kB |
| JA · installation | — | 2.12 s | **2.64 s** | — | 456.2 kB |
| PT-BR · overview | — | 1.48 s | 1.54 s | — | 450.0 kB |
| PT-BR · installation | — | 1.57 s | 1.70 s | — | 455.0 kB |

Across 70 runs (20 Phase 05, 50 Phase 06), no HTTP/page errors and no unexpected cross-locale route requests, search indexes, or localized asset fetches were found. Candidate JavaScript transfer was 342.4 kB median on all ten routes, versus 344.0 kB for the four baseline routes; peak candidate CLS was below 0.10. EN/AR median LCP was lower on these runs and median route transfer stayed within 0.5 kB of baseline. Small differences are not evidence of a durable speed gain. One Phase 05 AR overview replay crossed 2.50 s; all 20 final EN/AR samples stayed below it. The two JA installation runs measured 2.548 s and 2.644 s; in both the first prose paragraph was both FCP and LCP, with no product image requested. This does not establish a root cause. Before expanding, run a separate Japanese text-render trace on a representative lower-end device and verify tail latency again; do not relax the budget or infer that more font/script assets will be free.

## Expansion proposal — not started

1. **Next bounded wave:** propose `es`, `fr`, `it` first to exercise repeatability with existing Latin typography and separate linguistic reviewers. Repeat the 12-page slice; make no changes to website inbound links. If task label coverage is partial, apply the same explicit English rule rather than translating labels the product does not render.
2. **Extended Latin and Cyrillic:** `vi`, `tr`, `pl`, `uk`, `ru`. Prove real glyph coverage, composed/decomposed accents and diacritics, Turkish dotted/dotless I, punctuation, morphology, code queries and accessibility. Add new script fonts only if necessary, locally scoped and measured; do not advertise registry analyzer names as qualified implementations.
3. **Script-specific wave:** `hi`, `zh`, `zh-tw`, `ko`. Qualify Devanagari shaping and combining marks, distinct Simplified/Traditional review and tags, word segmentation and IME workflows, Korean line-breaking, and low-coverage font stacks. Do not merge Chinese variants or assume the Japanese segmentation policy works for them. Test actual fonts and keyboards on representative OSes, including a device without the preferred fonts.
4. **Gate each wave and any depth expansion separately.** Check source revisions, independent language review plus render-site labels, link/export integrity, per-locale search and no-result cases, two-theme P0 and controlled fallbacks, browser/axe, 404/navigation, and cold payload budgets. Record effort from source review through fixes, not only file writes. Full parity would be 833 docs and 833 Markdown files; 699 additional translated pages remain beyond the pilot, including 111 deeper pages in the three pilot locales. Extending only the 12-page slice to the remaining 12 locales adds 144 pages (roughly 33,144 English source-word equivalents); this is a scope estimate, not a time commitment. Reprioritize with owner input before translating the rest.

No release, indexing, or external link changes are authorized by this report. Hosted TLS/latency/RUM and launch gates from Phase 04 remain separate; loopback evidence cannot clear the hosted LCP outliers. Organization sign-in, signed installation and updater behavior, and voice are outside this qualification.

## Evidence and recovery

Local artifacts live in `apps/docs/.phase06-evidence/`: `foundation/`, independent `reviews/`, `captures/`, and `qualification/`. In `qualification/`, `final/` holds the final build, gates, and per-browser reruns; `mobile.jsonl`, `mobile-summary.json`, and `mobile-lcp.html` hold the final transfer data, per-route statistics, and chart. `pre-fallback-fix/` is diagnostic evidence only. `search.json`, `export-size.json`, `parity.json`, and `ja-fonts.json` hold the final inventories and glyph sample. `phase05-recovery.zip` contains 1,046 entries and their checksums (`58dd49f6ced5adc840f237b3e6dab7fd626ee71ff78dc5f442cf9b6eb00706bc`, 10,790,032 bytes). Test the archive and extract it to a new scratch folder. Its `source/` and `export/` preserve the approved docs and testable static tree; verify against `sha256.json`, inspect the source diff, and copy only intended paths after owner approval. Do not extract over working files or use a Git reset; unrelated changes must remain intact. Keep the evidence separately if cleaning local ignored folders.
