import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { credentialOriginMatches, isDirectoryCheck, listingChecksAvailable, listingRecheckMarker, nextImprovementAction, renderImprovementResult } from "../src/improvement-plan.js";

// Release checks can exercise an unpacked local npm tarball instead of the checkout.
const cli = process.env.D2A_TEST_CLI_ENTRY || fileURLToPath(new URL("../src/cli.js", import.meta.url));
const action = {
  id: "action_123", kind: "directory", title: "Improve the existing directory listing",
  reason: "This directory appeared in two retained model responses.", priority: "high", priorityScore: 78,
  effort: "About 10 minutes", status: "todo", feasibility: "ready",
  instructions: ["Inspect the current listing.", "Ask the owner to approve changes."],
  evidence: [{ url: "https://directory.example.com/listing", label: "Observed listing" }],
  destinationUrl: "https://directory.example.com/listing", executionUrl: null,
  agentPrompt: "Prepare supported changes. Ask for approval before publishing.",
  verification: { supported: true, requiresUrl: false, description: "Check the retained directory listing." },
  measurementStatus: "not-measured",
};
const plan = {
  hostname: "example.com", productName: "Example", generatedAt: "2026-11-13T12:00:00Z",
  actions: [action], references: [{ url: "https://competitor.example.org", label: "Reference", reason: "Not an editable destination." }],
  summary: { open: 1, inProgress: 0, verified: 0, dismissed: 0 },
};

test("unknown directory freshness is not an empty recheck list or a confirmed recheck", () => {
  const registry = { ...action, kind: "technical", status: "verified", verifiedUrl: "https://registry.modelcontextprotocol.io/v0.1/servers?search=com.example%2Fserver" };
  const article = { ...action, id: "article", kind: "article", status: "verified", verifiedUrl: "https://example.com/article" };
  assert.equal(isDirectoryCheck(registry), true);
  assert.equal(isDirectoryCheck({ ...registry, verifiedUrl: null, verification: { requiresRegistryIdentityConfirmation: true } }), true);
  assert.equal(isDirectoryCheck(article), false);
  for (const checks of [undefined, null, {}, [null], [{actionId:"bad/id",label:"Registry"}]]) {
    const snapshot = { ...plan, actions:[registry, article], profileChecksNeeded: checks, summary:{...plan.summary, verified:2} };
    assert.equal(listingChecksAvailable(snapshot), false);
    const text = renderImprovementResult("plan", [], snapshot, {api:"https://example.com",project:"example.com"});
    assert.match(text, /Directory recheck information is unavailable/);
    assert.match(text, /\[Last checked · freshness unknown\].*Improve the existing directory listing/);
    assert.doesNotMatch(text, /recheck needed/);
    const status = renderImprovementResult("status", [], snapshot, {api:"https://example.com",project:"example.com"});
    assert.match(status, /Directory recheck information is unavailable/);
  }
  const current = { ...plan, actions:[registry], profileChecksNeeded:[], summary:{...plan.summary,verified:1} };
  assert.equal(listingChecksAvailable(current), true);
  assert.doesNotMatch(renderImprovementResult("plan", [], current, {api:"https://example.com",project:"example.com"}), /freshness unknown|recheck information is unavailable/i);
});

async function run(args, api, { stdin = "", env = {}, withoutToken = false, timeoutMs = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const childEnv = { ...process.env, OPENAI_API_KEY: undefined, XAI_API_KEY: undefined,
      DEPLOYTOAGENTS_TOKEN: "test-only-token", DEPLOYTOAGENTS_ENDPOINT: `${api}/mcp`, ...env };
    if (withoutToken) delete childEnv.DEPLOYTOAGENTS_TOKEN;
    const child = spawn(process.execPath, [cli, ...args, "--api", api], {
      env: childEnv, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
    });
    const timer = timeoutMs ? setTimeout(() => child.kill(), timeoutMs) : null;
    child.stdin.end(stdin);
    let stdout = "", stderr = "";
    child.stdout.setEncoding("utf8").on("data", (part) => { stdout += part; });
    child.stderr.setEncoding("utf8").on("data", (part) => { stderr += part; });
    child.once("error", (error) => { if (timer) clearTimeout(timer); reject(error); });
    child.once("exit", (code) => { if (timer) clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

async function storedCredentials(t, api, overrides = {}) {
  const directory = await mkdtemp(join(tmpdir(), "d2a-cli-fixture-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
  const value = JSON.stringify({ api, idToken: `fixture.${payload}.fixture`, ...overrides });
  let protectedValue = value;
  if (process.platform === "win32") {
    const script = "Add-Type -AssemblyName System.Security;$text=[Console]::In.ReadToEnd();$bytes=[Text.Encoding]::UTF8.GetBytes($text);$result=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Convert]::ToBase64String($result)";
    const result = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], { input: value, encoding: "utf8", windowsHide: true });
    assert.equal(result.status, 0, "Could not protect synthetic fixture credentials");
    protectedValue = result.stdout.trim();
  }
  await writeFile(join(directory, process.platform === "win32" ? "credentials.dpapi" : "credentials.json"), protectedValue, { mode: 0o600 });
  return directory;
}

async function mockApi(t, handler = () => ({ body: plan }), organizations = [{ id: "org-test", slug: "personal-test" }]) {
  const requests = [];
  const identityRequests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = Buffer.concat(chunks).toString("utf8");
    const request = { method: req.method, url: req.url, headers: req.headers, body: input ? JSON.parse(input) : undefined };
    if (request.url === "/api/auth/me") {
      identityRequests.push(request);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ user: { id: "user-test" }, organizations }));
      return;
    }
    requests.push(request);
    try {
      const result = await handler(request);
      if (result.delayMs) await new Promise((resolve) => setTimeout(resolve, result.delayMs));
      if (result.disconnect) { res.destroy(); return; }
      res.writeHead(result.status ?? 200, { "Content-Type": "application/json", ...result.headers });
      res.end(result.body === undefined ? "" : JSON.stringify(result.body));
    } catch (error) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: error.message }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  return { api: `http://127.0.0.1:${server.address().port}`, requests, identityRequests };
}

