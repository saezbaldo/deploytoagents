import test from "node:test";
import assert from "node:assert/strict";
import {articleResult,articleQueue} from "../src/article-work.js";

const project={hostname:"example.org",organizationId:"team",projectLanguage:"en"};
const idea={slug:"market-research",proposedUrl:"https://example.org/guides/market-research",runs:[],decision:"research",
  formatHint:"guide",topic:"market research",outline:["Question","Example","Sources"]};
const en=idea.proposedUrl,es=en+"?lang=es";
function fixture(){
  const states=new Map(),saved=[];
  const sitemap={available:true,truncated:false,urls:["other-topic","third-topic"].flatMap(s=>
    ["","?lang=es"].map(q=>"https://example.org/guides/"+s+q))};
  const overrides=new Map(),calls=[];
  const site={readArticleSitemap:async()=>sitemap,checkArticlePage:async(host,url)=>{
    assert.equal(host,project.hostname);
    calls.push(url);
    return {url,httpOk:true,indexable:true,title:"Example",language:url===es?"es":"en",canonical:url,
      hasDescription:true,hasHeading:true,alternates:[{language:"en",url:en},{language:"es",url:es}],...overrides.get(url)};
  }};
  const run=(op,options={})=>articleResult({args:[op,idea.slug],options},
    {project,articleIdeas:[idea],websiteWork:articleQueue(project,[idea],states,null),observations:[],questions:[]},
    {save:async(i,state)=>{saved.push(state);return {state};}},states,{CliError:Error},site);
  return {run,sitemap,overrides,calls,saved};
}

test("plan both editions and verify only after both are published on the exact site",async()=>{
  const {run,sitemap,overrides,calls,saved}=fixture();
  const preview=await run("inspect");
  assert.deepEqual(preview.site.proposedEditions,[en,es]);
  assert.deepEqual(preview.implementation.editions.map(e=>e.inSitemap),[false,false]);
  assert.ok(preview.implementation.agentPrompt.includes(es));
  assert.match(preview.implementation.agentPrompt,/Question → Example → Sources/);
  assert.equal((await run("verify")).reason,"missing_url");
  assert.deepEqual(calls,[]);
  sitemap.urls.push(en);
  const partial=await run("verify");
  assert.deepEqual(partial.missingEditions,[es]);
  assert.equal(partial.verified,false);
  sitemap.urls.push(es);
  overrides.set(es,{canonical:en,language:"en",indexable:false});
  const wrong=await run("verify");
  assert.equal(wrong.verified,false);
  assert.deepEqual(wrong.checks[1].missing,["indexability","canonical","language"]);
  overrides.set(es,{alternates:[]});
  const broken=await run("verify");
  assert.equal(broken.verified,false);
  assert.deepEqual(broken.checks[1].missing,["reciprocal_alternate"]);
  overrides.set(en,{language:"es"});
  assert.ok((await run("verify")).checks[0].missing.includes("language"));
  assert.deepEqual(saved,[]);
  overrides.clear();
  const checked=await run("verify");
  assert.equal(checked.verified,true);
  assert.deepEqual(saved,["verified"]);
  assert.equal(checked.websiteWork.nextArticle,null);
  assert.equal(checked.websiteWork.locallyVerified,1);
});

test("verify a matching published URL in another section only by explicit selection",async()=>{
  const {run,sitemap,overrides,calls,saved}=fixture();
  const url="https://example.org/blog/market-research";
  sitemap.urls.push(url);
  overrides.set(url,{alternates:[]});
  assert.deepEqual((await run("inspect")).site.relatedUrls,[url]);
  assert.equal((await run("verify")).verified,false);
  await assert.rejects(run("verify",{url:sitemap.urls[0]}),/article_url_unconfirmed/);
  await assert.rejects(run("verify",{url:"https://foreign.org/blog/market-research"}),/article_url_unconfirmed/);
  assert.deepEqual(calls,[]);
  assert.equal((await run("verify",{url})).verified,true);
  assert.deepEqual(calls,[url]);
  assert.deepEqual(saved,["verified"]);
});

test("other sections, missing sitemap and partial results cannot close work",async()=>{
  const {run,sitemap,calls,saved}=fixture();
  sitemap.urls.push("https://example.org/news/market-research");
  assert.equal((await run("inspect")).site.recommendation,"review-existing");
  assert.equal((await run("verify")).verified,false);
  sitemap.urls.push(en,es);
  sitemap.truncated=true;
  assert.equal((await run("verify")).reason,"incomplete_sitemap");
  sitemap.truncated=false;
  sitemap.available=false;
  assert.equal((await run("verify")).verified,false);
  assert.deepEqual(calls,[]);
  assert.deepEqual(saved,[]);
});
