// Explicit public-site inspections only. Never share the dashboard transport or session.
import dns from "node:dns/promises";
import https from "node:https";
import { BlockList, isIP } from "node:net";

const maxBytes = 2 * 1024 * 1024;
const language = /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i;
const blocked = new BlockList();
for (const cidr of [
  "0.0.0.0/8","10.0.0.0/8","100.64.0.0/10","127.0.0.0/8","169.254.0.0/16","172.16.0.0/12",
  "192.0.0.0/24","192.0.2.0/24","192.88.99.0/24","192.168.0.0/16","198.18.0.0/15",
  "198.51.100.0/24","203.0.113.0/24","224.0.0.0/3",
  "2001::/23","2001:db8::/32","2002::/16","3fff::/20",
]) {
  const [address, bits] = cidr.split("/");
  blocked.addSubnet(address, Number(bits), address.includes(":") ? "ipv6" : "ipv4");
}
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
function publicAddress({address, family}) {
  if (!isIP(address) || isIP(address) !== family || address.includes("%")) return false;
  return family === 4 ? !blocked.check(address) :
    globalV6.check(address, "ipv6") && !blocked.check(address, "ipv6");
}

function siteUrl(hostname, raw, base) {
  if (typeof hostname !== "string" || hostname.length > 253 || !hostname.includes(".") ||
      !hostname.split(".").every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) ||
      /\.(?:local|localhost|internal|invalid|test|onion|arpa|example)$/.test(hostname) || isIP(hostname) ||
      typeof raw !== "string" || !raw || raw.length > 2048 || /[\s\\#\p{Cc}]/u.test(raw) ||
      (!base && !raw.startsWith("https://"))) return null;
  try {
    const u = new URL(raw, base);
    if (u.protocol !== "https:" || u.hostname !== hostname || u.username || u.password || u.port ||
        (u.search && !/^\?lang=[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i.test(u.search))) return null;
    return u.href;
  } catch { return null; }
}

async function readPublic(url, xml) {
  const {hostname} = new URL(url);
  const signal = AbortSignal.timeout(10000);
  try {
    const addresses = await Promise.race([
      dns.lookup(hostname, {all:true}),
      new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), {once:true})),
    ]);
    if (!addresses.length || !addresses.every(publicAddress)) return {reason:"unsafe_address"};
    // Pin the checked address while keeping the original hostname for TLS and Host.
    const {address, family} = addresses.find(a => a.family === 4) ?? addresses[0];
    const res = await new Promise((resolve, reject) => {
      https.get(url, {
        signal, agent:false, family, autoSelectFamily:false, rejectUnauthorized:true,
        lookup:(_host, _options, cb) => cb(null,address,family),
        headers:{"User-Agent":"DeployToAgents/0.9 (public article inspection)",
          Accept:xml ? "application/xml, text/xml, text/plain" : "text/html, application/xhtml+xml",
          "Accept-Encoding":"identity"},
      }, resolve).once("error",reject);
    });
    const type = (res.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    const accepted = xml ? /^(?:application\/(?:[\w.+-]+\+)?xml|text\/(?:xml|plain))$/.test(type)
      : ["text/html","application/xhtml+xml"].includes(type);
    if (res.statusCode !== 200 || !accepted || Number(res.headers["content-length"]) > maxBytes) {
      res.destroy();
      return {reason:res.statusCode !== 200 ? "http_" + res.statusCode : !accepted ? "unexpected_content_type" : "too_large"};
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of res) {
      size += chunk.length;
      if (size > maxBytes) return {reason:"too_large"};
      chunks.push(chunk);
    }
    return {body:Buffer.concat(chunks).toString("utf8"), robots:res.headers["x-robots-tag"]};
  } catch { return {reason:signal.aborted ? "timeout" : "network_error"}; }
}

function decode(text) {
  const entities = {amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:" "};
  return text.replace(/&(amp|lt|gt|quot|apos|nbsp|#\d{1,7}|#x[\da-f]{1,6});/gi, (_, code) => {
    if (!code.startsWith("#")) return entities[code.toLowerCase()];
    const n = Number(code.slice(1).replace(/^x/i,"0x"));
    return n <= 0x10ffff ? String.fromCodePoint(n) : "";
  });
}