test("server error diagnostics do not echo the current synthetic bearer token", async (t) => {
  const marker = "fixture-bearer-sensitive-token-193";
  const { api } = await mockApi(t, () => ({ status: 403, body: { message: `Access rejected for ${marker}` } }));
  for (const extra of [[], ["--json"]]) {
    const result = await run(["plan", "--project", "example.com", "--organization", "personal-test", ...extra], api,
      { env: { DEPLOYTOAGENTS_TOKEN: marker, OPENAI_API_KEY: undefined, XAI_API_KEY: undefined } });
    assert.equal(result.code, 1);
    assert.equal((result.stdout + result.stderr).includes(marker), false, "Credential must not appear in CLI output");
    const error = JSON.parse(result.stderr).error;
    assert.equal(error.code, "remote_error");
    assert.match(error.message, /Access rejected/);
  }
});

test("refresh errors redact a stored synthetic refresh token without suppressing the useful diagnosis", async (t) => {
  const marker = "fixture-refresh-sensitive-token-884";
  const { api } = await mockApi(t, () => ({ status: 400, body: { error_description: `Refresh rejected: ${marker}` } }));
  const directory = await storedCredentials(t, api, { idToken: "expired.fixture", refreshToken: marker, clientId: "fixture-client" });
  const result = await run(["plan", "--project", "example.com", "--organization", "personal-test"], api,
    { withoutToken: true, env: { DEPLOYTOAGENTS_CONFIG_HOME: directory, OPENAI_API_KEY: undefined, XAI_API_KEY: undefined } });
  assert.equal(result.code, 1);
  assert.equal((result.stdout + result.stderr).includes(marker), false, "Credential must not appear in CLI output");
  assert.match(JSON.parse(result.stderr).error.message, /Refresh rejected/);
});

test("untrusted error shapes redact common token patterns and do not follow redirects", async (t) => {
  const fakeKey = "sk-proj-fixture-credential-91833";
  const { api } = await mockApi(t, (request) => request.url.includes("redirect")
    ? { status: 302, headers: { Location: `https://example.invalid/?token=${fakeKey}` }, body: {} }
    : { status: 500, body: { error: { message: `Try again. api_key=${fakeKey}` } } });
  const result = await run(["action", "show", "action_123", "--project", "example.com", "--organization", "personal-test", "--json"], api,
    { env: { OPENAI_API_KEY: undefined, XAI_API_KEY: undefined } });
  assert.equal(result.code, 1);
  assert.equal((result.stdout + result.stderr).includes(fakeKey), false, "A credential-like value must not appear in CLI errors");
  assert.match(JSON.parse(result.stderr).error.message, /Try again/);
  const redirect = await run(["action", "show", "redirect", "--project", "example.com", "--organization", "personal-test", "--json"], api,
    { env: { OPENAI_API_KEY: undefined, XAI_API_KEY: undefined } });
  assert.equal(redirect.code, 1);
  assert.equal((redirect.stdout + redirect.stderr).includes(fakeKey), false, "Redirect location must not appear in CLI output");
});

test("failed OAuth exchange redacts synthetic code, verifier and state reflected by the server", async (t) => {
  const observed = [];
  const { api } = await mockApi(t, (request) => {
    if (request.url === "/api/auth/config") return { body: { enabled: true, cliClientId: "synthetic-client" } };
    assert.equal(request.url, "/api/auth/cli/token");
    const { code, codeVerifier } = request.body;
    assert.ok(code?.startsWith("fixture-code-"));
    assert.ok(codeVerifier);
    const state = code.slice("fixture-code-".length);
    observed.push(code, codeVerifier, state);
    return { status: 400, body: { error_description: `Synthetic exchange failed: ${code} ${codeVerifier} ${state}` } };
  });
  const preload = new URL("./fixtures/oauth-browser.mjs", import.meta.url).href;
  const result = await run(["login", "--json"], api, { withoutToken: true, timeoutMs: 15_000, env: {
    NODE_OPTIONS: `--import=${preload}`, OPENAI_API_KEY: undefined, XAI_API_KEY: undefined,
    D2A_FIXTURE_OAUTH_DENIAL: undefined,
  } });
  assert.equal(result.code, 1, "Synthetic exchange should fail with a sanitized diagnostic");
  assert.equal(observed.length, 3, "Synthetic exchange must reach the local fake server");
  for (const secret of observed) assert.equal((result.stdout + result.stderr).includes(secret), false, "OAuth secret must not appear in output");
  assert.match(JSON.parse(result.stderr).error.message, /Synthetic exchange failed/);
});

test("OAuth denial does not echo untrusted callback error or code", async (t) => {
  const { api, requests } = await mockApi(t, (request) => {
    assert.equal(request.url, "/api/auth/config");
    return { body: { enabled: true, cliClientId: "synthetic-client" } };
  });
  const preload = new URL("./fixtures/oauth-browser.mjs", import.meta.url).href;
  const result = await run(["login", "--json"], api, { withoutToken: true, timeoutMs: 15_000, env: {
    NODE_OPTIONS: `--import=${preload}`, OPENAI_API_KEY: undefined, XAI_API_KEY: undefined,
    D2A_FIXTURE_OAUTH_DENIAL: "1",
  } });
  assert.equal(result.code, 3, "Synthetic denial should fail without entering the token exchange");
  assert.equal(requests.length, 1);
  assert.equal((result.stdout + result.stderr).includes("fixture-denial-"), false);
  assert.equal((result.stdout + result.stderr).includes("fixture-code-"), false);
  assert.equal(JSON.parse(result.stderr).error.code, "login_denied");
});

