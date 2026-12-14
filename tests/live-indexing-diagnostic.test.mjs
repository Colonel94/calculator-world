// Read-only production crawl audit. Runs automatically on the diagnostic branch only.
// To repeat elsewhere: LIVE_SEO_CHECK=1 node --test tests/live-indexing-diagnostic.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const base = 'https://colonel94.github.io/calculator-world/';
const origin = new URL(base).origin;
const active = process.env.GITHUB_REF_NAME === 'diagnostics/live-indexing-20261215' || process.env.LIVE_SEO_CHECK === '1';
const ua = 'CalculatorWorld-Public-Availability-Audit/1.0';
const googleUA = 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
async function get(url, agent=ua) {
  try {
    const response = await fetch(url, {headers:{'user-agent':agent}, redirect:'follow', signal:AbortSignal.timeout(12000)});
    const body = await response.text();
    return {url, final:response.url, status:response.status, type:response.headers.get('content-type')||'', robots:response.headers.get('x-robots-tag')||'', bytes:Buffer.byteLength(body), body};
  } catch(e) { return {url,error:e.cause?.code||e.message,body:''}; }
}
function summary({body,...rest}) {return rest;}
const locs = text => [...text.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map(m=>m[1]);
const canonical = text => text.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i)?.[1];
const noindex = r => /(?:^|[\s,:])noindex(?:$|[\s,;])/i.test(r.robots||'') || /<meta\b[^>]*\bname=["'](?:robots|googlebot)["'][^>]*\bcontent=["'][^"']*\bnoindex\b/i.test(r.body) || /<meta\b[^>]*\bcontent=["'][^"']*\bnoindex\b[^"']*["'][^>]*\bname=["'](?:robots|googlebot)["']/i.test(r.body);
test('read-only deployed sitemap, robots, canonicals and URL availability', {skip:!active,timeout:300000}, async () => {
  const expected = locs(await readFile(new URL('../sitemap.xml',import.meta.url),'utf8'));
  assert(expected.length>0);
  const probes = await Promise.all([
    get(base+'sitemap.xml'), get(base+'sitemap.xml',googleUA), get(origin+'/robots.txt'), get(origin+'/robots.txt',googleUA), get(base+'robots.txt'), get(base,googleUA), get(base+'__indexing_audit_nonexistent_20261215__.html')
  ]);
  const [sitemap, simulated, robots, robotUA, nested, homeUA, missing] = probes;
  for(const [i,r] of probes.entries()) console.log(JSON.stringify({probe:i,...summary(r),...(i===2||i===3||i===4?{robotsBody:r.body.slice(0,6000)}:{})}));
  const issues=[];
  for(const [label,r] of [['normal',sitemap],['simulated Googlebot UA',simulated]]) {
    const urls=locs(r.body);
    if(r.status!==200 || r.final!==base+'sitemap.xml' || !/(?:application|text)\/(?:[a-z0-9.+-]*\+)?xml\b/i.test(r.type||'') || !/<urlset\s+[^>]*xmlns=["']http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9["'][^>]*>/i.test(r.body) || !/<\/urlset>\s*$/.test(r.body) || urls.length!==expected.length || new Set(urls).size!==urls.length || expected.some(x=>!urls.includes(x))) issues.push(label+' sitemap differs from expected published XML');
    if(noindex(r)) console.log('NOTE: sitemap response contains noindex; inspect header policy separately.');
  }
  if(homeUA.status!==200 || canonical(homeUA.body)!==base || noindex(homeUA)) issues.push('simulated Googlebot UA homepage failed indexability checks');
  if(missing.status!==404 && missing.status!==410) issues.push('nonexistent path did not return 404/410');
  for(const r of [robots,robotUA]) if(!r.status || r.status>=500 || r.status===429 || r.status===401 || r.status===403) issues.push('origin robots fetch needs investigation: '+JSON.stringify(summary(r)));
  if(robots.status===200 || robotUA.status===200) console.log('NOTE: evaluate origin robots rules for actual Googlebot; no simplistic disallow parser is used here.');
  // Check every listed page, not a sample; bound concurrency and only fetch public pages.
  let cursor=0;const results=[];
  await Promise.all(Array.from({length:6},async()=>{
    while(cursor<expected.length) {
      const url=expected[cursor++];
      assert(url.startsWith(base),'unexpected external URL in local sitemap');
      const r=await get(url);
      const c=canonical(r.body);
      const problems=[];
      if(r.status!==200) problems.push('HTTP '+(r.status||r.error));
      if(r.final!==url) problems.push('final URL '+r.final);
      if(!/^text\/html\b/i.test(r.type||'')) problems.push('non-HTML type '+r.type);
      if(c!==url) problems.push('canonical '+c);
      if(noindex(r)) problems.push('noindex');
      if(!/<title>[^<]+<\/title>/i.test(r.body)) problems.push('missing title');
      results.push({url,status:r.status,final:r.final,type:r.type,canonical:c,problems});
    }
  }));
  results.sort((a,b)=>a.url.localeCompare(b.url));
  for(const r of results) console.log(JSON.stringify(r));
  const failed=results.filter(r=>r.problems.length);
  console.log(JSON.stringify({expected:expected.length,checked:results.length,passed:results.length-failed.length,failed:failed.length,issues}));
  assert.equal(issues.length+failed.length,0,JSON.stringify({issues,failed}));
});
