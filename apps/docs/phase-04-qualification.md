# Phase 04 · Production qualification and integration

**CONDITIONAL PASS · 26–27 December 2026.** The English and Arabic documentation passed production route, content, and browser checks. The candidate fixes passed local verification and await owner approval for publication. Website backlinks and desktop help links remain open. Mobile lab performance varied by route, and signed installation and update flows remain unqualified.

## Live deployment

| Check | Evidence |
| --- | --- |
| Deployment | Vercel resolves the custom domain to production deployment `dpl_ETzZMQNDW7B6j8F3thnYXjuRipy3`, state `READY`, from `main` at `4dec6ea51b9a426d8ebd7489d03d6262f0f7c4c3`. The committed `apps/docs` tree matched the local base at `79a87a047e58de7304e3ee8eb285608d480f308e`. [Production deployment URL](https://komabot-docs-iq5x66wi3-laiths-projects-72a820c9.vercel.app) |
| Vercel configuration | Project `komabot-docs` has the Other framework preset and Node.js `26.x` selected. Production logs show the `apps/docs` build root, frozen filtered install with pnpm 10.33.0, workspace-level `prepare`, the ignored-build script, and successful export validation. The checked-in Vercel configuration serves `out`. The logs establish a working build and leave the exact Node.js patch version unreported. [Vercel configuration](vercel.json) |
| Domain and TLS | Vercel reports the domain verified and `misconfigured: false`. Public DNS resolves through `7944a7321514da70.vercel-dns-017.com`. HTTP upgrades with 308 to HTTPS. The trusted Let's Encrypt certificate covers `docs.komabot.com` through 26 March 2027 and the probe negotiated TLS 1.3. Vercel also reports `ipStatus: required-change` alongside this working DNS configuration. Reconcile that provider status before any separately approved DNS change. [Live docs](https://docs.komabot.com/docs) |
| Routes, links and assets | All 98 sitemap pages returned HTTP 200 with the expected language and writing direction. The crawl checked 98 distinct internal page targets, 172 link fragments, 123 referenced asset URLs, and 12 external destinations. All 104 screenshot responses matched the live manifest's SHA-256 and WebP content type. The manifest covers 26 scenarios across the two locales and themes, with capture provenance recorded per scenario. |
| Redirects and 404s | The root returns a query-preserving 307 to `/docs`. The two legacy BYO VPS routes, trailing slashes, and `.html` forms returned the expected 308s. Missing routes returned 404 in both locale trees. The static fallback exposes both recovery links with language and direction, and browsers selected the expected locale after hydration. |
| Indexing and alternate formats | All 98 pages passed canonical and reciprocal English, Arabic and `x-default` hreflang checks. The sitemap and `llms.txt` reference the published pages, and all 98 per-page Markdown URLs returned HTTP 200 with a Markdown content type. Export validation also checked the full-text index and both locale-specific search indexes. The live policy remains `Allow: /` in `robots.txt`, with `noindex, nofollow` on served content and 404s and HTML robots metadata on docs pages. [Sitemap](https://docs.komabot.com/sitemap.xml) · [Robots](https://docs.komabot.com/robots.txt) · [Markdown index](https://docs.komabot.com/llms.txt) |

## Browser and accessibility checks

| Check | Result |
| --- | --- |
| Chromium, Firefox and WebKit | 12 of 12 locale and theme combinations passed at 390 px. Coverage included navigation, search, image variants, the two localized 404 flows, and recovery links with JavaScript disabled. |
| Responsive checks | 24 of 24 locale, theme and width combinations passed at 320, 360, 390, 430, 768 and 1024 px. |
| Interaction and axe-core | 12 locale, theme and viewport combinations reported zero issues in sampled page, navigation, search and screenshot states. The checks exercised bilingual queries, empty results, theme switching and language navigation. Accessibility evidence is limited to these automated scenarios and keyboard interactions. |
| Mobile performance | Twelve cold-cache Chromium lab runs at 390 px used 150 ms latency, 200 kB/s downlink and 4× CPU slowdown. LCP ranged from 1.45 to 3.27 s, peak CLS was 0.0794, and transfer ranged from roughly 441 to 598 kB. Three runs exceeded 2.5 s, on the Arabic overview and English installation page. Field Core Web Vitals remain unverified. [LCP threshold and field measurement](https://web.dev/articles/lcp) |

## Candidate fixes and verification

- The installation pages link directly to the latest stable GitHub release, identify the Intel and AppImage checksum examples, and explain release-dependent signing and macOS manual updates. Both localized HTML pages and Markdown exports were checked through the loopback preview.
- The static preview now matches observed Vercel clean-URL redirects and serves the indexing header on content and 404s. Its regression test covers query preservation, suffix and slash normalization, Markdown and missing pages.
- The ignored-build step now includes the root `prepare` script in its input list. The handoff describes that dependency and records the distinction between the CI Node.js version and the Vercel project selection.
- Node.js 24.22.3 and pnpm 10.33.0 passed the docs tests, typecheck, lint and the build with GitHub release data. Both changelogs rendered `v0.2.67`. GitHub's Ubuntu Docs workflow also passed on the deployed commit using Node.js 24. The separate product CI run failed in Windows Vitest shard 4 of 8. [Docs CI](https://github.com/laith-devlm/KomaBot/actions/runs/51985035478) · [Product CI](https://github.com/laith-devlm/KomaBot/actions/runs/51985035434)
- Node.js 26.15.1 and pnpm 10.33.0 passed all five docs tests, lint, the production build including TypeScript, and postbuild export validation for all 98 routes and 104 screenshots. This covers the Node.js major selected in Vercel.
- Two cache-free offline builds produced the same 751 paths and passed the export checks for all 98 pages and 104 screenshots. Of those files, 247 matched byte for byte, including Markdown exports, the sitemap and screenshot assets. Next.js build IDs, generated Orama IDs and syntax highlighting colors on three pages differed. Both search payloads retained the same 49 URLs per locale and identical indexed documents. The export is functionally reproducible. Byte-identical builds remain unqualified. [Next.js build IDs](https://nextjs.org/docs/app/api-reference/config/next-config-js/generateBuildId)
- The source and public release metadata agree on Windows x64, macOS Apple silicon and Intel, Ubuntu x64 DEB and AppImage, and `SHA256SUMS.txt` for `v0.2.67`. All five installer download chains resolved and the published checksum entries matched GitHub asset digests. Installer execution, signing behavior and upgrades on the target operating systems remain unverified. `docker compose config --quiet` passed and runtime verification was blocked by the unavailable Docker Desktop Linux engine. [Release notes and assets](https://github.com/laith-devlm/KomaBot/releases/tag/v0.2.67)

## External integration requirements

| Owner area | Follow-up |
| --- | --- |
| Main website | The live English and Arabic home and download pages had no links to the docs portal. The local website candidate already maps docs destinations by locale. Publish those links through the website's own approval and deployment, then validate reciprocal navigation. |
| Product GitHub | Add the docs portal backlink to the public repository README. The existing public repository, release listing and versioned assets were reachable. |
| Desktop general help | Replace the GitHub `tree/main/docs` URL in `src/lib/app-links.ts` with the localized docs overview and update dependent tests and entry points. The current URL returns 404. |
| Desktop topic help | Map approval levels to `/docs/security/approvals`, analytics to `/docs/security/analytics`, and BYO VPS keys help to `/docs/computers/byo-vps`, with Arabic counterparts. Update both the desktop and server browser sandbox diagnostics to the matching VPS guide heading. The existing Passkey URL already reaches the published guide. [English sandbox heading](https://docs.komabot.com/docs/self-hosting/deploy-vps#ubuntu-2404-browser-sandbox) · [Arabic sandbox heading](https://docs.komabot.com/ar/docs/self-hosting/deploy-vps#عزل-المتصفح-على-ubuntu-2404) |
| Missing topic equivalents | The legacy tool-selection, custom-domain and Linux local-control/Omarchy GitHub paths returned 404. These links need owner-reviewed topic coverage or an approved interim destination. The existing section landing pages cover related topics at a broader level. |

## Modified files

- [README.md](README.md)
- [English installation](content/docs/getting-started/installation.mdx)
- [Arabic installation](content/docs/getting-started/installation.ar.mdx)
- [Static preview](scripts/preview-docs.mjs)
- [Docs regressions](scripts/docs.test.mjs)
- [Vercel ignored-build step](scripts/ignore-build.mjs)
- [Phase 04 qualification report](phase-04-qualification.md)

Phase 04 ends at owner review. Publishing the candidate fixes and migrating ecosystem links require separate approval.
