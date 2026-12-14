import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import test from "node:test";

// Only loopback and a synthetic bearer value are used. The subprocess is
// deliberately stripped of provider credentials; no real registry is queried.
const cli = process.env.D2A_TEST_CLI_ENTRY || fileURLToPath(new URL("../src/cli.js", import.meta.url));
const actionId = "registry_candidate_123";
const listingUrl = "https://registry.modelcontextprotocol.io/v0.1/servers?search=com.example%2Fserver";

async function fixture(t) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    if (request.url === "/api/auth/me") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ user: { id: "synthetic-user" }, organizations: [{ id: "synthetic-org", slug: "synthetic" }] }));
      return;
    }
    requests.push({ method: request.method, url: request.url, body: raw ? JSON.parse(raw) : null });
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ action: { id: actionId, status: "verified" }, verified: true, message: "Synthetic check" }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const api = `http://127.0.0.1:${server.address().port}`;
  async function run(args) {
    const env = { ...process.env, DEPLOYTOAGENTS_TOKEN: "synthetic-token", DEPLOYTOAGENTS_ENDPOINT: `${api}/mcp` };
    for (const key of Object.keys(env)) if (/^(?:OPENAI|XAI)_/i.test(key)) delete env[key];
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [cli, ...args, "--api", api, "--json"], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      let stdout = "", stderr = "";
      child.stdout.setEncoding("utf8").on("data", value => { stdout += value; });
      child.stderr.setEncoding("utf8").on("data", value => { stderr += value; });
      child.once("error", reject);
      child.once("close", code => resolve({ code, stdout, stderr }));
    });
  }
  return { requests, run };
}

test("Registry identity is sent only after explicit flag and explicit listing URL", async t => {
  const { requests, run } = await fixture(t);
  const args = ["action", "verify", actionId, "--project", "example.com", "--url", listingUrl];
  const ordinary = await run(args);
  assert.equal(ordinary.code, 0, ordinary.stderr);
  assert.equal(requests.length, 1);
  assert.equal(Object.hasOwn(requests[0].body, "confirmRegistryIdentity"), false);
  assert.equal(requests[0].body.url, listingUrl);
  const legacy = await run(["action", "verify", actionId, "--project", "example.com"]);
  assert.equal(legacy.code, 0, legacy.stderr);
  assert.deepEqual(requests[1].body, { hostname: "example.com" });

  const confirmed = await run([...args, "--confirm-registry-identity"]);
  assert.equal(confirmed.code, 0, confirmed.stderr);
  assert.equal(requests.length, 3);
  assert.deepEqual(requests[2], {
    method: "POST",
    url: `/api/dashboard/improvement-plan/actions/${actionId}/verify`,
    body: { hostname: "example.com", url: listingUrl, confirmRegistryIdentity: true },
  });
  assert.doesNotMatch(ordinary.stdout + ordinary.stderr + confirmed.stdout + confirmed.stderr, /synthetic-token/);
});

test("Registry identity confirmation rejects missing URL and ambiguous or unrelated commands before mutation", async t => {
  const { requests, run } = await fixture(t);
  const common = ["--project", "example.com"];
  const invalid = [
    ["action", "verify", actionId, ...common, "--confirm-registry-identity"],
    ["action", "show", actionId, ...common, "--url", listingUrl, "--confirm-registry-identity"],
    ["action", "start", actionId, ...common, "--url", listingUrl, "--confirm-registry-identity"],
    ["plan", ...common, "--url", listingUrl, "--confirm-registry-identity"],
    ["capabilities", "--url", listingUrl, "--confirm-registry-identity"],
    ["action", "verify", actionId, ...common, "--url", listingUrl, "--confirm-registry-identity=true"],
    ["action", "verify", actionId, ...common, "--url", listingUrl, "--confirm-registry-identity=false"],
    ["action", "verify", actionId, ...common, "--url", listingUrl, "--confirm-registry-identity", "false"],
    ["action", "verify", actionId, ...common, "--url", listingUrl, "--confirm-registry-identity", "--confirm-registry-identity"],
    ["action", "verify", actionId, ...common, "--url", listingUrl, "--url", listingUrl, "--confirm-registry-identity"],
    ["action", "verify", actionId, ...common, "--url", "http://registry.modelcontextprotocol.io/v0.1/servers?search=x", "--confirm-registry-identity"],
    ["action", "verify", actionId, ...common, "--url", "https://user:secret@registry.modelcontextprotocol.io/v0.1/servers?search=x", "--confirm-registry-identity"],
  ];
  for (const args of invalid) {
    const result = await run(args);
    assert.equal(result.code, 2, `expected invalid arguments for ${JSON.stringify(args)}; stderr=${result.stderr}`);
    assert.equal(JSON.parse(result.stderr).error.code, "invalid_arguments");
  }
  assert.equal(requests.filter(request => request.method !== "GET").length, 0);
});
