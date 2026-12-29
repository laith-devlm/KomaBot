# Phase 05 — Documentation design qualification

**PASS for the local candidate.** All three rounds passed the blind visual and functional gates, using 16 of 16 approved judge calls. The local export meets the mobile lab targets. This is not a deployment or a production performance result: the hosted docs still serve the earlier deployed baseline.

## What was kept

| Round | Changes that passed |
|---|---|
| 1 — Navigation | The current chapter stays open; other chapters start collapsed. Separate keyboard-operable disclosure buttons preserve the chapter links. The mobile drawer makes the active page and chapter hierarchy clearer, and the sticky outline is explicitly labeled in both languages. |
| 2 — Reading | The installation table brings all three columns into view on mobile. Command copy buttons sit outside the horizontally scrollable code. The screenshot action no longer covers the image; the dialog opens fitted and offers actual-size inspection. |
| 3 — Search and narrow layout | Arabic pages preserve `Ctrl K` order. Search adds a localized clear action, a visible focus frame, and result descriptions without changing the ranking algorithm. The 320px outline has more room for its current heading. The mobile drawer dismisses on link activation, and the sidebar no longer automatically prefetches every visible destination. In-article links and on-demand navigation are unchanged. |

Before scoring, the lazy screenshot frame was fixed separately: at 390px it previously grew from 2px to 263px on decode; it now reserves its space. All 22 fully loaded views were pixel-identical before and after that fix. With the later screenshot action included, the final frame stayed at **307px** at 390px and **548px** at 1170px, before and after decode in both languages and themes.

No scored round was reverted. A body-font preload trial was discarded because it did not consistently improve LCP. Unscored drafts that broke a table heading mid-word or clipped the last visible Arabic search result were revised before submission.

## Independent evaluation

Fresh screenshot-only sessions used Grok 4.7 High via Pi and Gemini Neon High via Antigravity. Each received screened PNGs, the same rubric, and a manifest; comparison labels were randomized independently and neither judge received the other's ballot. The 22 matched views covered the overview at 1440×900, a screenshot-bearing article at 834×1194, and installation at 390×844 in both locales and themes, plus paired drawer, results, no-results, zoom, and 320px long-command views.

The largest baseline repeat movement was **one point**. A round required both judges to prefer it overall, no individual score drop larger than that threshold, and functional qualification. Both judges preferred every round, and no score dropped in any round against the last kept version. Scores are out of 10.

| Panel | Judge | Alignment | Wayfinding | Readability | Search | Reflow / bidi | Overall |
|---|---|---:|---:|---:|---:|---:|---:|
| Baseline | Grok | 9 | 9 | 6 | 9 | 5 | 7 |
| Baseline | Neon | 7 | 8 | 5 | 7 | 6 | 6 |
| Repeat baseline | Grok | 9 | 8 | 6 | 10 | 5 | 7 |
| Repeat baseline | Neon | 7 | 8 | 5 | 6 | 6 | 6 |
| R1 | Grok | 9 | 9 | 6 | 9 | 6 | 7 |
| R1 | Neon | 7 | 8 | 5 | 7 | 6 | 6 |
| R2 | Grok | 9 | 9 | 7 | 10 | 7 | 7 |
| R2 | Neon | 8 | 8 | 7 | 7 | 7 | 7 |
| R3 | Grok | 10 | 9 | 7 | 10 | 8 | 8 |
| R3 | Neon | 9 | 9 | 7 | 8 | 7 | 8 |

## Regression results

- Node.js **26.15.1** production export and build-time type check passed. All **98** published routes and **104** screenshot checksums validated. The 98 per-page Markdown exports are unchanged; the search-index records, sitemap entries, and aggregate Markdown content match after accounting for build ordering. `noindex, nofollow` remains in effect.
- **24/24** browser, language, theme, and width combinations passed across Chromium, Firefox, and WebKit. Checks exercised keyboard and touch navigation, drawer dismissal after a route change, focus return, outline jumps, theme and locale switching, search shortcut and result selection, mixed-direction queries, LTR code scrolling and full clipboard text in Chromium after normalizing Windows line endings, fit and actual-size zoom, and localized 404s with and without JavaScript.
- **Zero violations in 36 sampled axe states** on the final export. Prequalification caught accessible names that omitted visible outline or result text. Both were corrected and retested. The final search correction left 21 of 22 judged views pixel-identical; the other differed only in 116 desktop TOC progress-indicator pixels, outside the search UI.
- Five docs tests passed, and docs lint and whitespace checks passed.

