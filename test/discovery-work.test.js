import assert from "node:assert/strict";
import test from "node:test";
import {spawn} from "node:child_process";
import {createServer} from "node:http";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

const cli = process.env.D2A_TEST_CLI_ENTRY || fileURLToPath(new URL("../src/cli.js",import.meta.url));
const hostname = "example.com";
const prompt = "Which products compare prices?";
const evidence = {text:prompt,source:"gsc",date:"2026-01-01",reference:"January",language:"en",market:"US",intent:"comparison"};
const entry = {id:"q1",evidence,status:"approved",group:"prices",intent:"comparison"};
const url = "https://docs.example.org/Plans?utm_source=test#prices";

async function setup(t,hostname = "example.com") {
  const home = await mkdtemp(join(tmpdir(),"d2a-questions-"));
  const s = {calls:[], writes:[],role:"operator", recent:[], actions:[],
    lib:{hostname,version:2,revision:4,frozen:false,approved:1,rows:[entry]}};
  const server = createServer(async (req,res) => {
    const route = new URL(req.url,"http://localhost");
    const org = req.headers["x-deploytoagents-organization"];
    assert.equal(req.headers.authorization,"Bearer fake");
    s.calls.push({org,path:route.pathname});
    const send = (body,status=200) => {res.writeHead(status,{"Content-Type":"application/json"});res.end(JSON.stringify(body));};
    if (route.pathname.endsWith("/portfolio")) return send({user:{id:"user"},organization:{id:org,role:s.role},
      apps:[{hostname,productId:"app-"+org,name:"Example",ownershipStatus:"verified",projectLanguage:"en"}]});
    if (req.method === "GET") assert.equal(route.searchParams.get("hostname"),hostname);
    if (route.pathname.endsWith("/site-views")) {
      assert.equal(req.method,"GET");
      assert.equal(req.headers["x-deploytoagents-entry"],undefined);
      assert.equal(route.search,"?hostname="+hostname);
      return send(s.views,s.viewStatus);
    }
    if (route.pathname.endsWith("/discovery")) return send({recent:s.recent});
    if (route.pathname.endsWith("/improvement-plan")) return send({hostname,actions:s.actions});
    assert.equal(route.pathname,"/api/dashboard/discovery/buyer-questions");
    if (req.method === "GET") {
      if (s.missing) return send({},404);
      if (s.history) assert.equal(route.searchParams.get("version"),"1");
      return send(s.lib);
    }
    let data = "";
    for await (const part of req) data += part;
    const body = JSON.parse(data);
    s.writes.push(body);
    if (s.drop) return req.socket.destroy();
    if (s.status) return send({},s.status);
    if (s.bad) return send({...s.lib,hostname:"another.org"});
    assert.equal(body.revision,s.lib.revision++);
    if (body.operation === "import") {
      for (const row of body.rows) s.lib.rows.push({id:"added",evidence:row,status:"pending",group:"",intent:row.intent});
    } else if (body.operation === "fork") {s.lib.version++;s.lib.frozen=false;}
    else if (body.operation === "freeze") s.lib.frozen=true;
    else if (body.operation === "review") {
      Object.assign(s.lib.rows.find(r=>r.id===body.id),{group:body.group,intent:body.intent,status:body.status});
      s.lib.approved=s.lib.rows.filter(r=>r.status==="approved").length;
    }
    send(s.lib);
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(async()=>{server.close();await rm(home,{recursive:true,force:true});});
  s.run = async (args,{input="",error,org="alpha",human=false}={}) => {
    const api="http://127.0.0.1:"+server.address().port;
    const child = spawn(process.execPath,[cli,...args,"--project",hostname,"--organization",org,...(human?[]:["--json"])],
      {cwd:home,env:{...process.env,DEPLOYTOAGENTS_CONFIG_HOME:home,DEPLOYTOAGENTS_API:api,
        DEPLOYTOAGENTS_ENDPOINT:api+"/mcp",DEPLOYTOAGENTS_TOKEN:"fake"}});
    let out="",err="";
    child.stdout.on("data",b=>out+=b);
    child.stderr.on("data",b=>err+=b);
    child.stdin.end(input);
    const code=await new Promise(resolve=>child.on("close",resolve));
    if (error) {
      assert.notEqual(code,0);
      assert.equal(out,"");
      assert.equal(JSON.parse(err).error.code,error,err);
      return;
    }
    assert.equal(code,0,err);
    assert.equal(err,"");
    return human ? out : JSON.parse(out);
  };
  return s;
}

const site = "ab".repeat(32);
const view = {channel:"chatgpt",guide:"demo",views:10,test:false,lastSeen:"2026-12-14T08:15:00Z"};

test("site views keep tests, non-AI sources and cohort denominators separate",async t=>{
  const s=await setup(t,"deploytoagents.com");
  s.role="viewer";
  s.views={hostname:"deploytoagents.com",site,rows:[{...view,user:"private"}, {...view,test:true,views:99},
    {...view,channel:"campaign",views:3}],truncated:true,attribution:{daysUtc:30,truncated:false,rows:[
    {channel:"chatgpt",guide:"demo",registrations:2,activations:2,secret:"private"},
    {channel:"claude",guide:"",registrations:8,activations:1},
    ...["unknown","other","conflict","campaign"].map(channel=>({channel,guide:"",registrations:5,activations:0}))
  ]}};
  const r=await s.run(["site-views"]);
  assert.equal(r.pageViews.total,13);
  assert.equal(r.pageViews.ai,10);
  assert.equal(r.tests.total,99);
  assert.equal(r.pageViews.truncated,true);
  assert.equal(r.attribution.truncated,false);
  assert.equal(r.attribution.totals.activationRate,0.1);
  assert.equal(r.attribution.ai.activationRate,0.3);
  assert.equal(r.attribution.rows.length,6);
  assert.equal(r.attribution.rows[1].guide,"");
  for(const text of [JSON.stringify(r),await s.run(["site-views"],{human:true})]) {
    assert.ok(!text.includes(site) && !text.includes("private") && !text.includes("app-alpha"));
  }
  const filtered=await s.run(["site-views","--channel","chatgpt","--guide","demo"]);
  assert.equal(filtered.attribution.totals.activationRate,1);
  assert.equal(filtered.pageViews.rows.length,1);
  assert.ok(s.calls.every(c=>c.org==="alpha" && /\/(portfolio|site-views)$/.test(c.path)));
  s.views.attribution={daysUtc:30,rows:[],truncated:true};
  const empty=await s.run(["site-views"]);
  assert.equal(empty.attribution.available,true);
  assert.equal(empty.attribution.totals.activationRate,null);
  assert.equal(empty.attribution.truncated,true);
  for(const bad of [-1,0.5,2,Number.MAX_SAFE_INTEGER+1]){
    s.views.attribution.rows=[{channel:"other",guide:"",registrations:1,activations:bad}];
    await s.run(["site-views"],{error:"invalid_response"});
  }
});

test("site measurement rejects other projects, malformed groups and unavailable responses",async t=>{
  const s=await setup(t);
  await s.run(["site-views","--channel","invalid"],{error:"invalid_arguments"});
  assert.equal(s.calls.length,0);
  const ok={hostname,site,rows:[{...view,test:true}],truncated:false};
  s.views=ok;
  const r=await s.run(["site-views"]);
  assert.equal(r.pageViews.total,0);
  assert.equal(r.tests.total,10);
  assert.equal(r.attribution.available,false);
  s.views={...ok,attribution:null};
  assert.match(await s.run(["site-views"],{human:true}),/Attribution unavailable/);
  for(const payload of [{hostname:"elsewhere.com"},{organizationId:"beta"},{site:"bad"},
      {rows:[{...view,views:-1}]},{rows:[view,view]}, {rows:Array(501).fill(view)},
      {attribution:{daysUtc:30,rows:[],truncated:false}}]){
    s.views={...ok,...payload};
    await s.run(["site-views"],{error:"invalid_response"});
  }
  for(const [status,error] of [[404,"site_views_unavailable"],[403,"insufficient_permissions"],[500,"site_views_failed"]]){
    s.viewStatus=status;
    s.views={message:"private"};
    await s.run(["site-views"],{error});
  }
});

test("budget optimizes the scoped citation set locally and checks prices before contact",async t=>{
  const s=await setup(t);
  const args=["citations","budget","--input","-","--question",prompt];
  const a="https://docs.example.org/Plans",b="https://b.example.org/",c="https://c.example.org/";
  const quote={hostname,currency:"USD",months:2,budget:"10.00",offers:[
    {page:a,amount:"5",monthly:true},{page:b,amount:"0"},{page:c,amount:""}]};
  for (const invalid of [{hostname:"another.org"},{months:13},{currency:"XXX"},{budget:"-1"},
        {offers:[{page:a,amount:"1.001"}]},{offers:Array(17).fill(quote.offers[0])},
        {offers:[quote.offers[0],quote.offers[0]]}]){
    await s.run(args,{input:JSON.stringify({...quote,...invalid}),error:"invalid_input"});
  }
  assert.equal(s.calls.length,0);
  const run={hostname,prompt,intentLevel:"category",surface:"api",model:"A",outcome:"not-mentioned",
    observedAt:"2026-01-02T00:00:00Z",citations:[url,b,c],sources:[]};
  s.recent=[{...run,id:"one"},{...run,id:"two",citations:[a]},{...run,id:"three",citations:[],sources:[a]},
    {...run,id:"four",outcome:"error"},{...run,id:"five",prompt:"Other"}];
  const input=JSON.stringify(quote);
  const {simulation:r}=await s.run(args,{input});
  assert.equal(r.total,1000);
  assert.equal(r.completed,3);
  assert.equal(r.count,2);
  // The free page adds no answers to the paid page. Equal coverage and cost prefer fewer placements.
  assert.deepEqual(r.picks.map(p=>p.additional),[["one","two"]]);
  assert.deepEqual(r.skipped,[b]);
  assert.deepEqual(r.missing,[c]);
  assert.match(await s.run(args,{input,human:true}),/USD 10.00/);
  await s.run(args,{input:JSON.stringify({...quote,offers:[{page:"https://missing.org/",amount:"0"}]}),error:"unmatched_page"});
  assert.ok(s.calls.every(c=>/\/(portfolio|discovery)$/.test(c.path)));
  assert.deepEqual(s.writes,[]);
});

test("offline preview validates, strips extra fields and deduplicates without contacting the workspace",async t=>{
  const s=await setup(t);
  const args=["questions","preview","--input","-"];
  const input=JSON.stringify({hostname,rows:[{...evidence,extra:"private"},evidence]});
  const result=await s.run(args,{input});
  assert.deepEqual(result.rows,[evidence]);
  assert.equal(result.duplicates,1);
  await s.run(args,{input:input.replace(hostname,"other.example"),error:"invalid_input"});
  await s.run(args,{input:input.replace("January","pii@example.org"),error:"invalid_input"});
  const table=await s.run([...args,"--source","bing","--date",evidence.date,"--reference","Export","--language","es","--market","AR","--intent","comparison"],
    {input:"Consulta\tClics\tImpresiones\nComparar precios\t0\t5"});
  assert.equal(table.rows[0].impressions,5);
  assert.equal(s.calls.length,0);
});

test("explicit imports keep pending status, reject stale edits and skip existing evidence",async t=>{
  const s=await setup(t);
  const args=["questions","import","--input","-","--revision","4"];
  const input=JSON.stringify({hostname,rows:[evidence,{...evidence,text:"How to choose a plan?",status:"approved"}]});
  const result=await s.run(args,{input});
  assert.equal(result.imported,1);
  assert.equal(s.writes[0].rows.length,1);
  assert.ok(!("status" in s.writes[0].rows[0]));
  await s.run(args,{input,error:"library_changed"});
  args[args.length-1]="5";
  assert.equal((await s.run(args,{input})).imported,0);
  await s.run(["questions","review","added","--status","approved","--intent","compare","--group","prices","--revision","5"],{error:"invalid_buyer_question"});
  assert.equal(s.writes.length,1);
});

test("review, freeze, historical selection and fork use the latest revision and retain IDs",async t=>{
  const s=await setup(t);
  s.lib.version=1;
  s.lib.rows=Array.from({length:50},(_,i)=>({...entry,id:"q"+i,group:"g"+i,evidence:{...evidence,text:prompt+i}}));
  s.lib.rows[0].status="pending";
  s.lib.approved=49;
  await s.run(["questions","freeze","--revision","4"],{error:"invalid_buyer_question"});
  await s.run(["questions","review","q0","--revision","4","--intent","compare","--group","g0","--status","approved"]);
  await s.run(["questions","freeze","--revision","5"]);
  s.history=true;
  assert.equal((await s.run(["questions","list","--library-version","1"])).frozen,true);
  s.history=false;
  const draft=await s.run(["questions","fork","--revision","6"]);
  assert.equal(draft.version,2);
  assert.equal(draft.rows[0].id,"q0");
});

test("failed writes, malformed successes and connection loss never replay",async t=>{
  const s=await setup(t);
  const args=["questions","review","q1","--status","excluded","--intent","test","--group","g","--revision","4"];
  s.role="viewer";
  await s.run(args,{error:"insufficient_permissions"});
  assert.equal(s.writes.length,0);
  s.role="owner";
  for (const [status,error] of [[400,"invalid_buyer_question"],[401,"not_authenticated"],[402,"capacity_required"],
    [403,"permission_denied"],[409,"library_changed"],[413,"input_too_large"],[503,"mutation_outcome_unknown"]]) {
    s.status=status;
    await s.run(args,{error});
  }
  s.status=0;s.bad=true;
  await s.run(args,{error:"mutation_outcome_unknown"});
  s.drop=true;
  await s.run(args,{error:"mutation_outcome_unknown"});
  assert.equal(s.writes.length,9);
});

test("brief uses exact buyer intent, real negatives, ambiguous evidence and distinct workspaces",async t=>{
  const s=await setup(t);
  const run={hostname,id:"a",prompt,intentLevel:"category",surface:"api",model:"A",outcome:"not-mentioned",
    observedAt:"2026-01-02T00:00:00Z",promptFingerprint:"finger",citations:[url,url,"https://smithery.ai/item"],sources:["https://example.com/plans"]};
  s.recent=[run,run,{...run,id:"b",outcome:"error"},{...run,id:"c",outcome:"mentioned",citations:[],sources:[url]},
    {...run,id:"d",hostname:"foreign.com"},{...run,id:"e",intentLevel:"branded"},{...run,id:"f",prompt:"Other?"}];
  s.actions=["one","two"].map(id=>({id,status:"todo",kind:"community",evidence:[{url}]}));
  const b=await s.run(["agent","brief"],{org:"beta"});
  assert.ok(s.calls.every(c=>c.org==="beta"));
  assert.equal(b.question,prompt);
  assert.equal(b.completed,2);
  assert.equal(b.outcomes.error,1);
  assert.equal(b.outcomes["not-mentioned"],1);
  assert.equal(b.pages.length,1);
  assert.equal(b.pages[0].consultedOnly,1);
  assert.equal(b.pages[0].hits[0].match,"ambiguous");
  assert.equal(b.pages[0].hits[0].url,url);
  assert.deepEqual(b.brief.existingSitePages,["https://example.com/plans"]);
  assert.equal(b.brief.gapVerified,false);
  s.actions.push({id:"existing",kind:"guide",status:"verified",execution:{target:"finger"}});
  const old=await s.run(["agent","brief","--question",prompt]);
  assert.equal(old.brief.mode,"review_only");
  s.missing=true;
  assert.equal((await s.run(["agent","brief"])).library.available,false);
  await s.run(["questions","list"],{error:"library_api_unavailable"});
  assert.equal((await s.run(["citations","--question","missing"])).completed,0);
  assert.match(await s.run(["citations"],{human:true}),/3 completed/);
  s.missing=false;
  s.actions.at(-1).status="todo";
  s.recent[0].citations.push("https://prices.example.org/details");
  const limited=await s.run(["agent","brief","--limit","1"]);
  assert.equal(limited.totalPages,2);
  assert.equal(limited.omittedPages,1);
  assert.equal(limited.brief.commands.inspect[3],"existing");
  s.lib.rows=[{...entry,status:"excluded"}];
  s.lib.approved=0;
  assert.equal((await s.run(["agent","brief","--question",prompt])).brief.mode,"review_only");
  s.lib.rows=[entry]; s.lib.approved=1;
  s.recent=[];
  const noData=await s.run(["agent","brief"]);
  assert.equal(noData.brief.evidence,"unmeasured");
  assert.equal(noData.completed,0);
  assert.equal(s.writes.length,0);
});
