# KomaBot documentation

This workspace builds the English and Arabic documentation for `docs.komabot.com` with Fumadocs and Next.js Static Export. The canonical routes are `/docs` and `/ar/docs`.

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

The build runs content validation before Next.js and export validation afterward. The preview prints a loopback URL and emulates the configured redirects and noindex header. It catalogs the export at startup, so restart it after rebuilding.

Use the same slug for both languages. English uses `.mdx` and Arabic uses `.ar.mdx`. Update both navigation files when adding a public page. Use `publication: draft` while writing or `publication: gated` while verifying an availability claim. A public page requires its public counterpart. Keep code, configuration keys, and paths as written.

### Product screenshots

The committed WebP files and their manifest live under `public/screenshots`. The capture script uses the repository's real renderer and creates disposable workspace data with a fake model response.

```sh
node --experimental-strip-types apps/docs/scripts/capture-product.mjs --playwright /absolute/path/to/playwright-core/index.mjs --output .local/docs-capture-review
```

Review each PNG and its data before importing it. When optimizing an image, retain its dimensions and calculate the SHA-256 from the exact exported bytes. Use the manifest's method and verification fields to distinguish renderer fixtures from native captures. Give each `ProductScreenshot` local alt text and a caption when the capture needs context.

Pass `--extended` for configuration, attachment, and group workflows. For a focused recapture, add `--groups attachment,routine-run,skill-assigned,memory-saved`. If a journey fails, the review folder retains successful captures and an `incomplete.json` diagnostic. Import complete, visually reviewed variants only. `fixture-ui` captures can show locally verified steps; they do not verify a live model or third-party integration. The `windows-desktop` captures are from unpackaged Electron with isolated data, not from a Windows installer test.

## Vercel handoff

| Setting | Value |
|---|---|
| Project root | `apps/docs` |
| Framework preset | Other |
| Source files outside project root | Include. The build reads the workspace lock and `public/app-icon.svg`. |
| Node and package manager | Node.js 24 and the root `packageManager` pin |
| Install | `pnpm install --frozen-lockfile --filter @komabot/docs...` |
| Build and output | `pnpm run build` and `out` |
| Ignored Build Step | `node scripts/ignore-build.mjs` |
| Production domain | `docs.komabot.com` |

Set `ELECTRON_SKIP_BINARY_DOWNLOAD=1` for the install. The release list uses public GitHub metadata during the build. `GITHUB_RELEASES_TOKEN` is optional for rate limits and must be build-only. The CI job can use `GITHUB_TOKEN`. `DOCS_RELEASES_OFFLINE=1` exercises the fallback. `DOCS_FORCE_BUILD=1` forces an otherwise skipped build, for example when testing a future release-triggered rebuild.

### Checklist for an authorized preview

- Confirm the project uses the workspace root files and the configured output directory.
- Confirm the ignored-build step builds when the previous commit or ancestry is unavailable. Check the log on a subsequent docs-only change.
- Check `/` redirects to `/docs` and both old BYO VPS routes redirect to their canonical destinations. Test chapter URLs, 404s, image and font assets, and the two search JSON responses.
- Check that a missing `/ar/docs/` URL returns HTTP 404 and opens the recovery page in Arabic. The static response includes both languages before hydration, so either recovery link is available without JavaScript.
- Check localized canonicals and hreflang, the sitemap, the `llms.txt` index, and per-page Markdown at `/llms.mdx/docs.md` and `/llms.mdx/ar/docs.md`. Subpages put `.md` on the last path segment so they can coexist with their parent pages.
- Confirm preview responses and HTML carry the noindex metadata. Production indexing and the corresponding robots and header settings require a separate owner decision.
- Check both changelog paths, including the official release link displayed when release metadata is unavailable.
- Keep custom domain and DNS changes in the release approval step. The existing KomaBot website deployment is independent of the docs project.

### Product help link migration

After deployment is approved, update the product links in a separate change. Map `DOCS_URL` and `HELP_CENTER_URL` to `/docs`, `APPROVAL_LEVELS_URL` to `/docs/security/approvals`, and `SANDBOX_STEPS_URL` to `/docs/self-hosting/deploy-vps#ubuntu-2404-browser-sandbox`. Preserve the existing `PASSKEY_HELP_URL` target at `/docs/troubleshooting/google-sign-in-cloud-browser`. Check the desktop and browser entry points, any existing deep links, and the website's docs CTA against the deployed URL before shipping the link changes.
