import test from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import https from "node:https";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { readArticleSitemap, checkArticlePage } from "../src/article-site.js";

const host = "example.org";
const page = "https://example.org/guides/test";
function fixture(t) {
  const state = {calls:[], body:"", headers:{"content-type":"text/html; charset=utf-8"}, status:200,
    addresses:[{family:4,address:"93.184.216.34"}]};
  t.mock.method(dns,"lookup",async (name,options) => {
    state.resolved = {name, options};
    return state.addresses;
  });
  t.mock.method(https,"get",(url, options, done) => {
    const res = Readable.from([Buffer.from(state.body)]);
    res.headers = state.headers;
    res.statusCode = state.status;
    state.calls.push({url,options});
    done(res);
    return new EventEmitter();
  });
  return state;
}

test("sitemap includes approved language variants, skips external URLs and private parameters",async t=>{
  const s = fixture(t);
  s.headers["content-type"] = "application/xml";
  s.body = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    [page, page, page+"?lang=es", page+"?lang=es&amp;token=secret",page+"?other=secret",
      "https://example.org.evil.test/page", "https://other.example.org/article", "https://user:password@example.org/a",
      "http://example.org/a", "<![CDATA["+page+"?lang=en-GB]]>"].map(x=>"<url><loc>"+x+"</loc></url>").join("") +
    "<!-- <url><loc>"+page+"/spam</loc></url> --></urlset>";
  assert.deepEqual(await readArticleSitemap(host),
    {available:true, urls:[page,page+"?lang=es",page+"?lang=en-GB"], truncated:false});
  assert.equal(s.calls[0].url, "https://example.org/sitemap.xml");
  s.body = "<sitemapindex></sitemapindex>";
  assert.equal((await readArticleSitemap(host)).available,false);
  s.body = "<sm:urlset><sm:url><image:loc>"+page+"/ignore</image:loc><sm:loc>"+page+"</sm:loc></sm:url></sm:urlset>";
  assert.deepEqual((await readArticleSitemap(host)).urls,[page]);
});

test("public HTML only, exact resolved metadata, pinned DNS and no credentials",async t=>{
  const s = fixture(t);
  s.body = '<html lang="en-US"><head><title>  A &amp; B  </title><meta content="Example" name="description">' +
    "<link href='test' rel=canonical><link href='?lang=es' hreflang=es rel=alternate>" +
    "<link href='https://someone.example.com/test' hreflang=en rel=alternate>" +
    "<!-- <meta name=robots content=noindex> --><script><meta name=robots content=noindex></script>" +
    "</head><body><h1>Test</h1></body></html>";
  assert.deepEqual(await checkArticlePage(host,page),{url:page, httpOk:true, title:"A & B", canonical:page,
    indexable:true, language:"en-US", alternates:[{language:"es",url:page+"?lang=es"}],hasHeading:true,hasDescription:true});
  assert.deepEqual(s.resolved,{name:host,options:{all:true}});
  const {options} = s.calls[0];
  assert.deepEqual(Object.keys(options.headers).sort(),["Accept","Accept-Encoding","User-Agent"]);
  assert.equal(options.agent,false);
  assert.equal(options.rejectUnauthorized,true);
  options.lookup(host,{},(err,addr,family)=>assert.deepEqual([err,addr,family],[null,s.addresses[0].address,4]));
  s.headers["x-robots-tag"]="googlebot: noindex";
  assert.equal((await checkArticlePage(host,page)).indexable,false);
  delete s.headers["x-robots-tag"];
  s.body='<meta content="none" name="robots"><link rel=canonical href="/other">';
  const alt=await checkArticlePage(host,page);
  assert.equal(alt.canonical,"https://example.org/other");
  assert.equal(alt.indexable,false);
  assert.equal(alt.hasHeading,false);
  assert.equal(alt.hasDescription,false);
  s.body='<link rel="canonical" href="/x"><link rel="canonical" href="/y">';
  assert.equal((await checkArticlePage(host,page)).canonical,null);
  s.body='<html lang="es"><title>Guía</title><link rel="canonical" href="?lang=es">'+
    '<link rel="alternate" href="test" hreflang="en"><h1>Guía</h1>';
  const es=await checkArticlePage(host,page+"?lang=es");
  assert.equal(es.canonical,page+"?lang=es");
  assert.equal(es.language,"es");
  assert.deepEqual(es.alternates,[{language:"en",url:page}]);
});

test("reject invalid URLs, unsafe addresses and mixed DNS replies before HTTPS",async t=>{
  const s=fixture(t);
  for (const u of [page+"?token=secret", page+"#test", "http://example.org/guides", "https://example.org:1234/",
    "https://example.org.evil.com/", "https://user:pass@example.org/"])
    assert.equal((await checkArticlePage(host,u)).reason,"unsafe_url");
  for(const name of ["localhost","other.localhost","127.0.0.1","[::1]","example.org/private"])
    assert.equal((await readArticleSitemap(name)).available,false);
  assert.equal(s.resolved,undefined);
  for (const address of ["127.0.0.1","10.0.0.1","172.16.0.1","169.254.169.254","192.168.1.4","100.64.0.1",
    "::1","::ffff:127.0.0.1","fe80::1","fd01::3","2001:db8::1","2002::1"]) {
    s.addresses=[s.addresses[0],{address,family:address.includes(":")?6:4}];
    assert.equal((await checkArticlePage(host,page)).reason,"unsafe_address");
  }
  assert.equal(s.calls.length,0);
});

test("never follows redirects or parses truncated bodies",async t=>{
  const s=fixture(t);
  s.status=302;
  s.headers.location=page;
  assert.equal((await checkArticlePage(host,page)).httpOk,false);
  assert.equal(s.calls.length,1);
  s.status=200;
  s.body="a".repeat(2 * 1024 * 1024 + 1);
  assert.equal((await checkArticlePage(host,page)).reason,"too_large");
  s.headers["content-type"]="text/xml";
  assert.equal((await readArticleSitemap(host)).truncated,true);
  dns.lookup.mock.mockImplementation(async ()=>{throw new Error("private");});
  assert.equal((await checkArticlePage(host,page)).reason,"network_error");
});
