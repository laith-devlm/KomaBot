import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { startPreview } from './preview-docs.mjs';
import { completeLocales, docsRoute, publishedLocales } from '../lib/locales.mjs';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { resolve } from 'node:path';
const [playwright, original, kept, runs='5'] = process.argv.slice(2);
assert.ok(playwright && original && kept && Number.isSafeInteger(Number(runs)) && Number(runs) > 0,
  'Usage: node scripts/benchmark-locales.mjs PLAYWRIGHT_ENTRY BASELINE_EXPORT CANDIDATE_EXPORT [RUNS]');
const { chromium } = await import(pathToFileURL(resolve(playwright)).href);
const browser = await chromium.launch({ channel: 'chrome' });
const fixtures=[];
async function site(out){
  const upstream=await startPreview({outDir:resolve(out)});
  fixtures.push(upstream.server);
  const cache=new Map();
  const server=createServer(async (req,res)=>{
    try{
      const r=await (cache.get(req.url)??(()=>{
        const entry=(async()=>{const upstreamResponse=await fetch(upstream.url+req.url,{redirect:'manual'});const mime=upstreamResponse.headers.get('content-type')??'';const meta=Object.fromEntries(upstreamResponse.headers);for(const header of ['connection','transfer-encoding','keep-alive','content-length'])delete meta[header];const bytes=Buffer.from(await upstreamResponse.arrayBuffer());const gzip=/^(text\/|application\/(json|xml|javascript))/.test(mime)?gzipSync(bytes):null;return {status:upstreamResponse.status,meta,bytes,gzip};})();cache.set(req.url,entry);return entry;
      })());
      const body=r.gzip && req.headers['accept-encoding']?.includes('gzip')?r.gzip:r.bytes;
      res.writeHead(r.status,{...r.meta,...(body===r.gzip?{'content-encoding':'gzip'}:{}),'content-length':body.length});res.end(body);
    }catch{res.writeHead(502).end();}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));fixtures.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}
try {
  const baseline = await site(original);
  const candidate = await site(kept);
  for (const locale of publishedLocales) for (const id of ['index', 'getting-started/installation']) {
    const path = docsRoute(locale, id);
    for(let attempt=0;attempt<=Number(runs);attempt++){
      const order=attempt%2===0?[['original',baseline],['candidate',candidate]]:[['candidate',candidate],['original',baseline]];
      for (const [label, url] of order) {
        if (label === 'original' && !completeLocales.includes(locale)) continue;
        const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
        try{
          const page=await context.newPage();const cdp=await context.newCDPSession(page);
          await cdp.send('Network.enable');await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});
          await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:200000,uploadThroughput:93750,connectionType:'cellular4g'});
          await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
          await page.addInitScript(()=>{
            window.metrics={lcp:0,cls:0,fcp:0};
            new PerformanceObserver(l=>{for(const e of l.getEntries()){window.metrics.lcp=e.startTime;window.metrics.element=e.element?.tagName;}}).observe({type:'largest-contentful-paint',buffered:true});
            let cluster=0,first=0,last=0;
            new PerformanceObserver(l=>{for(const e of l.getEntries())if(!e.hadRecentInput){if(last&&e.startTime-last<1000&&e.startTime-first<5000)cluster+=e.value;else{cluster=e.value;first=e.startTime;}last=e.startTime;window.metrics.cls=Math.max(window.metrics.cls,cluster);}}).observe({type:'layout-shift',buffered:true});
            new PerformanceObserver(l=>{for(const e of l.getEntries())if(e.name==='first-contentful-paint')window.metrics.fcp=e.startTime;}).observe({type:'paint',buffered:true});
          });
          const errors=[];
          const prefetch=new Set();
          page.on('request',r=>{
            const h=r.headers();
            if(h['next-router-prefetch']||h['next-router-segment-prefetch']||h.purpose==='prefetch'||h['sec-purpose']?.includes('prefetch'))prefetch.add(r.url());
          });
          page.on('pageerror',e=>errors.push(e.message));
          page.on('response',r=>{if(r.status()>=400)errors.push(`${r.status()} ${r.url()}`);});
          await page.goto(url+path,{waitUntil:'load'});await page.waitForLoadState('networkidle');
          const stats=await page.evaluate(()=>{const n=performance.getEntriesByType('navigation')[0],a=performance.getEntriesByType('resource');return {...window.metrics,ttfb:n.responseStart,bytes:n.transferSize+a.reduce((sum,e)=>sum+e.transferSize,0),js:a.filter(e=>new URL(e.name).pathname.endsWith('.js')).reduce((sum,e)=>sum+e.transferSize,0),fonts:a.filter(e=>e.name.includes('/fonts/')).map(e=>e.name.split('/').at(-1))};});
          const traffic=await page.evaluate(keys=>performance.getEntriesByType('resource').map(r=>({path:new URL(r.name).pathname,kind:r.initiatorType,bytes:r.transferSize,ms:Math.round(r.startTime),prefetch:keys.includes(r.name)})),[...prefetch]);
          if (attempt) console.log(JSON.stringify({ label, locale, path, attempt, ...stats, errors, traffic }));
        } finally {await context.close();}
      }
    }
  }
} finally {await browser.close();await Promise.all(fixtures.map(server=>new Promise((r,j)=>server.close(e=>e?j(e):r()))));}