test("plan reads the shared API, normalizes explicit project, preserves JSON and workspace", async (t) => {
  const { api, requests } = await mockApi(t);
  const result = await run(["plan", "--project", "https://WWW.Example.com/", "--organization", "personal-test", "--json"], api);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), plan);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/dashboard/improvement-plan?hostname=example.com");
  assert.equal(requests[0].headers["x-deploytoagents-organization"], "personal-test");
  assert.equal(requests[0].headers.authorization, "Bearer test-only-token");
  assert.doesNotMatch(result.stdout + result.stderr, /test-only-token/);
});

test("human-readable CLI output keeps the selected workspace in dashboard links", async (t) => {
  const { api, requests } = await mockApi(t, () => ({ body: plan }));
  const result = await run(["action", "show", action.id, "--project", "example.com", "--organization", "personal-test"], api);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(requests[0].headers["x-deploytoagents-organization"], "personal-test");
  const match = result.stdout.match(/Dashboard: (\S+)/);
  assert.ok(match, "Expected a dashboard link");
  const link = new URL(match[1]);
  assert.equal(link.searchParams.get("workspace"), "personal-test");
  assert.equal(link.searchParams.get("project"), "example.com");
  assert.equal(link.searchParams.get("action"), action.id);
});

test("new plan and status commands are readable by default without changing legacy JSON output", async (t) => {
  const { api } = await mockApi(t);
  const result = await run(["plan", "--project", "example.com"], api);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Example — improvement plan/);
  assert.match(result.stdout, /1 open \| 0 in progress/);
  assert.match(result.stdout, /reference material, not publication tasks/);
  assert.match(result.stdout, /d2a action show action_123 --project example.com/);
  assert.doesNotMatch(result.stdout, /priorityScore|"actions"/);
  const status = await run(["status", "--project", "example.com", "--json"], api);
  assert.deepEqual(JSON.parse(status.stdout), plan);
});

test("next resumes active work, otherwise follows server order and never re-ranks", async (t) => {
  const started = { ...action, id: "active", priority: "low", priorityScore: 10, status: "in-progress" };
  const data = { ...plan, actions: [action, started] };
  const { api, requests } = await mockApi(t, () => ({ body: data }));
  const result = await run(["next", "--project", "example.com", "--json"], api);
  assert.deepEqual(JSON.parse(result.stdout), started);
  assert.equal(requests.length, 1);
  assert.equal(nextImprovementAction(plan), action);
  const waiting = { ...action, id: "review", status: "awaiting-approval" };
  assert.equal(nextImprovementAction({ actions: [action, waiting, started] }), waiting);
  assert.equal(nextImprovementAction({ actions: [{ ...action, status: "verified" }, { ...action, status: "dismissed" }] }), null);
});

test("next reports read-only access in human output without changing the JSON action contract", async (t) => {
  const readOnlyPlan = { ...plan, readOnly: true };
  const { api, requests } = await mockApi(t, () => ({ body: readOnlyPlan }), [
    { id: "org-a", slug: "workspace-a" }, { id: "org-b", slug: "workspace-b" },
  ]);
  const human = await run(["next", "--project", "example.com", "--organization", "org-a"], api);
  assert.equal(human.code, 0, human.stderr);
  assert.match(human.stdout, /Read-only project: you can review this action/);
  assert.match(human.stdout, /owner, admin or operator with access must make changes/);
  assert.match(human.stdout, /workspace=org-a/);
  const json = await run(["next", "--project", "example.com", "--organization", "org-a", "--json"], api);
  assert.equal(json.code, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), action);
  assert.equal(requests.length, 2);
  assert.ok(requests.every(request => request.method === "GET" && request.headers["x-deploytoagents-organization"] === "org-a"));
});

test("stored credentials cannot follow an API override to a different origin", () => {
  assert.equal(credentialOriginMatches({ api: "https://deploytoagents.com", idToken: "not-a-real-token" }, "https://other.example"), false);
  assert.equal(credentialOriginMatches({ api: "https://deploytoagents.com" }, "https://deploytoagents.com"), true);
  assert.equal(credentialOriginMatches({}, "https://other.example"), false);
  assert.equal(credentialOriginMatches({}, "https://deploytoagents.com"), true);
  assert.equal(credentialOriginMatches({ environment: true }, "http://127.0.0.1:3000"), true);
  assert.equal(credentialOriginMatches({ api: "not a URL" }, "https://deploytoagents.com"), false);
});

test("all authenticated CLI paths reject a stored credential from another origin before network access", async (t) => {
  const target = await mockApi(t);
  const credentials = await storedCredentials(t, "https://deploytoagents.com");
  for (const args of [
    ["whoami"], ["portfolio", "--organization", "org-test"], ["discovery", "--organization", "org-test"],
    ["discovery-record", "--organization", "org-test", "--input", "-"],
    ["next", "--project", "example.com", "--organization", "org-test"], ["capabilities"],
  ]) {
    const result = await run(args, target.api, { stdin: "{}", withoutToken: true, env: { DEPLOYTOAGENTS_CONFIG_HOME: credentials } });
    assert.equal(result.code, 3, JSON.stringify({ args, stderr: result.stderr }));
    assert.equal(JSON.parse(result.stderr).error.code, "credential_origin_mismatch");
  }
  assert.equal(target.requests.length + target.identityRequests.length, 0);
});

