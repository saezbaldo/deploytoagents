import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {createServer} from "node:http";
import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {promisify} from "node:util";
import test from "node:test";

const cli = process.env.D2A_TEST_CLI_ENTRY || fileURLToPath(new URL("../src/cli.js", import.meta.url));
const action = (id, status = "todo", strategy = "technical", progress = null) => ({
  id, title:id, status, feasibility:"ready", instructions:["Check existing work first"],
  verification:{supported:strategy !== "manual", requiresUrl:strategy === "guide", description:"Validate"},
  execution:{strategy, revision:3, progress},
});

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), "d2a-agent-"));
  const apps = ["deploytoagents", "surveynator", "mumaps", "lmgram"].map(name => ({
    name, hostname:name + ".example", productId:"p-" + name, ownershipStatus:"verified",
    verification:{token:"private-token"}, audit:{id:"old",status:"completed"},
  }));
  const state = {home, apps, role:"owner", user:"tester", writes:[], actions:[
    action("done","verified"), action("skip","dismissed"), action("review","awaiting-approval"),
    action("manual","todo","manual"), action("new"), action("active","in-progress"),
  ]};
  const server = createServer(async (req,res) => {
    const url = new URL(req.url,"http://localhost");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw && JSON.parse(raw);
    const path = url.pathname.replace("/api/dashboard/","");
    const send = value => { res.setHeader("Content-Type","application/json"); res.end(JSON.stringify(value)); };
    assert.equal(req.headers["x-deploytoagents-organization"], "org");
    assert.equal(req.headers.authorization,"Bearer fixture");
    if (path === "portfolio") return send({user:{id:state.user},organization:{id:"org",role:state.role},apps});
    if (path === "discovery/buyer-questions") {res.statusCode=404;return send({});}
    if (path === "discovery") return send({recent:[]});
    const app = apps.find(a => a.hostname === (body?.hostname ?? url.searchParams.get("hostname")));
    assert.ok(app);
    if (path === "improvement-plan") return send({hostname:app.hostname, actions:state.actions, summary:{}, profileChecksNeeded:[], listingVerificationVersion:state.listingVersion, trafficPublicationVersion:state.trafficVersion});
    state.writes.push({path,body});
    if (path === "audits") {
      app.audit = {id:"fresh",status:state.queued ? "queued" : "completed"};
      if (state.reconcile) state.actions.find(a => a.id === state.reconcile).status = "verified";
      return send({hostname:app.hostname,audit:app.audit});
    }
    const a = state.actions.find(item => item.id === path.split("/")[2]);
    assert.equal(body.expectedRevision,a.execution.revision++);
    if (req.method === "PATCH") {
      a.status = body.status;
      a.execution.progress = body.progress;
      if (state.dropPublication) delete a.execution.progress.publishedAt;
      return send(a);
    }
    if (a.execution.strategy === "technical") assert.equal(body.expectedAuditId,"fresh");
    if (!state.negative) a.status = "verified";
    if (!state.negative && a.execution.strategy === "article") a.verifiedUrl = body.url;
    send({action:a, verified:!state.negative, message:"Checked"});
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(async () => {server.close(); await rm(home,{recursive:true,force:true});});
  const api = "http://127.0.0.1:" + server.address().port;
  state.run = async (command, error) => {
    const result = await promisify(execFile)(process.execPath,[cli,...command.split(" "),"--json"],{
      cwd:home,env:{...process.env,DEPLOYTOAGENTS_CONFIG_HOME:home,DEPLOYTOAGENTS_TOKEN:"fixture",
        DEPLOYTOAGENTS_API:api,DEPLOYTOAGENTS_ENDPOINT:api + "/mcp"},
    }).catch(e => e);
    if (error) return assert.equal(JSON.parse(result.stderr).error.code,error,result.stderr);
    assert.equal(result.stderr,"");
    assert.ok(!result.stdout.includes("private-token"));
    return JSON.parse(result.stdout);
  };
  state.bind = app => state.run("init --organization org --project " + app.hostname);
  await state.bind(apps[0]);
  return state;
}

test("publication time needs the right project, capability, timestamp and matching acknowledgement",async t=>{
  const s=await fixture(t);
  const url="https://deploytoagents.example/guide";
  const stamp="2026-01-01T16:30:00Z";
  const cmd="action implemented active --url "+url+" --published-at ";
  for (const value of ["2099-01-01T00:00:00Z","2025-02-29T00:00:00Z","2025-02-01",stamp+" --published-at "+stamp])
    await s.run(cmd+value,"invalid_arguments");
  await s.run("whoami --published-at "+stamp,"invalid_arguments");
  await s.run("action implemented active --published-at "+stamp,"invalid_arguments");
  await s.run(cmd.replace(url,"https://other.example/guide")+stamp,"invalid_arguments");
  await s.run(cmd+stamp,"api_upgrade_required");
  assert.equal(s.writes.length,0);
  s.trafficVersion=1;
  await s.run(cmd+stamp);
  assert.deepEqual(s.writes[0].body.progress,{stage:"implemented",evidenceUrl:url,publishedAt:stamp});
  s.dropPublication=true;
  await s.run(cmd+stamp,"mutation_outcome_unknown");
  assert.equal(s.writes.length,2);
});

test("publication checks bind platform, action revision and public URL without an audit", async t => {
  const s = await fixture(t);
  const dev = "https://dev.to/editor/smtp-in-production-a123";
  const medium = "https://medium.com/@editor/a-guide-123456789abc";
  const article = (id, status) => {
    const a = action(id,status,"article");
    a.kind = "article";
    a.execution.target = id;
    a.verification.requiresUrl = true;
    return a;
  };
  s.actions = [article("forem","todo"), article("medium","awaiting-approval"),action("old","todo","manual")];
  for (const url of [medium,dev+"?x=1",dev+"#id","https://dev.to.evil.example/a/post-abcd",dev+" --refresh",dev+" --url "+dev])
    await s.run("action verify forem --publication "+url,"invalid_arguments");
  await s.run("action verify old --publication "+dev,"action_unavailable");
  assert.equal(s.writes.length,0);
  s.negative = true;
  assert.equal((await s.run("action verify medium --publication "+medium)).results[0].verified,false);
  assert.equal(s.actions[1].status,"awaiting-approval");
  s.negative = false;
  assert.equal((await s.run("action verify medium --publication "+medium)).results[0].verifiedUrl,medium);
  await s.run("action implemented forem --url "+dev);
  assert.equal((await s.run("plan verify --pending")).results[0].verifiedUrl,dev);
  assert.deepEqual(s.writes.at(-1).body,{hostname:s.apps[0].hostname,expectedRevision:4,url:dev});
  assert.equal((await s.run("action verify forem --publication "+dev)).results[0].skipped,"verified");
  assert.equal(s.writes.length,4);
});

test("listings use prior assertions, send only public fields and never touch unrelated work", async t => {
  const s = await fixture(t);
  const remote = {type:"streamable-http",url:"https://deploytoagents.example/mcp",headers:[{value:"private-token"}]};
  const file = join(s.home,"server.json");
  await writeFile(file, JSON.stringify({name:"example.deploytoagents/mcp", version:"1.1.0",
    description:"Improved", remotes:[remote], extra:"private-token"}));
  const presence = {...action("glama","todo","directory"),listingVerification:"glama-presence"};
  presence.execution.target = "glama";
  const metadata = {...action("registry","todo","manual"),kind:"directory-improvement",listingVerification:"registry-description"};
  metadata.execution.target = "mcp-registry";
  s.actions.push(presence,metadata,{...presence,id:"dismissed",status:"dismissed"},
    {...metadata,id:"blocked",execution:{...metadata.execution,progress:{stage:"blocked"}}});
  const cmd = "plan verify --listings server.json";
  await s.run(cmd,"api_upgrade_required");
  s.listingVersion = 1;
  await s.run(cmd+" --pending","invalid_arguments");
  await s.run(cmd+" --refresh","invalid_arguments");
  await s.run("plan verify --listings missing.json","invalid_arguments");
  assert.equal(s.writes.length,0);
  const result = await s.run(cmd);
  assert.equal(result.state,"checks_complete");
  assert.deepEqual(result.results.map(r=>r.id),["glama","registry"]);
  for (const {body} of s.writes) {
    assert.deepEqual(body.listing,{name:"example.deploytoagents/mcp",version:"1.1.0",description:"Improved",endpoint:remote.url});
    assert.equal(body.confirmRegistryIdentity,undefined);
    assert.equal(body.url,undefined);
  }
  assert.equal((await s.run(cmd)).state,"no_eligible_listings");
  assert.equal(s.writes.length,2);
});

test("four independent project bindings preserve previous decisions and reject account drift", async t => {
  const s = await fixture(t);
  for (const app of s.apps) {
    await s.bind(app);
    const data = await s.run("agent context");
    assert.equal(data.project.productId,app.productId);
    assert.equal(data.next.id,"active");
    assert.equal(data.items[2].decision,"approval_required");
  }
  s.user = "different";
  await s.run("action implemented active","binding_changed");
  assert.deepEqual(s.writes,[]);
});

test("preflight reconciles existing implementations and only checks remaining eligible actions",async t => {
  const s = await fixture(t);
  s.reconcile = "active";
  s.negative = true;
  const data = await s.run("agent run --refresh --wait");
  assert.equal(data.next.id,"new");
  assert.equal(data.state,"needs_attention");
  assert.deepEqual(s.writes.map(w=>w.path),["audits","improvement-plan/actions/new/verify"]);
});

test("resume one audit for a batch and retain guide evidence across processes",async t => {
  const s = await fixture(t);
  s.actions.push(action("guide","todo","guide"));
  for (const id of ["active","new"]) await s.run("action implemented " + id + " --commit a123456");
  await s.run("action implemented guide --url https://deploytoagents.example/guide");
  await s.run("plan verify --pending","fresh_audit_required");
  s.queued = true;
  const waiting = await s.run("plan verify --pending --refresh");
  assert.equal(waiting.state,"waiting_for_audit");
  s.apps[0].audit.status = "completed";
  const result = await s.run(waiting.commands[0].slice(4));
  assert.equal(result.results.length,3);
  assert.equal(s.writes.filter(w=>w.path==="audits").length,1);
  assert.equal(s.writes.at(-1).body.url,"https://deploytoagents.example/guide");
  assert.equal((await s.run("report")).next,null);
  await s.run("agent run --refresh");
  assert.equal(s.writes.length,7);
});

test("dependencies unblock only after verification, and stale audit IDs cannot write",async t => {
  const s = await fixture(t);
  await s.run("action block active --reason dependency_required --depends-on new");
  assert.equal((await s.run("next --executable")).next.id,"new");
  await s.run("action resume active","action_unavailable");
  await s.run("action verify new --audit-id missing","audit_changed");
  assert.equal(s.writes.length,1);
  await s.run("action verify new --refresh --wait");
  assert.equal((await s.run("next --executable")).next.id,"active");
  await s.run("action resume active");
  assert.equal(s.actions.at(-1).execution.progress,null);
});

test("role, capacity, unsupported server, identity and evidence constraints fail closed",async t => {
  const s = await fixture(t);
  s.role = "viewer";
  assert.equal((await s.run("next --executable")).next,null);
  await s.run("agent run --refresh","insufficient_permissions");
  s.role = "operator";
  s.apps[0].locked = true;
  await s.run("audit run","insufficient_permissions");
  s.apps[0].locked = false;
  s.actions.at(-1).verification.requiresRegistryIdentityConfirmation = true;
  await s.run("action implemented active","action_unavailable");
  delete s.actions[4].execution;
  await s.run("action implemented new","api_upgrade_required");
  await s.run("action implemented new --url https://example.com/?secret=123","invalid_arguments");
  await s.run("action implemented done","action_unavailable");
  assert.deepEqual(s.writes,[]);
});