export async function readArticleSitemap(hostname) {
  const unavailable = reason => ({available:false, urls:[], truncated:reason === "too_large", reason});
  const url = siteUrl(hostname, "https://" + hostname + "/sitemap.xml");
  if (!url) return unavailable("unsafe_url");
  const {body,reason} = await readPublic(url,true);
  if (reason) return unavailable(reason);
  const xml = body.replace(/<!--[^]*?(?:-->|$)/g, "");
  if (/<!DOCTYPE/i.test(xml) || !/<(?:[\w-]+:)?urlset\b[^>]*>/i.test(xml) ||
      !/<\/(?:[\w-]+:)?urlset\s*>/i.test(xml)) return unavailable("unsupported_sitemap");
  const urls = new Set();
  for (const entry of xml.matchAll(/<([\w-]+:)?url(?:\s[^<>]*)?>([^]*?)(<\/\1url\s*>|$)/gi)) {
    if (!entry[3]) return unavailable("invalid_sitemap");
    const loc = [...entry[2].matchAll(/<([\w-]+:)?loc\s*>(<!\[CDATA\[[^]*?\]\]>|[^<]*)<\/\1loc\s*>/gi)]
      .find(m => m[1] === entry[1]);
    if (!loc) continue;
    const raw = loc[2].trim();
    const href = siteUrl(hostname, raw.startsWith("<![CDATA[") && raw.endsWith("]]>") ? raw.slice(9,-3) : decode(raw));
    if (!href || urls.has(href)) continue;
    if (urls.size === 10000) return {available:true, urls:[...urls], truncated:true};
    urls.add(href);
  }
  return {available:true, urls:[...urls], truncated:false};
}

function attributes(tag) {
  const attrs = Object.create(null);
  for (const m of tag.matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g))
    attrs[m[1].toLowerCase()] ??= decode(m[2] ?? m[3] ?? m[4] ?? "").trim();
  return attrs;
}

const blocksIndex = value => /\b(?:noindex|none)\b/i.test(value ?? "");
export async function checkArticlePage(hostname, input) {
  const url = siteUrl(hostname,input);
  const page = {url:url ?? "", httpOk:false, title:null, canonical:null, indexable:false,
    language:null, alternates:[], hasHeading:false, hasDescription:false};
  if (!url) return {...page, reason:"unsafe_url"};
  const {body,robots,reason} = await readPublic(url,false);
  if (reason) return {...page,reason};
  page.httpOk = true;
  page.indexable = !blocksIndex(robots);
  const html = body.replace(/<!--[^]*?(?:-->|$)|<(script|style|template|noscript|textarea|iframe|svg)\b[^<>]*>[^]*?(?:<\/\1\s*>|$)/gi,"")
    .replace(/<title(?:\s[^<>]*)?>([^]*?)(<\/title\s*>|$)/gi, (_, text, end) => {
      if (end) page.title ??= decode(text).replace(/[\s\p{Cc}]+/gu," ").trim().slice(0,500) || null;
      return "";
    });
  const canonical = [];
  const alternates = [];
  let base;
  for (const m of html.matchAll(/<(html|base|meta|link|h1)\b((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const tag = m[1].toLowerCase();
    const a = attributes(m[2]);
    if (tag === "html" && language.test(a.lang ?? "")) page.language = a.lang;
    if (tag === "base" && a.href && base === undefined) base = siteUrl(hostname,a.href,url);
    if (tag === "h1") page.hasHeading = true;
    if (tag === "meta") {
      if (/^(?:robots|googlebot|bingbot)$/i.test(a.name) && blocksIndex(a.content)) page.indexable = false;
      if (/^description$/i.test(a.name) && a.content) page.hasDescription = true;
    }
    if (tag === "link") {
      const rel = (a.rel ?? "").toLowerCase().split(/\s+/);
      if (rel.includes("canonical")) canonical.push(a.href);
      if (rel.includes("alternate") && (a.hreflang === "x-default" || language.test(a.hreflang ?? "")))
        alternates.push(a);
    }
  }
  if (base === undefined) base = url;
  if (canonical.length === 1 && base) page.canonical = siteUrl(hostname,canonical[0],base);
  for (const a of alternates) {
    const href = base && siteUrl(hostname,a.href,base);
    if (href) page.alternates.push({language:a.hreflang,url:href});
  }
  return page;
}