test("MCP endpoint override cannot receive a token stored for a different API origin", async (t) => {
  const api = await mockApi(t), other = await mockApi(t);
  const credentials = await storedCredentials(t, api.api);
  const result = await run(["capabilities", "--endpoint", `${other.api}/mcp`], api.api,
    { withoutToken: true, env: { DEPLOYTOAGENTS_CONFIG_HOME: credentials } });
  assert.equal(result.code, 3, result.stderr);
  assert.equal(JSON.parse(result.stderr).error.code, "credential_origin_mismatch");
  assert.equal(other.requests.length + other.identityRequests.length, 0);
});

test("authenticated API and MCP calls do not follow redirects to another origin", async (t) => {
  const destination = await mockApi(t);
  const redirect = await mockApi(t, () => ({ status: 302, headers: { Location: `${destination.api}/redirected` }, body: {} }));
  const portfolioResult = await run(["portfolio", "--organization", "org-test"], redirect.api);
  assert.notEqual(portfolioResult.code, 0);
  const mcpResult = await run(["capabilities"], redirect.api);
  assert.notEqual(mcpResult.code, 0);
  assert.equal(destination.requests.length + destination.identityRequests.length, 0);
});

test("workspace-scoped commands reject ambiguous accounts before reaching project endpoints", async (t) => {
  const scoped = await mockApi(t, () => ({ body: plan }), [{ id: "org-a" }, { id: "org-b" }]);
  for (const args of [["portfolio"], ["discovery"], ["discovery-record", "--input", "-"], ["plan", "--project", "example.com"]]) {
    const result = await run(args, scoped.api, { stdin: "{}" });
    assert.equal(result.code, 2, result.stderr);
    assert.equal(JSON.parse(result.stderr).error.code, "workspace_selection_required");
    assert.match(result.stderr, /whoami --json/);
  }
  assert.equal(scoped.requests.length, 0);
  assert.equal(scoped.identityRequests.length, 4);
});

test("portfolio and Discovery preserve explicit workspace selection, and single-membership calls resolve it", async (t) => {
  const scoped = await mockApi(t, request => ({ body: { path: request.url } }));
  for (const [args, stdin] of [[['portfolio', '--organization', 'org-b'], ''], [['discovery', '--organization', 'org-b'], ''],
    [['discovery-record', '--organization', 'org-b', '--input', '-'], '{}']]) {
    const result = await run(args, scoped.api, { stdin });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(scoped.requests.at(-1).headers['x-deploytoagents-organization'], 'org-b');
  }
  const single = await run(['portfolio'], scoped.api);
  assert.equal(single.code, 0, single.stderr);
  assert.equal(scoped.requests.at(-1).headers['x-deploytoagents-organization'], 'org-test');
  assert.equal(scoped.identityRequests.length, 1);
});

test("API origins reject credentials and non-HTTP local protocols", async () => {
  for (const api of ["https://user:password@example.com", "ftp://localhost:3000", "http://remote.example.com"]) {
    const result = await run(["plan", "--project", "example.com"], api);
    assert.equal(result.code, 2);
    assert.equal(JSON.parse(result.stderr).error.code, "invalid_api");
  }
});

test("next has an explicit empty state and does not start or publish anything", async (t) => {
  const { api, requests } = await mockApi(t, () => ({ body: { ...plan, actions: [], summary: { ...plan.summary, open: 0 } } }));
  const result = await run(["next", "--project", "example.com"], api);
  assert.match(result.stdout, /No action is ready to start/);
  assert.equal(requests[0].method, "GET");
  const json = await run(["next", "--project", "example.com", "--json"], api);
  assert.equal(JSON.parse(json.stdout), null);
});

test("next explains a listing recheck in human output while preserving null JSON and never writing", async (t) => {
  const parent = { ...action, id: "parent_1", kind: "directory", status: "verified" };
  let current = { ...plan, actions: [parent], profileChecksNeeded: [{ actionId: "parent_1", label: "Glama" }],
    summary: { ...plan.summary, open: 0, verified: 1 }, readOnly: false };
  const { api, requests } = await mockApi(t, () => ({ body: current }));
  const args = ["next", "--project", "example.com", "--organization", "personal-test"];
  const result = await run(args, api);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Review your listing check: Glama/);
  assert.match(result.stdout, /d2a action show parent_1 --project example\.com --organization personal-test/);
  assert.match(result.stdout, /d2a action verify parent_1 --project example\.com --organization personal-test/);
  assert.match(result.stdout, /No verification was started/);
  assert.match(result.stdout, /action=parent_1/);
  const json = await run([...args, "--json"], api);
  assert.equal(JSON.parse(json.stdout), null, "the established next JSON contract is unchanged");
  current = { ...current, readOnly: true };
  const viewer = await run(args, api);
  assert.match(viewer.stdout, /owner, admin or operator can run the check/);
  assert.doesNotMatch(viewer.stdout, /d2a action verify/);
  current = { ...current, readOnly: false, actions: [{ ...parent, verification: { ...parent.verification, requiresUrl: true } }] };
  const requiresUrl = await run(args, api);
  assert.match(requiresUrl.stdout, /exact verification instructions/);
  assert.doesNotMatch(requiresUrl.stdout, /d2a action verify/);
  current = { ...current, actions: [action, parent] };
  const openAction = await run(args, api);
  assert.match(openAction.stdout, /Improve the existing directory listing/);
  assert.doesNotMatch(openAction.stdout, /Review your listing check/);
  assert.ok(requests.every((request) => request.method === "GET"), "next only reads the plan");
});