## Mobile performance

Five cold-cache runs per version per route, interleaved on the same gzip loopback setup: 390×844 touch viewport, 4× CPU slowdown, 150ms latency, 1.6 Mbps down, 0.75 Mbps up. LCP is in seconds; transfer is decimal kB through network-idle. CLS is the highest observed across each set of five runs.

| Route | Phase 04 LCP median (range) | Phase 05 LCP median (range) | Runs >2.50s, before → after | Peak CLS, before → after | Median transfer, before → after |
|---|---:|---:|---:|---:|---:|
| `/docs` | 1.41 (1.36–1.80) | 1.51 (1.26–1.65) | 0 → 0 | 0.079 → 0.085 | 431.9 → 430.3 |
| `/ar/docs` | 1.88 (1.63–2.03) | 2.04 (1.84–2.26) | 0 → 0 | 0.006 → 0.006 | 523.2 → 521.1 |
| `/docs/getting-started/installation` | 1.49 (1.43–2.01) | 1.65 (1.54–2.09) | 0 → 0 | 0.005 → 0.005 | 459.3 → 458.6 |
| `/ar/docs/getting-started/installation` | 1.89 (1.76–2.03) | 1.85 (1.77–2.12) | 0 → 0 | 0.015 → 0.007 | 551.0 → 549.6 |

All kept medians were below 2.50s. Three medians were 0.10–0.16s slower, one was 0.04s faster, and neither version had a slow run or an HTTP/page error in the paired bench. This does **not** demonstrate a speedup or explain away the Phase 04 hosted outliers. The final LCP element was a paragraph, not an image. The overview trace caught font-swap shifts; the preload trial was not kept. A separate trace caught roughly 94 kB of intermittent deferred navigation traffic after LCP on the original Arabic overview. The sidebar change targets that transfer, not the LCP element. Initial JS was nearly unchanged (343.3 → 344.0 kB).

## Remaining findings

- A 320px screen can still shorten the closed outline's current heading or break a long inline flag such as `--data-dir` across lines. Fenced commands retain their full text and scroll within the block.
- Fitted zoom favors showing the whole screenshot over making small UI text readable at phone width; **Actual size** is still needed to inspect fine detail.
- Search descriptions give context but do not introduce match highlighting or chapter breadcrumbs. An Arabic code toolbar still uses the same LTR control order as English. Follow-up measurements confirmed that the chapter chevrons, screenshot action, and drawer footer do mirror, although individual ballots had flagged them.
- Hosted and real-user performance, production deployment, website backlinks, and legacy desktop help links were not part of this local qualification.

## Local evidence and recovery

- [Before/after gallery and LCP chart](.phase05-evidence/qualification-visuals.html) · [Phase 04 capture manifest](.phase05-evidence/original/screens/manifest.json) · [retained capture manifest](.phase05-evidence/r3-qualified/screens/manifest.json)
- [Round ledger](.phase05-evidence/rounds.md) · blind decisions [R1](.phase05-evidence/judging/r1/decision.json), [R2](.phase05-evidence/judging/r2/decision.json), [R3](.phase05-evidence/judging/r3/decision.json) · [raw performance runs](.phase05-evidence/perf-r3-qualified.jsonl) · [final browser results](.phase05-evidence/r3-qualified/behavior.log) · [clipboard check](.phase05-evidence/r3-qualified/clipboard.log)
- [Phase 04 recovery archive](.phase05-evidence/phase04-recovery.zip) contains the 294 pre-work source files, their verified SHA-256 inventory, and the untouched production-format export. Extract it to a separate directory to compare or recover files without Git. It and the other evidence are ignored and remain under `apps/docs/` independently of `node_modules/`.

No staging, commits, pushes, deployment, or external settings changes were made.
