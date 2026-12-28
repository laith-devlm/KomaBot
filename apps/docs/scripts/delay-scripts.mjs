import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { files } from './docs-paths.mjs';

const frameworkScript = /<script\b([^>]*)\bsrc="(\/_next\/static\/[^"]+)"([^>]*)>\s*<\/script>/g;
const frameworkPreload = /<link\b[^>]*rel="preload"[^>]*>/g;

function attributes(raw) {
  const attrs = {};
  if (!/\basync\b/.test(raw)) return null;
  for (const match of raw.matchAll(/\s([:@A-Za-z_][\w:.-]*)(?:=(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    const name = match[1];
    if (name === 'src' || name === 'async') continue;
    attrs[name] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attrs;
}

export function frameworkBoot(sources) {
  return `<script>(()=>{if(window.__docsFrameworkBooted)return;window.__docsFrameworkBooted=true;const sources=${JSON.stringify(sources)};let started=false;const start=()=>{if(started)return;started=true;const pending=[];for(const item of sources){if(document.querySelector('script[src="'+item.src+'"]'))continue;const s=document.createElement("script");s.src=item.src;s.async=true;for(const [name,value] of Object.entries(item.attrs))s.setAttribute(name,value);pending.push(s)}let left=pending.length;const done=()=>{if(--left<=0)document.documentElement.dataset.docsFramework="ready"};if(!left){done();return}for(const s of pending){s.addEventListener("load",done);s.addEventListener("error",done);document.head.appendChild(s)}};for(const ev of ["pointerdown","keydown","focusin"])window.addEventListener(ev,start,{once:true,passive:true,capture:true});const raf=window.requestAnimationFrame;if(typeof raf==="function"){raf(()=>raf(start));setTimeout(()=>{if(document.hidden)start()},1000);setTimeout(start,8000)}else setTimeout(start,0)})()</script>`;
}

export function delayFrameworkScripts(html) {
  const sources = [];
  const stripped = html.replace(frameworkScript, (tag, before, src, after) => {
    const attrs = attributes(`${before} ${after}`);
    if (!attrs) return tag;
    sources.push({ src, attrs });
    return '';
  }).replace(frameworkPreload, (tag) => {
    const href = /href="([^"]+)"/.exec(tag)?.[1] ?? '';
    return href.startsWith('/_next/static/') && /\bas="script"/.test(tag) ? '' : tag;
  });
  if (!sources.length || !stripped.includes('</body>')) return html;
  return stripped.replace('</body>', `${frameworkBoot(sources)}</body>`);
}

export async function delayFrameworkScriptFiles(root) {
  let rewritten = 0;
  for await (const path of files(root)) {
    if (!path.endsWith('.html')) continue;
    const file = join(root, path);
    const html = await readFile(file, 'utf8');
    const next = delayFrameworkScripts(html);
    if (next === html) continue;
    await writeFile(file, next);
    rewritten += 1;
  }
  return rewritten;
}

if (import.meta.main) {
  const rewritten = await delayFrameworkScriptFiles(fileURLToPath(new URL('../out/', import.meta.url)));
  console.log(`delayed framework scripts in ${rewritten} html files`);
}