test("listing recheck output rejects injected action identifiers and flattens labels", () => {
  const options = { api: "https://deploytoagents.com", project: "example.com" };
  const parent = { ...action, id: "valid", status: "verified" };
  const bad = { ...action, id: "bad;command", status: "verified" };
  const data = { ...plan, actions: [parent, bad], profileChecksNeeded: [
    { actionId: "valid", label: "Directory\nInjected line" },
    { actionId: "bad;command", label: "malicious" },
  ] };
  const output = renderImprovementResult("plan", [], data, options);
  assert.match(output, /Directory Injected line: d2a action show valid/);
  assert.doesNotMatch(output, /malicious: d2a/);
  const forged = { ...action, presentation: "listing-recheck", check: { actionId: "bad;command", label: "fake" } };
  const next = renderImprovementResult("next", [], forged, options);
  assert.match(next, /Improve the existing directory listing/);
  assert.doesNotMatch(next, /Review your listing check: fake/);
});

test("pure listing recheck presentation preserves dated evidence and reports pending review", () => {
  const options = { api: "https://deploytoagents.com", project: "example.com" };
  const parent = { ...action, id: "parent_1", status: "verified", verifiedAt: "2026-11-13T12:00:00Z",
    verifiedUrl: "https://glama.ai/mcp/servers/example/tool" };
  const check = { actionId: parent.id, label: "Glama" };
  const data = { ...plan, actions: [parent], profileChecksNeeded: [check], summary: { ...plan.summary, open: 0, verified: 1 } };
  const output = renderImprovementResult("plan", [], data, options);
  assert.match(output, /1 last verified \(1 need recheck\)/);
  assert.match(output, /Last checked · recheck needed/);
  assert.match(output, /Last verified: 2026-11-13T12:00:00Z/);
  const next = renderImprovementResult("next", [], { [listingRecheckMarker]: true, check,
    verification: parent.verification, verifiedAt: parent.verifiedAt, verifiedUrl: parent.verifiedUrl }, options);
  assert.match(next, /Last recorded result: https:\/\/glama\.ai\/mcp\/servers\/example\/tool/);
  assert.match(next, /this does not mean the listing disappeared/);
  assert.match(next, /No verification was started/);
});

test("action show exposes complete evidence and instructions without mutating", async (t) => {
  const { api, requests } = await mockApi(t, () => ({ body: plan }));
  const result = await run(["action", "show", action.id, "--project", "example.com"], api);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Steps:\n1\. Inspect the current listing/);
  assert.match(result.stdout, /Observed listing: https:\/\/directory.example.com\/listing/);
  assert.match(result.stdout, /Ask for approval before publishing/);
  assert.equal(requests[0].url, "/api/dashboard/improvement-plan?hostname=example.com");
  assert.equal(requests[0].method, "GET");
});

test("human action show uses one scoped snapshot to identify stale listing evidence; JSON stays unchanged", async (t) => {
  const verified = { ...action, status: "verified", verifiedAt: "2026-11-13T12:00:00Z",
    verifiedUrl: "https://directory.example.com/listing" };
  let snapshot = { ...plan, readOnly: true, actions: [verified], profileChecksNeeded: [{ actionId: action.id, label: "Directory" }] };
  const { api, requests } = await mockApi(t, (request) => ({ body: request.url.includes("/actions/") ? verified : snapshot }));
  const args = ["action", "show", action.id, "--project", "example.com", "--organization", "personal-test"];
  const human = await run(args, api);
  assert.equal(human.code, 0, human.stderr);
  assert.match(human.stdout, /Last checked · recheck needed/);
  assert.match(human.stdout, /this does not mean the listing disappeared/);
  assert.match(human.stdout, /Last verified: 2026-11-13T12:00:00Z/);
  assert.match(human.stdout, /https:\/\/directory\.example\.com\/listing/);
  assert.match(human.stdout, /read.only/i);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].headers["x-deploytoagents-organization"], "personal-test");
  const json = await run([...args, "--json"], api);
  assert.equal(json.code, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), verified);
  assert.equal(requests[1].url, "/api/dashboard/improvement-plan/actions/action_123?hostname=example.com");
  snapshot = { ...snapshot, profileChecksNeeded: [{ actionId: "other_action", label: "Other" }] };
  const other = await run(args, api);
  assert.equal(other.code, 0, other.stderr);
  assert.doesNotMatch(other.stdout, /recheck needed/);
  snapshot = { ...snapshot, profileChecksNeeded: undefined };
  const olderServer = await run(args, api);
  assert.equal(olderServer.code, 0, olderServer.stderr);
  assert.match(olderServer.stdout, /recheck information is unavailable/);
  assert.ok(requests.every((request) => request.method === "GET"));
});

test("technical Registry listing with missing recheck signal remains uncertain in next and action show", async (t) => {
  const registry = {...action, kind:"technical", status:"verified", verifiedUrl:"https://registry.modelcontextprotocol.io/v0.1/servers?search=com.example%2Fserver"};
  const snapshot = {...plan, actions:[registry], summary:{open:0,inProgress:0,verified:1,dismissed:0}};
  const {api, requests} = await mockApi(t, () => ({body:snapshot}));
  for (const args of [["next"], ["action", "show", registry.id]]) {
    const human = await run([...args,"--project","example.com"],api);
    assert.equal(human.code,0,human.stderr);
    assert.match(human.stdout,/freshness unknown/);
    assert.match(human.stdout,/recheck information is unavailable/);
    assert.doesNotMatch(human.stdout,/recheck needed/);
  }
  const json = await run(["next","--project","example.com","--json"],api);
  assert.equal(json.code,0,json.stderr);
  assert.equal(JSON.parse(json.stdout),null);
  assert.ok(requests.every(request => request.method === "GET"));
});

