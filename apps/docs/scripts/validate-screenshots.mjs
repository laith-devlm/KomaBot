import { imageSize } from '@fumari/image-size';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { files, locales, localFile, nonempty, record, slugSegment } from './docs-paths.mjs';
import { defaultLocale } from '../lib/locales.mjs';

export const manifestPath = 'screenshots/manifest.json';
const formats = new Map([['.avif', 'avif'], ['.gif', 'gif'], ['.jpg', 'jpeg'], ['.jpeg', 'jpeg'], ['.png', 'png'], ['.webp', 'webp']]);
const themes = new Map([['dark', 'dark'], ['light', 'light'], ['midnight', 'dark'], ['daylight', 'light']]);
const hashPattern = /^[a-f0-9]{64}$/i;
const revisionPattern = /^[a-f0-9]{40}$/;
const safeImage = /^screenshots\/(?:[a-z0-9][a-z0-9_.-]*\/)*[a-z0-9][a-z0-9_.-]*$/i;

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export async function validateScreenshots(published, publicDir, { report, warn }, fallbacks = {}) {
  const found = new Map();
  const references = published.flatMap(({ locale, screenshots }) => screenshots.map((item) => ({ ...item, locale })));
  const manifestFile = await localFile(publicDir, manifestPath);
  if (!manifestFile) {
    if (references.length) report(manifestPath, `missing manifest for ${references.length} published ProductScreenshot reference(s)`);
    else warn(manifestPath, 'no screenshot manifest yet; no published ProductScreenshot references');
    try {
      for await (const path of files(resolve(publicDir, 'screenshots'))) {
        if (path !== 'manifest.json') report(`screenshots/${path}`, 'asset is present without a screenshot manifest');
      }
    } catch (error) {
      if (error.code !== 'ENOENT') report(manifestPath, error.message);
    }
    return found;
  }
  let scenarios;
  try {
    ({ scenarios } = JSON.parse(await readFile(manifestFile, 'utf8')));
    if (!record(scenarios)) throw new Error('expected a scenarios object');
  } catch (error) {
    report(manifestPath, error.message);
    return found;
  }

  const scenarioCoverage = new Map();
  for (const [id, scenario] of Object.entries(scenarios)) {
    const label = `${manifestPath}#${id}`;
    if (!slugSegment.test(id)) report(label, 'expected a kebab-case scenario id');
    if (!record(scenario)) {
      report(label, 'expected a scenario object');
      continue;
    }
    if (!nonempty(scenario.priority) && !(Number.isSafeInteger(scenario.priority) && scenario.priority >= 0)) {
      report(label, 'priority must be a nonempty string or nonnegative integer');
    }
    for (const field of ['method', 'verification']) if (!nonempty(scenario[field])) report(label, `${field} must be a nonempty string`);
    const exception = nonempty(scenario.exception) || (record(scenario.exception) && nonempty(scenario.exception.reason));
    if (scenario.exception != null && !exception) report(label, 'exception must state a reason');
    if (!Array.isArray(scenario.captures)) {
      report(label, 'captures must be an array');
      continue;
    }
    if (!scenario.captures.length && !exception) report(label, 'empty captures require an explicit exception');
    const coverage = new Set();
    scenarioCoverage.set(id, { coverage, exception });
    for (const [index, capture] of scenario.captures.entries()) {
      const item = `${label}.captures[${index}]`;
      if (!record(capture)) {
        report(item, 'expected a capture object');
        continue;
      }
      const { locale, theme, width, height, productRevision, sha256: hash } = capture;
      if (!locales.includes(locale)) report(item, `unknown locale ${JSON.stringify(locale)}`);
      if (!themes.has(theme)) report(item, `unknown theme ${JSON.stringify(theme)}`);
      if (!revisionPattern.test(productRevision ?? '')) report(item, 'productRevision must be a full Git SHA');
      if (typeof hash !== 'string' || !hashPattern.test(hash)) report(item, 'sha256 must be a 64-digit hexadecimal digest');
      if (![width, height].every((value) => Number.isSafeInteger(value) && value > 0)) report(item, 'width and height must be positive integers');
      const variant = `${locale}:${themes.get(theme)}`;
      if (coverage.has(variant)) report(item, `duplicate ${variant} capture`);
      coverage.add(variant);

      const path = typeof capture.path === 'string' ? capture.path.replace(/^\//, '') : '';
      const expectedFormat = formats.get(extname(path).toLowerCase());
      if (!safeImage.test(path) || !expectedFormat) {
        report(item, 'path must point to a supported raster image inside public/screenshots');
        continue;
      }
      const file = await localFile(publicDir, path);
      if (!file) {
        report(item, `missing capture ${path}`);
        continue;
      }
      const bytes = await readFile(file);
      const actual = sha256(bytes);
      if (actual !== (typeof hash === 'string' ? hash.toLowerCase() : hash)) report(item, `SHA-256 mismatch for ${path}; found ${actual}`);
      const size = imageSize(bytes);
      if (!size || size.type !== expectedFormat || size.width !== width || size.height !== height) {
        report(item, `image type or dimension mismatch for ${path}; found ${size ? `${size.type} ${size.width}×${size.height}` : 'unrecognized image'}`);
      }
      if (found.has(path)) report(item, `capture path is reused: ${path}`);
      found.set(path, actual);
    }
  }
  const usedFallbacks = new Set();
  for (const { id, locale, label } of references) {
    const scenario = scenarioCoverage.get(id);
    if (!scenario) report(label, `unknown ProductScreenshot scenario ${id}`);
    else {
      const missing = ['dark', 'light'].filter((theme) => !scenario.coverage.has(`${locale}:${theme}`));
      const fallback = fallbacks[locale]?.[id];
      const englishPair = ['dark', 'light'].every((theme) => scenario.coverage.has(`${defaultLocale}:${theme}`));
      if (missing.length === 2 && nonempty(fallback) && englishPair) {
        usedFallbacks.add(`${locale}:${id}`);
      } else if (missing.length) {
        report(label, `${id} has no qualified ${locale} ${missing.join('/')} capture or approved English fallback`);
      }
    }
  }
  for (const [locale, scenarios] of Object.entries(fallbacks)) {
    for (const id of Object.keys(scenarios)) {
      if (!usedFallbacks.has(`${locale}:${id}`)) report(`${locale}:${id}`, 'unused screenshot fallback');
    }
  }
  for await (const path of files(resolve(publicDir, 'screenshots'))) {
    const asset = `screenshots/${path}`;
    if (formats.has(extname(path).toLowerCase()) && !found.has(asset)) report(asset, 'image is not tracked by the screenshot manifest');
  }
  return found;
}
