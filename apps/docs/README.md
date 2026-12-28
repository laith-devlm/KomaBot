# KomaBot documentation

This workspace uses Fumadocs and Next.js Static Export for `docs.komabot.com`. The local publication inventory contains 17 complete locale editions. English uses `/docs`; all other editions use their locale route prefix. `lib/locales.mjs` is the authority for route keys and language tags. Local completeness is not independent or native-human review.

## Verify a change locally

Run from the repository root with Node.js 24 and the pnpm version in the root `package.json`.

```sh
pnpm install --frozen-lockfile --filter @komabot/docs...
pnpm --filter @komabot/docs test
pnpm --filter @komabot/docs types:check
pnpm --filter @komabot/docs lint
pnpm docs:build
pnpm docs:preview
```

The build runs content validation before Next.js and export validation afterward. The preview prints a loopback URL and emulates the Vercel redirects, clean URLs and noindex header on served content. It catalogs the export at startup, so restart it after rebuilding.

Use the same slug across languages. English uses `.mdx`; other docs use `.<locale>.mdx`. Use `publication: draft` while writing or `publication: gated` while verifying an availability claim. Complete editions require public counterparts, in the same navigation order as English. Publication rules are in `lib/publication.mjs`. For an unavailable in-body destination, link to the real English page and include the locale's visible English-fallback suffix. Do not publish English copies on localized routes.

`lib/locales.mjs` owns route keys, BCP 47 tags, direction, font and search profiles, and exposure. See [translation glossary and review](translation-glossary.md) for protecting technical identifiers and keeping translation revision records. Check review records after source or target changes. New locales must pass the export and browser gates before they become release candidates.

### Translation drift triage

Run `node apps/docs/scripts/translation-drift.mjs --locale de --page providers/index` from the repository root, or omit the filters for the corpus. Add `--json` for machine-readable output. Exit status 1 means drift was found; 2 indicates invalid selection. The report checks source and translation digests against the existing revision inventory and preserves recorded provenance. Its structural comparison is available only when the preserved pre-Helium English source has the exact recorded digest; otherwise the old source is unavailable and the report does not infer what changed. Compare the affected source and translation manually, including headings, anchors, commands and links. Obtain the appropriate translation and review, then record the selected review with `node apps/docs/scripts/record-translation-review.mjs --locale LOCALE --page ID --reviewer REVIEWER --provenance self-review --source-sha256 HASH --translation-sha256 HASH --confirm-reviewed`. Obtain the two hashes from the JSON report. This command requires a completed review, checks the full content corpus and protected material, and records only the selected page. Existing independent review history remains unchanged; replacing a prior independent record also requires `--replace-independent`. Independent provenance is accepted only when an existing historical record matches the reviewed hashes. The report itself never marks a page reviewed. Technical checks, self-review, independent AI review and human review are different evidence.

### Offline release check

Run `node apps/docs/scripts/docs-release-check.mjs --version QUALIFIED_VERSION --export` to compare a deliberately selected product version with the read-only root package version, run content and export checks including internal links, and flag translation drift. Omit `--export` for content-only triage. This compares a local source version; it does not verify a published release, deployed service, or release artifact. Run with `DOCS_RELEASES_OFFLINE=1` for an offline build and retain its evidence with the candidate. A clean build is required before the export check. Resolve stale translations through the review process above and inspect reported link or fragment errors rather than rewriting prose automatically.

### Machine-readable access and indexing

Each HTML page exposes its explicit `/llms.mdx/docs/getting-started/installation.md`-style alternate; `/llms.txt` lists the available pages and languages. Static export and the existing preview do not provide verified Accept negotiation for a shared URL, so clients should request these explicit paths. No negotiation, middleware or hosting rewrite is implied. The current HTML and hosting configuration retain `noindex, nofollow`. Any indexing rollout requires a separate owner decision, a reviewed policy and host-level checks of pages, machine-readable responses, redirects and 404s; local qualification does not authorize it.

### Future indexing decision

Indexing requires a separate owner approval after independent language and production review. Before any approved rollout, inventory every published locale and canonical, confirm HTML and machine-readable paths and 404 behavior on the actual host, and agree which resources should be indexed. Change HTML robots metadata and host `X-Robots-Tag` together for the explicitly approved paths; retain appropriate noindex behavior for 404s and any excluded machine-readable outputs. Check redirect destinations, reciprocal hreflang, sitemap, robots.txt, canonicals and cache behavior with live HTTP responses. Record the exact prior configuration and verify rollback restores the former metadata and headers, including cached 404s. A local build or this checklist is not authority to change a host or enable indexing.

Human review is a distinct provenance, not a synonym for automated or independent AI checks. A human record is accepted only when `translation-review-history.json` contains matching source and translation digests, reviewer, `reviewType: human`, and documentary `evidence`. No human records are created by the tooling. Preserve existing history and obtain the actual review before adding any such entry. An existing independent or human review requires explicit `--replace-independent` to replace, even when content digests are unchanged.

For old-source triage, use `--old-source PATH` to point to the snapshot's `content/docs` directory; the recorded digest must match before section comparison is reported. `preambleChanged` covers text before the first heading. Missing or ambiguous heading IDs prevent reliable section-only conclusions.