test("human action show refuses a wrong project, missing action and plan errors", async (t) => {
  let response = { body: { ...plan, hostname: "other.example" } };
  const { api } = await mockApi(t, () => response);
  const args = ["action", "show", action.id, "--project", "example.com"];
  let result = await run(args, api);
  assert.equal(result.code, 1);
  assert.equal(JSON.parse(result.stderr).error.code, "invalid_response");
  response = { body: { ...plan, actions: [] } };
  result = await run(args, api);
  assert.equal(result.code, 1);
  assert.equal(JSON.parse(result.stderr).error.code, "action_not_found");
  response = { body: { ...plan, profileChecksNeeded: [{ actionId: "bad;id", label: "Directory" }] } };
  result = await run(args, api);
  assert.equal(result.code, 1);
  assert.equal(JSON.parse(result.stderr).error.code, "invalid_response");
  response = { status: 403, body: { error: "forbidden", message: "Not authorized" } };
  result = await run(args, api);
  assert.equal(result.code, 1);
  assert.match(JSON.parse(result.stderr).error.message, /Not authorized/);
  assert.equal(result.stdout, "");
});

test("action lifecycle mutations write the same scoped states used by dashboard", async (t) => {
  const { api, requests } = await mockApi(t, (request) => ({ body: { ...action, status: request.body.status } }));
  for (const [operation, status] of [["start", "in-progress"], ["request-review", "awaiting-approval"], ["dismiss", "dismissed"], ["reopen", "todo"]]) {
    const result = await run(["action", operation, action.id, "--project", "example.com", "--json"], api);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).status, status);
    assert.deepEqual(requests.at(-1).body, { hostname: "example.com", status });
    assert.equal(requests.at(-1).method, "PATCH");
  }
});

test("request-review records a pending review without approving or publishing", async (t) => {
  const { api, requests } = await mockApi(t, () => ({ body: { ...action, status: "awaiting-approval" } }));
  const result = await run(["action", "request-review", action.id, "--project", "example.com"], api);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Waiting for owner approval\. This status does not authorize publication\./);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, "PATCH");
  assert.equal(requests[0].url, "/api/dashboard/improvement-plan/actions/action_123");
  assert.deepEqual(requests[0].body, { hostname: "example.com", status: "awaiting-approval" });
});

test("fresh CLI processes read lifecycle changes back from the shared server plan", async (t) => {
  let retained = structuredClone(action);
  const { api, requests } = await mockApi(t, (request) => {
    if (request.method === "PATCH") {
      retained = { ...retained, status: request.body.status };
      return { body: retained };
    }
    return { body: { ...plan, actions: [retained], summary: {
      open: retained.status === "dismissed" ? 0 : 1,
      inProgress: retained.status === "in-progress" ? 1 : 0,
      verified: 0, dismissed: retained.status === "dismissed" ? 1 : 0,
    } } };
  });
  await run(["action", "start", action.id, "--project", "example.com", "--json"], api);
  const status = await run(["status", "--project", "example.com", "--json"], api);
  assert.equal(JSON.parse(status.stdout).actions[0].status, "in-progress");
  await run(["action", "dismiss", action.id, "--project", "example.com", "--json"], api);
  const next = await run(["next", "--project", "example.com", "--json"], api);
  assert.equal(JSON.parse(next.stdout), null);
  assert.equal(requests.length, 4);
});

test("verification delegates proof to server, keeps implementation separate from observed effect", async (t) => {
  const verified = { ...action, status: "verified" };
  const { api, requests } = await mockApi(t, () => ({ body: { action: verified, message: "Public change verified. Waiting for later discovery." } }));
  const result = await run(["action", "verify", action.id, "--project", "example.com", "--url", "https://example.com/guide"], api);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Public change verified/);
  assert.match(result.stdout, /Discovery observations: not measured \(separate from implementation; no causation implied\)/);
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].url, "/api/dashboard/improvement-plan/actions/action_123/verify");
  assert.deepEqual(requests[0].body, { hostname: "example.com", url: "https://example.com/guide" });
});

test("an unsuccessful verification remains unsuccessful and is not promoted by CLI", async (t) => {
  const body = { action, message: "The published URL does not satisfy the action's verification criteria." };
  const { api } = await mockApi(t, () => ({ body }));
  const result = await run(["action", "verify", action.id, "--project", "example.com", "--json"], api);
  assert.deepEqual(JSON.parse(result.stdout), body);
  assert.equal(JSON.parse(result.stdout).action.status, "todo");
});

test("uncertain action writes never invite an automatic retry", async (t) => {
  let reply = { status: 500, body: { message: "synthetic upstream failure" } };
  const { api, requests } = await mockApi(t, () => reply);
  for (const [operation, method] of [["start", "PATCH"], ["verify", "POST"]]) {
    for (reply of [
      { status: 500, body: { message: "synthetic upstream failure" } },
      { status: 408, body: { message: "synthetic timeout" } },
      { disconnect: true },
      { status: 200, body: undefined },
      { status: 200, body: { id: "different-action" } },
    ]) {
      const before = requests.length;
      const result = await run(["action", operation, action.id, "--project", "example.com", "--json"], api);
      assert.equal(result.code, 1);
      const error = JSON.parse(result.stderr).error;
      assert.equal(error.code, "mutation_outcome_unknown");
      assert.equal(error.retryable, false);
      assert.match(error.message, /may have saved|may still be processing/i);
      assert.match(error.message, /review the shared plan/i);
      assert.equal(requests.length, before + 1, "The CLI must not send a second write");
      assert.equal(requests.at(-1).method, method);
    }
  }
  reply = { delayMs: 300, body: { ...action, status: "in-progress" } };
  const preload = new URL("./fixtures/short-action-timeout.mjs", import.meta.url).href;
  const timedOut = await run(["action", "start", action.id, "--project", "example.com", "--json"], api,
    { env: { NODE_OPTIONS: `--import=${preload}` } });
  assert.equal(JSON.parse(timedOut.stderr).error.code, "mutation_outcome_unknown");
  assert.equal(JSON.parse(timedOut.stderr).error.retryable, false);
  reply = { status: 403, body: { message: "Not authorized" } };
  const denied = await run(["action", "start", action.id, "--project", "example.com", "--json"], api);
  assert.equal(JSON.parse(denied.stderr).error.code, "remote_error");
  assert.match(JSON.parse(denied.stderr).error.message, /Not authorized/);
  reply = { status: 500, body: { message: "read failed" } };
  const read = await run(["plan", "--project", "example.com", "--json"], api);
  assert.equal(JSON.parse(read.stderr).error.code, "remote_error");
  assert.equal(JSON.parse(read.stderr).error.retryable, true);
});

test("malformed or missing project and unsafe identifiers fail before any API access", async (t) => {
  const { api, requests } = await mockApi(t);
  for (const args of [
    ["next"], ["status", "--project"], ["plan", "--project", "--json"],
    ["plan", "audit-id", "--project", "example.com"],
    ["plan", "--project", "https://user:password@example.com"],
    ["plan", "--project", "example.com/path"], ["plan", "--project", "example.com?query=1"],
    ["plan", "--project", "example.com:4433"], ["plan", "--project", "javascript:alert(1)"],
    ["action", "show", "../another", "--project", "example.com"],
    ["action", "finish", action.id, "--project", "example.com"],
    ["action", "verify", action.id, "--project", "example.com", "--url", "http://example.com/guide"],
    ["action", "show", action.id, "--project", "example.com", "--url", "https://example.com/guide"],
    ["plan", "--project", "example.com", "--organization", "bad\nheader"],
  ]) {
    const result = await run(args, api);
    assert.equal(result.code, 2, JSON.stringify({ args, ...result }));
    assert.equal(JSON.parse(result.stderr).error.code, "invalid_arguments");
  }
  assert.equal(requests.length, 0);
});

test("server rejects unauthorized workspace or locked project without any fallback", async (t) => {
  for (const status of [401, 403, 402, 404]) {
    const { api, requests } = await mockApi(t, () => ({ status, body: { message: "This project is not available in this workspace." } }));
    const result = await run(["plan", "--project", "example.com", "--json"], api);
    assert.notEqual(result.code, 0);
    assert.equal(result.stdout, "");
    assert.match(JSON.parse(result.stderr).error.message, /not available/);
    assert.equal(requests.length, 1);
  }
});

test("mismatched project or action results are rejected", async (t) => {
  const wrongProject = await mockApi(t, () => ({ body: { ...plan, hostname: "other.example" } }));
  const result = await run(["plan", "--project", "example.com", "--json"], wrongProject.api);
  assert.equal(JSON.parse(result.stderr).error.code, "invalid_response");
  const wrongAction = await mockApi(t, () => ({ body: { ...action, id: "another-action" } }));
  const show = await run(["action", "show", action.id, "--project", "example.com", "--json"], wrongAction.api);
  assert.equal(JSON.parse(show.stderr).error.code, "invalid_response");
});

test("legacy audit-id plan still calls MCP and emits its original JSON", async (t) => {
  const legacy = { audit_id: "audit-123", steps: ["Keep existing behavior"] };
  const { api, requests } = await mockApi(t, ({ body }) => {
    if (body.method === "notifications/initialized") return { status: 202 };
    if (body.method === "initialize") return { body: { jsonrpc: "2.0", id: body.id, result: {} } };
    return { body: { jsonrpc: "2.0", id: body.id, result: { structuredContent: legacy } } };
  });
  const result = await run(["plan", "audit-123"], api);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), legacy);
  assert.equal(requests.at(-1).body.params.name, "create_distribution_plan");
  assert.deepEqual(requests.at(-1).body.params.arguments, { audit_id: "audit-123" });
});

test("human rendering removes terminal control sequences from remote fields", () => {
  const result = renderImprovementResult("next", [], { ...action, title: "Safe\u001b[2J title" }, { api: "https://deploytoagents.com", project: "example.com" });
  assert.doesNotMatch(result, /\u001b/);
});

test("plan and status explain listing rechecks without exposing unrelated actions", () => {
  const parent = { ...action, id: "parent_1", status: "verified" };
  const checks = [{ actionId: "parent_1", label: "Glama" }, { actionId: "missing", label: "Other" }];
  const options = { api: "https://deploytoagents.com", project: "example.com", organization: "org-a" };
  const data = { ...plan, actions: [parent], profileChecksNeeded: checks, readOnly: true };
  for (const command of ["plan", "status"]) {
    const text = renderImprovementResult(command, [], data, options);
    assert.match(text, /Listings need fresh evidence/);
    assert.match(text, /Glama: d2a action show parent_1 --project example\.com --organization org-a/);
    assert.match(text, /An owner, admin or operator can run the check/);
    assert.doesNotMatch(text, /Other: d2a/);
  }
});