### Product screenshots

The committed WebP files and their manifest live under `public/screenshots`. The capture script uses the repository's real renderer and creates disposable workspace data with a fake model response.

```sh
node --experimental-strip-types apps/docs/scripts/capture-product.mjs --playwright /absolute/path/to/playwright-core/index.mjs --output .local/docs-capture-review
```

Review each PNG and its data before importing it. When optimizing an image, retain its dimensions and calculate the SHA-256 from the exact exported bytes. Use the manifest's method and verification fields to distinguish renderer fixtures from native captures. Give each `ProductScreenshot` local alt text and a caption when the capture needs context.

For a focused pilot capture, pass `--locales de,pt-br,ja --scenarios first-bot,bot-approvals` and an isolated `--scratch-dir` within `apps/docs`. Use `scripts/capture-windows-electron.mjs` for native Windows captures; it requires the built desktop renderer and an available local Electron binary. Use the English assets only for exceptions listed in `content/screenshot-fallbacks.json`. A capture with English task-critical controls does not qualify as localized.

Pass `--extended` for configuration, attachment, and group workflows. For a focused recapture, add `--groups attachment,routine-run,skill-assigned,memory-saved`. If a journey fails, the review folder retains successful captures and an `incomplete.json` diagnostic. Import complete, visually reviewed variants only. `fixture-ui` captures can show locally verified steps; they do not verify a live model or third-party integration. The `windows-desktop` captures are from unpackaged Electron with isolated data, not from a Windows installer test.

### Locale qualification

Run `node scripts/qualify-locales.mjs PLAYWRIGHT_ENTRY AXE_SCRIPT EVIDENCE_DIR` after a production-format export. The script expects an installed `playwright-core`, Chrome, Firefox, WebKit, and an `axe-core` script. For paired cold mobile measurements, run `node scripts/benchmark-locales.mjs PLAYWRIGHT_ENTRY BASELINE_EXPORT CANDIDATE_EXPORT 5`. Both commands use isolated loopback export servers. The export validator runs expected search queries against the built per-locale indexes. See [Phase 06 qualification](phase-06-qualification.md) for the pilot scope and release limits.

## Vercel handoff

| Setting | Value |
|---|---|
| Project root | `apps/docs` |
| Framework preset | Other |
| Source files outside project root | Include. Install and build use the root workspace and lockfile, `scripts/install-git-hooks.mjs` from the root `prepare` script, and `public/app-icon.svg`. |
| Node and package manager | Node.js 24 for local and GitHub Actions checks. Record the Vercel project’s selected Node.js major during qualification and use the root `packageManager` pin. |
| Install | `pnpm install --frozen-lockfile --filter @komabot/docs...` |
| Build and output | `pnpm run build` and `out` |
| Ignored Build Step | `node scripts/ignore-build.mjs` |
| Production domain | `docs.komabot.com` |

Set `ELECTRON_SKIP_BINARY_DOWNLOAD=1` for the install. The release list uses public GitHub metadata during the build. `GITHUB_RELEASES_TOKEN` is optional for rate limits and must be build-only. The CI job can use `GITHUB_TOKEN`. `DOCS_RELEASES_OFFLINE=1` exercises the fallback. `DOCS_FORCE_BUILD=1` forces an otherwise skipped build, for example when testing a future release-triggered rebuild.

### Checklist for an authorized preview

- Confirm the project uses the workspace root files and the configured output directory.
- Confirm the ignored-build step builds when the previous commit or ancestry is unavailable. Check the log on a subsequent docs-only change.
- Check `/` redirects to `/docs` and both old BYO VPS routes redirect to their canonical destinations. Test chapter URLs, 404s, image and font assets, and the published per-locale search JSON responses.
- Check that missing Arabic and pilot docs URLs return HTTP 404 and open recovery in the requested locale. The static response includes links to all published locale overviews before hydration, so they remain available without JavaScript.
- Check localized canonicals and hreflang, the sitemap, the `llms.txt` index, and per-page Markdown at `/llms.mdx/docs.md` and `/llms.mdx/ar/docs.md`. Subpages put `.md` on the last path segment so they can coexist with their parent pages.
- Confirm served content and 404 responses carry `X-Robots-Tag: noindex, nofollow` and the HTML also carries a robots meta tag. Vercel redirects do not carry the header; check the destination. Production indexing and the corresponding robots and header settings require a separate owner decision.
- Check both changelog paths, including the official release link displayed when release metadata is unavailable.
- Keep custom domain and DNS changes in the release approval step. The existing KomaBot website deployment is independent of the docs project.

### Product help link migration

After deployment is approved, update the product links in a separate change. Map `DOCS_URL` and `HELP_CENTER_URL` to `/docs`, `APPROVAL_LEVELS_URL` to `/docs/security/approvals`, and `SANDBOX_STEPS_URL` to `/docs/self-hosting/deploy-vps#ubuntu-2404-browser-sandbox`. Preserve the existing `PASSKEY_HELP_URL` target at `/docs/troubleshooting/google-sign-in-cloud-browser`. Check the desktop and browser entry points, any existing deep links, and the website's docs CTA against the deployed URL before shipping the link changes.