test("human action output retains verification evidence and an inconclusive recheck", () => {
  const result = renderImprovementResult("action", ["show", action.id], {
    ...action, status: "verified", verifiedAt: "2026-11-13T12:00:00Z", verifiedUrl: "https://example.com/guide",
    verificationMessage: "The recheck was inconclusive; previous verified evidence was retained.",
  }, { api: "https://deploytoagents.com", project: "example.com" });
  assert.match(result, /Last verified: 2026-11-13T12:00:00Z/);
  assert.match(result, /Verified result: https:\/\/example.com\/guide/);
  assert.match(result, /recheck was inconclusive/);
});

test("CLI exposes the same unverified listing candidate without calling it verified", () => {
  const message = "A possible listing mentions the product URL, but the listing's identity has not been verified.\nCandidate for manual review: https://glama.ai/mcp/servers/example/tool";
  const result = renderImprovementResult("action", ["verify", action.id], {
    action: { ...action, status: "todo", verificationMessage: message }, message, verified: false,
  }, { api: "https://deploytoagents.com", project: "example.com" });
  assert.match(result, /Candidate for manual review: https:\/\/glama\.ai\/mcp\/servers\/example\/tool/);
  assert.doesNotMatch(result, /Verified result:/);
});

test("CLI labels retained directory evidence as historical, never current verification", () => {
  const result = renderImprovementResult("action", ["show", action.id], {
    ...action, status: "todo", verifiedAt: null, verifiedUrl: null,
    historicalVerifiedAt: "2026-11-01T00:00:00Z",
    historicalVerifiedUrl: "https://glama.ai/mcp/servers/example/tool",
    historicalVerificationMessage: "Earlier check",
  }, { api: "https://deploytoagents.com", project: "example.com" });
  assert.match(result, /Historical directory evidence \(not currently verified\)/);
  assert.match(result, /Previous listing: https:\/\/glama\.ai\/mcp\/servers\/example\/tool/);
  assert.doesNotMatch(result, /Verified result:/);
});

test("CLI distinguishes an unsaved read-only suggestion from persisted action state", () => {
  const preview = { ...action, status: "todo", previewOnly: true };
  const options = { api: "https://deploytoagents.com", project: "example.com" };
  const detail = renderImprovementResult("action", ["show", action.id], preview, options);
  assert.match(detail, /Unsaved suggestion: view-only preview/);
  assert.doesNotMatch(detail, /Verified result:/);
  const plan = { productName: "Example", hostname: "example.com", readOnly: true,
    summary: { open: 1, inProgress: 0, verified: 0, dismissed: 0 }, actions: [preview], references: [] };
  assert.match(renderImprovementResult("plan", [], plan, options), /\[Unsaved suggestion\]/);
});

test("CLI process renders preview-only actions without representing them as saved", async (t) => {
  const preview = { ...action, status: "todo", previewOnly: true };
  const previewPlan = { ...plan, readOnly: true, actions: [preview] };
  const { api } = await mockApi(t, (request) => ({
    body: request.url.startsWith("/api/dashboard/improvement-plan/actions/") ? preview : previewPlan,
  }));
  const listing = await run(["plan", "--project", "example.com"], api);
  assert.equal(listing.code, 0, listing.stderr);
  assert.match(listing.stdout, /\[Unsaved suggestion\]/);
  const detail = await run(["action", "show", action.id, "--project", "example.com"], api);
  assert.equal(detail.code, 0, detail.stderr);
  assert.match(detail.stdout, /Unsaved suggestion: view-only preview/);
  assert.doesNotMatch(detail.stdout, /Verified result:/);
  const json = await run(["action", "show", action.id, "--project", "example.com", "--json"], api);
  assert.equal(json.code, 0, json.stderr);
  assert.equal(JSON.parse(json.stdout).previewOnly, true);
});

test("CLI shows comparable measurement cohorts separately without implying causation", async (t) => {
  const sample = (id, outcome) => ({ runs: 2, mentions: outcome === "recommended" ? 1 : 0,
    recommendations: outcome === "recommended" ? 1 : 0, omittedObservations: 1, observations: [{ id, observedAt: "2026-11-13T12:00:00Z", outcome }] });
  const cohort = { prompt: "Which tools solve this?", promptFingerprint: "fingerprint-one", surface: "openai-api-web-search",
    model: "model-a", intentLevel: "generic-problem", measurementVersion: "v1",
    before: sample("before-id", "not-mentioned"), after: sample("after-id", "recommended") };
  const comparison = { checkedAt:"2026-11-12T10:00:00Z", sampleScope:"Last 500 retained observations.",
    caveat:"Observational only; other settings may differ.", totalCohorts:3, omittedCohorts:1,
    cohorts:[cohort, {...cohort, model:"model-b", promptFingerprint:"fingerprint-two"}] };
  const result = renderImprovementResult("action", ["show", action.id], {...action, measurementComparison:comparison},
    {api:"https://deploytoagents.com", project:"example.com"});
  assert.match(result, /not evidence of causation/);
  assert.match(result, /Last 500 retained observations/);
  assert.match(result, /other settings may differ/);
  assert.match(result, /model-a/);
  assert.match(result, /model-b/);
  assert.match(result, /Before: runs=2, mentions=0/);
  assert.match(result, /After: runs=2, mentions=1/);
  assert.match(result, /before-id/);
  assert.match(result, /after-id/);
  assert.match(result, /1 additional compatible cohort is not shown/);
  assert.match(result, /1 additional observation omitted/);
  assert.match(result, /view=evidence/);
  assert.doesNotMatch(result, /runs=4/);
  const server = await mockApi(t, () => ({ body: {...action, measurementComparison:comparison} }));
  const json = await run(["action", "show", action.id, "--project", "example.com", "--json"], server.api);
  assert.deepEqual(JSON.parse(json.stdout).measurementComparison, comparison);
});
