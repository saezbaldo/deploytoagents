#!/usr/bin/env node

import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { DeployToAgentsClient } from "./index.js";
import { agentCommand, isAgentCommand, resolveBinding, renderAgentResult } from "./agent.js";
import { discoveryWork, workFlags, isDiscoveryWork, renderWork, websiteSummary } from "./discovery-work.js";
import { actionPlanMarker, credentialOriginMatches, isDirectoryCheck, listingChecksAvailable, listingFreshnessUnknownMarker, listingRecheckMarker, listingRechecks, nextImprovementAction, readOnlyNextMarker, renderImprovementResult } from "./improvement-plan.js";

const VERSION = "0.9.0";
const DEFAULT_API = "https://deploytoagents.com";
// Remote error messages are untrusted. Keep only in-memory values needed to
// prevent an API or identity endpoint from reflecting a credential into logs.
// This is a partial redaction, not a general secret scanner.
const credentialValues = new Set();
function rememberCredentials(value) {
  if (!value || typeof value !== "object") return;
  for (const key of ["idToken", "refreshToken", "id_token", "refresh_token", "access_token", "authorizationCode", "codeVerifier", "oauthState"]) {
    if (typeof value[key] === "string" && value[key].length > 0) credentialValues.add(value[key]);
  }
}
function redactErrorMessage(value) {
  let text = String(value ?? "Unexpected failure.");
  for (const secret of credentialValues) text = text.split(secret).join("[REDACTED]");
  return text
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/=\-]+/gi, "Bearer [REDACTED]")
    .replace(/(\b(?:id[_-]?token|refresh[_-]?token|access[_-]?token|api[_-]?key)\b["']?\s*[:=]\s*["']?)[^\s"'&,;]+/gi, "$1[REDACTED]")
    .replace(/\b(?:sk-(?:proj-)?|xai-)[A-Za-z0-9_-]{8,}\b/g, "[REDACTED]");
}
const HELP = `Deploy to Agents CLI ${VERSION}

Usage:
  d2a login
  d2a whoami
  d2a portfolio
  d2a discovery
  d2a discovery-record --input <receipt.json|->
  d2a audit <public-url>
  d2a audit-status <audit-id>
  d2a plan <audit-id>
  d2a plan --project <hostname>
  d2a next --project <hostname>
  d2a status --project <hostname>
  d2a action show <action-id> --project <hostname>
  d2a action start|request-review|dismiss|reopen <action-id> --project <hostname>
  d2a action verify <action-id> --project <hostname> [--url <public-url>] [--confirm-registry-identity]
  d2a init --project <hostname> [--organization <id|slug>]
  d2a agent context [--json]
  d2a agent brief [--question <exact-text>] [--limit <pages>] [--json]
      Includes article ideas and slug suggestions from retained source URLs.
  d2a articles list [--question <exact-text>] [--limit N] [--offset N] [--json]
  d2a articles show <slug>       Read evidence, outline and implementation steps
  d2a articles inspect <slug>    Check public sitemap and existing language variants
  d2a articles verify <slug> [--url <related-primary-url>]
                                 Check live editions and save a local receipt
  d2a articles defer|resume <slug>  Update local editorial progress only
  d2a citations [--question <exact-text>] [--limit <pages>] [--json]
  d2a citations budget --input <scenario.json|-> [--question <exact-text>] [--json]
  d2a site-views [--channel <source>] [--guide <slug>] [--json]
      Show views and recommend optional website tracking when installation is pending.
  d2a questions list [--library-version <N>]
  d2a questions preview --project <hostname> --input <file|-> [import defaults]
  d2a questions import --input <file|-> --revision <N> [import defaults]
  d2a questions review <id> --status pending|approved|branded|excluded --intent <text> --group <text> --revision <N>
  d2a questions freeze|fork --revision <N>
  Import defaults: --source <code> --date YYYY-MM-DD --reference <text> --language <code> --market <code> --intent <text>
  Use --project and --organization or a bound directory. Preview is offline and needs --project.
  For review use --group "" to clear the group.
  d2a agent run [--refresh | --audit-id <id>] [--wait] [--json]
  d2a next --executable
  d2a action implemented <id> [--commit <sha>] [--url <public-url> [--published-at <UTC-timestamp>]]
  d2a action block <id> --reason <reason> [--depends-on <id>]
  d2a action resume <id>
  d2a audit run [--wait] [--audit-id <id>]
  d2a action verify <id> --refresh|--audit-id <id> [--wait]
  d2a action verify <id> --publication <final-DEV-or-Medium-URL> [--project <hostname>] [--json]
  d2a plan verify --pending [--refresh | --audit-id <id>] [--wait]
  d2a plan verify --listings <server.json> [--project <hostname>] [--json]
  d2a report
  d2a capabilities
  d2a customer-zero
  d2a logout

Options:
  --api <url>       API origin (default: https://deploytoagents.com)
  --endpoint <url>  MCP endpoint (default: https://deploytoagents.com/mcp)
  --input <path|->  JSON input file, or - for stdin
  --project <host>  Explicit project hostname (or its root HTTPS URL)
  --organization <id|slug>  Workspace for portfolio, discovery, and improvement actions
  --url <url>       Public HTTPS evidence URL for action verification
  --confirm-registry-identity  Confirm the exact Registry listing after human review; requires --url and action verify
  --executable      Skip completed, blocked, manual and review-only actions
  --pending         Check implemented actions with supported public checks
  --listings FILE   Check public MCP metadata against a local manifest and prior identity approval
  --refresh         Request one workspace audit for technical checks
  --wait            Follow the audit for up to 5 minutes
  --audit-id <id>   Resume a specific audit without queuing work
  --commit <sha>    Save a Git commit as an implementation reference
  --reason <code>   Record a blocker; use dependency_required with --depends-on
  --depends-on <id> Wait for the specified action to be verified
  --json            Emit compact JSON
  --help            Show this help
  --version         Show the CLI version`;

class CliError extends Error {
  constructor(code, message, exitCode = 1, retryable = false) {
    super(message);
    this.code = code;
    this.exitCode = exitCode;
    this.retryable = retryable;
  }
}

function parseArgs(argv) {
  const options = { api: process.env.DEPLOYTOAGENTS_API ?? DEFAULT_API, endpoint: process.env.DEPLOYTOAGENTS_ENDPOINT, json: false };
  const positionals = [];
  let urlCount = 0;
  for (let index = 0; index < argv.length; index++) {
    const value = argv[index];
    if (value === "--json") options.json = true;
    else if (value === "--help" || value === "-h") options.help = true;
    else if (value === "--version" || value === "-v") options.version = true;
    else if (value === "--confirm-registry-identity") {
      if (options.confirmRegistryIdentity) throw new CliError("invalid_arguments", "--confirm-registry-identity may be specified only once.", 2);
      options.confirmRegistryIdentity = true;
    }
    else if (["--executable", "--pending", "--refresh", "--wait"].includes(value)) {
      if (options[value.slice(2)]) throw new CliError("invalid_arguments", `${value} may be supplied only once.`, 2);
      options[value.slice(2)] = true;
    }
    else if (["--api", "--endpoint", "--input", "--project", "--organization", "--url", "--commit", "--reason", "--depends-on", "--audit-id", "--listings", "--publication", "--published-at", ...workFlags].includes(value)) {
      const next = argv[++index];
      if ((!next && !(value === "--group" && next === "")) || next.startsWith("--")) throw new CliError("invalid_arguments", `${value} requires a value.`, 2);
      if (value !== "--api" && value !== "--endpoint" && options[value.slice(2)] !== undefined)
        throw new CliError("invalid_arguments", `${value} may be supplied only once.`, 2);
      options[value.slice(2)] = next;
      if (value === "--url") urlCount++;
    } else if (value.startsWith("--")) throw new CliError("invalid_arguments", `Unknown option: ${value}`, 2);
    else positionals.push(value);
  }
  options.api = safeOrigin(options.api);
  if (options["published-at"] !== undefined && (positionals[0] !== "action" || positionals[1] !== "implemented"))
    throw new CliError("invalid_arguments", "--published-at requires action implemented.", 2);
  options.endpoint ??= `${options.api}/mcp`;
  if (options.project !== undefined) options.project = projectHostname(options.project);
  if (options.organization !== undefined && !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(options.organization))
    throw new CliError("invalid_arguments", "--organization must be a workspace ID or slug.", 2);
  if (options.confirmRegistryIdentity && urlCount !== 1)
    throw new CliError("invalid_arguments", "--confirm-registry-identity requires exactly one --url.", 2);
  return { options, command: positionals[0], args: positionals.slice(1) };
}

function projectHostname(value) {
  let url;
  try { url = new URL(value.includes("://") ? value : `https://${value}`); }
  catch { throw new CliError("invalid_arguments", "--project requires a hostname or root HTTPS URL.", 2); }
  const hostname = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port ||
      url.pathname !== "/" || url.search || url.hash || hostname.length > 253 ||
      !hostname.includes(".") || !hostname.split(".").every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)))
    throw new CliError("invalid_arguments", "--project requires a public hostname or root URL, without credentials, port, path or query.", 2);
  return hostname;
}

function publicEvidenceUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new CliError("invalid_arguments", "--url must be a public HTTPS URL.", 2); }
  if (url.protocol !== "https:" || url.username || url.password)
    throw new CliError("invalid_arguments", "--url must be a public HTTPS URL without credentials.", 2);
  return url.toString();
}

function safeOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new CliError("invalid_api", "The API origin is invalid.", 2); }
  if (url.username || url.password || !(url.protocol === "https:" ||
      (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))))
    throw new CliError("invalid_api", "The API must use HTTPS unless it is local development.", 2);
  return url.origin;
}

function credentialsPath() {
  const root = process.env.DEPLOYTOAGENTS_CONFIG_HOME ??
    (process.platform === "win32" ? join(process.env.LOCALAPPDATA ?? homedir(), "DeployToAgents") :
      join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "deploytoagents"));
  return join(root, process.platform === "win32" ? "credentials.dpapi" : "credentials.json");
}

function windowsProtect(value, decrypt = false) {
  const operation = decrypt ? "Unprotect" : "Protect";
  const input = decrypt
    ? "$bytes=[Convert]::FromBase64String($text)"
    : "$bytes=[Text.Encoding]::UTF8.GetBytes($text)";
  const output = decrypt
    ? "[Text.Encoding]::UTF8.GetString($result)"
    : "[Convert]::ToBase64String($result)";
  const script = `Add-Type -AssemblyName System.Security;$text=[Console]::In.ReadToEnd();${input};$result=[Security.Cryptography.ProtectedData]::${operation}($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);${output}`;
  const result = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
    { input: value, encoding: "utf8", windowsHide: true, maxBuffer: 1024 * 1024 });
  if (result.status !== 0) throw new CliError("credential_store_failed", "Windows Credential Protection failed.");
  return result.stdout.trim();
}

async function saveCredentials(credentials) {
  const path = credentialsPath();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const serialized = JSON.stringify(credentials);
  const protectedValue = process.platform === "win32" ? windowsProtect(serialized) : serialized;
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, protectedValue, { encoding: "utf8", mode: 0o600 });
  await chmod(temporary, 0o600).catch(() => {});
  await rename(temporary, path);
}

async function loadCredentials(required = true) {
  if (process.env.DEPLOYTOAGENTS_TOKEN) {
    const credentials = { idToken: process.env.DEPLOYTOAGENTS_TOKEN, environment: true };
    rememberCredentials(credentials);
    return credentials;
  }
  const path = credentialsPath();
  if (!existsSync(path)) {
    if (!required) return null;
    throw new CliError("not_authenticated", "Run `d2a login` first.", 3);
  }
  const stored = await readFile(path, "utf8");
  const serialized = process.platform === "win32" ? windowsProtect(stored, true) : stored;
  const credentials = JSON.parse(serialized);
  rememberCredentials(credentials);
  return credentials;
}

async function deleteCredentials() {
  await unlink(credentialsPath()).catch((error) => { if (error.code !== "ENOENT") throw error; });
}

function base64Url(value) { return value.toString("base64url"); }
function tokenExpiry(token) {
  try { return Number(JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")).exp ?? 0); }
  catch { return 0; }
}

async function fetchJson(url, init = {}) {
  const response = await fetch(url, { ...init, redirect: "error", headers: { Accept: "application/json", ...init.headers } });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body?.error_description ?? body?.error?.message ?? body?.message ?? body?.title ?? `Request failed with HTTP ${response.status}.`;
    const error = new CliError(response.status === 401 ? "not_authenticated" : "remote_error", message,
      response.status === 401 ? 3 : 1, response.status >= 500);
    error.httpStatus = response.status;
    if (typeof body?.error === "string") error.remoteCode = body.error;
    throw error;
  }
  return body;
}

async function authConfig(api) {
  return fetchJson(`${api}/api/auth/config`);
}

async function refreshCredentials(credentials) {
  if (credentials.environment || (credentials.idToken && tokenExpiry(credentials.idToken) > Date.now() / 1000 + 120)) return credentials;
  if (!credentials.refreshToken || !credentials.clientId) throw new CliError("session_expired", "Run `d2a login` again.", 3);
  const token = await fetchJson(`${credentials.api ?? DEFAULT_API}/api/auth/cli/token`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grantType: "refresh_token", refreshToken: credentials.refreshToken }),
  });
  rememberCredentials(token);
  if (!token.id_token) throw new CliError("session_refresh_failed", "Google did not return an identity token.", 3);
  const updated = { ...credentials, idToken: token.id_token, refreshedAt: new Date().toISOString() };
  await saveCredentials(updated);
  return updated;
}

async function credentialsForOrigin(api, supplied) {
  const stored = supplied ?? await loadCredentials();
  if (!credentialOriginMatches(stored, api, DEFAULT_API))
    throw new CliError("credential_origin_mismatch", "Stored credentials belong to another API origin. Sign in to the requested API with `d2a login --api <url>` or deliberately supply its identity token through DEPLOYTOAGENTS_TOKEN.", 3);
  return refreshCredentials(stored);
}

async function resolveOrganization(api, credentials, requested) {
  if (requested) return requested; // The server validates membership on every scoped operation.
  const identity = await fetchJson(`${api}/api/auth/me`, { headers: { Authorization: `Bearer ${credentials.idToken}` } });
  const memberships = identity?.organizations;
  if (!Array.isArray(memberships))
    throw new CliError("invalid_response", "Could not determine your workspaces. Run `d2a whoami --json` and try again.");
  if (memberships.length !== 1)
    throw new CliError("workspace_selection_required", memberships.length
      ? "This account has multiple workspaces. Run `d2a whoami --json` to list them and pass --organization <id-or-slug>."
      : "This account has no workspace available. Check your account in the dashboard.", 2);
  const id = memberships[0]?.id;
  if (typeof id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id))
    throw new CliError("invalid_response", "The server returned an invalid workspace identifier.");
  return id;
}

function openBrowser(url) {
  const command = process.platform === "win32" ? "rundll32.exe" : process.platform === "darwin" ? "open" : "xdg-open";
  const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
  const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
  child.unref();
}

async function receiveAuthorizationCode(clientId) {
  const verifier = base64Url(randomBytes(48));
  const challenge = base64Url(createHash("sha256").update(verifier).digest());
  const state = base64Url(randomBytes(24));
  // The verifier and state are temporary secrets too. A callback or exchange
  // error may reflect them, so register them before opening the browser.
  rememberCredentials({ codeVerifier: verifier, oauthState: state });
  return new Promise((resolve, reject) => {
    let redirectUri;
    let timeout;
    const server = createServer((request, response) => {
      const received = new URL(request.url ?? "/", "http://127.0.0.1");
      if (received.pathname !== "/callback") { response.writeHead(404).end(); return; }
      if (received.searchParams.get("state") !== state) {
        response.writeHead(400, { "Content-Type": "text/plain" }).end("Invalid login state. You may close this window.");
        clearTimeout(timeout); server.close(); reject(new CliError("invalid_login_state", "The login response state did not match.")); return;
      }
      const error = received.searchParams.get("error");
      const code = received.searchParams.get("code");
      // Even a denial callback can carry an arbitrary code. Never echo it if
      // the provider also includes it in the untrusted error field.
      rememberCredentials({ authorizationCode: code });
      response.writeHead(error || !code ? 400 : 200, { "Content-Type": "text/plain", "Cache-Control": "no-store" })
        .end(error || !code ? "Login was not completed. You may close this window." : "Deploy to Agents login completed. You may close this window.");
      clearTimeout(timeout); server.close();
      if (error || !code) reject(new CliError("login_denied", "Google login was not completed.", 3));
      else resolve({ code, verifier, redirectUri });
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      redirectUri = `http://127.0.0.1:${server.address().port}/callback`;
      const authorization = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      for (const [name, value] of Object.entries({
        client_id: clientId, redirect_uri: redirectUri, response_type: "code", scope: "openid email profile",
        code_challenge: challenge, code_challenge_method: "S256", state, access_type: "offline", prompt: "consent",
      })) authorization.searchParams.set(name, value);
      openBrowser(authorization.toString());
    });
    timeout = setTimeout(() => { server.close(); reject(new CliError("login_timeout", "Login timed out.", 3)); }, 5 * 60 * 1000);
  });
}

async function login(api) {
  const config = await authConfig(api);
  if (!config.enabled || !config.cliClientId)
    throw new CliError("login_not_configured", "CLI login is not enabled on this Deploy to Agents server yet.", 3);
  const authorization = await receiveAuthorizationCode(config.cliClientId);
  // Register the one-use code before the request: an untrusted endpoint can
  // echo request fields in a failed exchange response.
  rememberCredentials({ authorizationCode: authorization.code, codeVerifier: authorization.verifier });
  const token = await fetchJson(`${api}/api/auth/cli/token`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grantType: "authorization_code", code: authorization.code,
      codeVerifier: authorization.verifier, redirectUri: authorization.redirectUri }),
  });
  rememberCredentials(token);
  if (!token.id_token || !token.refresh_token) throw new CliError("login_failed", "Google did not return the required login credentials.", 3);
  const credentials = { api, clientId: config.cliClientId, refreshToken: token.refresh_token, idToken: token.id_token, createdAt: new Date().toISOString() };
  await saveCredentials(credentials);
  return whoami(api, credentials);
}

async function whoami(api, supplied) {
  const credentials = await credentialsForOrigin(api, supplied);
  return fetchJson(`${api}/api/auth/me`, { headers: { Authorization: `Bearer ${credentials.idToken}` } });
}

async function portfolio(api, organization) {
  const credentials = await credentialsForOrigin(api);
  organization = await resolveOrganization(api, credentials, organization);
  return fetchJson(`${api}/api/dashboard/portfolio`, { headers: { Authorization: `Bearer ${credentials.idToken}`,
    ...(organization ? { "X-DeployToAgents-Organization": organization } : {}) } });
}

async function discovery(api, organization) {
  const credentials = await credentialsForOrigin(api);
  organization = await resolveOrganization(api, credentials, organization);
  return fetchJson(`${api}/api/dashboard/discovery`, { headers: { Authorization: `Bearer ${credentials.idToken}`,
    ...(organization ? { "X-DeployToAgents-Organization": organization } : {}) } });
}

async function readJsonInput(path) {
  let content;
  if (path === "-") {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    content = Buffer.concat(chunks).toString("utf8");
  } else content = await readFile(path, "utf8");
  try { return JSON.parse(content); }
  catch { throw new CliError("invalid_input", "Discovery input must be valid JSON.", 2); }
}

async function recordDiscovery(api, inputPath, organization) {
  if (!inputPath) throw new CliError("invalid_arguments", "Usage: d2a discovery-record --input <receipt.json|->", 2);
  const observation = await readJsonInput(inputPath);
  const credentials = await credentialsForOrigin(api);
  organization = await resolveOrganization(api, credentials, organization);
  return fetchJson(`${api}/api/dashboard/discovery/observations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${credentials.idToken}`, "Content-Type": "application/json",
      ...(organization ? { "X-DeployToAgents-Organization": organization } : {}) },
    body: JSON.stringify(observation),
  });
}

async function withMcp(options, action) {
  // Stored tokens are bound to their original API, including the MCP endpoint.
  // An environment token is an explicit caller-supplied exception for CI/testing.
  const endpointOrigin = safeOrigin(options.endpoint);
  const credentials = await credentialsForOrigin(endpointOrigin);
  const client = new DeployToAgentsClient({ endpoint: options.endpoint, token: credentials.idToken, clientVersion: VERSION });
  try { return await action(client); } finally { await client.close(); }
}

function isImprovementCommand({ command, options }) {
  return ["next", "status", "action"].includes(command) || (command === "plan" && options.project !== undefined);
}

async function scopedRequest(options, path, init = {}) {
  const credentials = await credentialsForOrigin(options.api);
  options.organization = await resolveOrganization(options.api, credentials, options.organization);
  const mutation = init.method === "POST" || init.method === "PATCH";
  let result;
  try {
    result = await fetchJson(`${options.api}${path}`, {
      ...init,
      signal: AbortSignal.timeout(init.method === "POST" ? 120_000 : 30_000),
      headers: {
        Authorization: `Bearer ${credentials.idToken}`,
        ...(options.organization ? { "X-DeployToAgents-Organization": options.organization } : {}),
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
    });
  } catch (error) {
    // Once dispatched, a failed connection, timeout or server error does not
    // establish whether the server committed or is still processing the write.
    // A later read may itself precede a late commit; never encourage auto-retry.
    const status = error?.httpStatus;
    if (mutation && !(Number.isInteger(status) && status >= 400 && status < 500 && status !== 408))
      throw new CliError("mutation_outcome_unknown", "The server may have saved this action or may still be processing it. Review the shared plan and allow for a late result before deciding whether to retry.");
    throw error;
  }
  if ((!result || typeof result !== "object") && mutation)
    throw new CliError("mutation_outcome_unknown", "The server returned an invalid response after receiving the action. It may have saved the change or may still be processing it; review the shared plan before deciding whether to retry.");
  if (!result || typeof result !== "object")
    throw new CliError("invalid_response", "The improvement plan API returned an invalid response. No action was confirmed.");
  return result;
}

function improvementRequest(options, path, init) {
  return scopedRequest(options, "/api/dashboard/improvement-plan" + path, init);
}

async function improvementCommand({ command, args, options }) {
  if (!options.project) throw new CliError("invalid_arguments", "Choose the project explicitly with --project <hostname>. Use `d2a portfolio` to list your projects.", 2);
  if (command !== "action") {
    if (args.length || options.url) throw new CliError("invalid_arguments", `Usage: d2a ${command} --project <hostname>`, 2);
    const plan = await improvementRequest(options, `?${new URLSearchParams({ hostname: options.project })}`);
    if (plan.hostname !== options.project || !Array.isArray(plan.actions) || !plan.summary)
      throw new CliError("invalid_response", "The API did not return the requested project's improvement plan.");
    if (command !== "next") return plan;
    const next = nextImprovementAction(plan);
    // Preserve the established machine-readable next contract (action or null).
    // The human display can also direct the user to a verified listing needing
    // a fresh check, as the dashboard does, without changing state or ranking.
    if (options.json) return next;
    if (next) return plan.readOnly ? { [readOnlyNextMarker]: true, action: next } : next;
    const check = listingRechecks(plan)[0];
    const checkedAction = check && plan.actions.find((item) => item.id === check.actionId);
    if (check) return { [listingRecheckMarker]: true, check, readOnly: !!plan.readOnly,
      verification: checkedAction?.verification, verifiedAt: checkedAction?.verifiedAt, verifiedUrl: checkedAction?.verifiedUrl };
    const unknown = !listingChecksAvailable(plan) && plan.actions.find(action => isDirectoryCheck(action) && action.status === "verified");
    return unknown ? { [listingFreshnessUnknownMarker]: true, action: unknown, readOnly: !!plan.readOnly } : null;
  }
  const [operation, id] = args;
  if (args.length !== 2 || !["show", "start", "request-review", "dismiss", "reopen", "verify"].includes(operation) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id ?? ""))
    throw new CliError("invalid_arguments", "Usage: d2a action show|start|request-review|dismiss|reopen|verify <action-id> --project <hostname> [--url <public-url>]", 2);
  if (options.url && operation !== "verify")
    throw new CliError("invalid_arguments", "--url is only supported by `d2a action verify`.", 2);
  const path = `/actions/${encodeURIComponent(id)}`;
  let result;
  if (operation === "show" && !options.json) {
    // The action endpoint itself projects this same scoped plan. Read it once so
    // the action and its recheck signal describe one coherent server snapshot.
    const plan = await improvementRequest(options, `?${new URLSearchParams({ hostname: options.project })}`);
    if (plan.hostname !== options.project || !Array.isArray(plan.actions) || !plan.summary)
      throw new CliError("invalid_response", "The API did not return the requested project's improvement plan.");
    if (Array.isArray(plan.profileChecksNeeded) && plan.profileChecksNeeded.some((check) =>
      !check || typeof check.label !== "string" || typeof check.actionId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(check.actionId)))
      throw new CliError("invalid_response", "The API returned invalid listing recheck information. Refresh the plan and try again.");
    const action = plan.actions.find((item) => item?.id === id);
    if (!action) throw new CliError("action_not_found", "This action does not belong to this project.");
    return { [actionPlanMarker]: true, action, readOnly: !!plan.readOnly,
      recheck: listingRechecks(plan).some((check) => check.actionId === id),
      freshnessUnknown: isDirectoryCheck(action) && action.status === "verified" && !listingChecksAvailable(plan) };
  }
  if (operation === "show") result = await improvementRequest(options, `${path}?${new URLSearchParams({ hostname: options.project })}`);
  else if (operation === "verify") result = await improvementRequest(options, `${path}/verify`, {
    method: "POST", body: JSON.stringify({ hostname: options.project, ...(options.url ? { url: publicEvidenceUrl(options.url) } : {}),
      ...(options.confirmRegistryIdentity ? { confirmRegistryIdentity: true } : {}) }),
  });
  else result = await improvementRequest(options, path, {
    method: "PATCH", body: JSON.stringify({ hostname: options.project, status: { start: "in-progress", "request-review": "awaiting-approval", dismiss: "dismissed", reopen: "todo" }[operation] }),
  });
  if ((result.action ?? result).id !== id) {
    if (operation !== "show")
      throw new CliError("mutation_outcome_unknown", "The API returned a different action after receiving the request. The change may have been saved or may still be processing; review the shared plan before deciding whether to retry.");
    throw new CliError("invalid_response", "The API did not return the requested action. Check its state in the dashboard before retrying.");
  }
  return result;
}

async function execute(parsed) {
  const { command, args, options } = parsed;
  if (options.confirmRegistryIdentity && (command !== "action" || args[0] !== "verify" || args.length !== 2))
    throw new CliError("invalid_arguments", "--confirm-registry-identity is only supported by `d2a action verify`.", 2);
  if (options.listings && (command !== "plan" || args.length !== 1 || args[0] !== "verify"))
    throw new CliError("invalid_arguments", "Use --listings with plan verify.", 2);
  if (options.version) return { text: VERSION };
  if (options.help || !command) return { text: HELP };
  if (isDiscoveryWork(parsed)) return discoveryWork(parsed, {
    CliError, projectHostname, configHome: dirname(credentialsPath()),
    request: (path, init) => scopedRequest(options, "/api/dashboard" + path, init),
  });
  if (workFlags.some(flag => options[flag.slice(2)] !== undefined))
    throw new CliError("invalid_arguments", "Unexpected discovery option.", 2);
  const agent = isAgentCommand(parsed);
  if (agent || isImprovementCommand(parsed) || (command === "plan" && !args.length)) {
    const services = {
      CliError, projectHostname, publicEvidenceUrl, websiteSummary, configHome: dirname(credentialsPath()),
      request: (path, init) => scopedRequest(options, "/api/dashboard" + path, init),
    };
    if (agent) return agentCommand(parsed, services);
    await resolveBinding(parsed, services);
    if (isImprovementCommand(parsed)) return improvementCommand(parsed);
  }
  if (options.project || options.url || (options.organization && !["portfolio", "discovery", "discovery-record"].includes(command)))
    throw new CliError("invalid_arguments", "--project and --url are supported by improvement actions; --organization is also supported by portfolio and Discovery commands.", 2);
  switch (command) {
    case "login": return { authenticated: true, ...(await login(options.api)) };
    case "logout": await deleteCredentials(); return { authenticated: false };
    case "whoami": return whoami(options.api);
    case "portfolio": return portfolio(options.api, options.organization);
    case "discovery": return discovery(options.api, options.organization);
    case "discovery-record": return recordDiscovery(options.api, options.input, options.organization);
    case "capabilities": return withMcp(options, (client) => client.listTools());
    case "customer-zero": return withMcp(options, (client) => client.getCustomerZeroEvidence());
    case "audit":
      if (args.length !== 1) throw new CliError("invalid_arguments", "Usage: d2a audit <public-url>", 2);
      return withMcp(options, (client) => client.auditApp(args[0]));
    case "audit-status":
      if (args.length !== 1) throw new CliError("invalid_arguments", "Usage: d2a audit-status <audit-id>", 2);
      return withMcp(options, (client) => client.getAuditResult(args[0]));
    case "plan":
      if (args.length !== 1) throw new CliError("invalid_arguments", "Usage: d2a plan <audit-id>", 2);
      return withMcp(options, (client) => client.createDistributionPlan(args[0]));
    default: throw new CliError("unknown_command", `Unknown command: ${command}`, 2);
  }
}

try {
  const parsed = parseArgs(process.argv.slice(2));
  const result = await execute(parsed);
  if (parsed.options.version || parsed.options.help || !parsed.command) process.stdout.write(`${result.text}\n`);
  else if (isDiscoveryWork(parsed) && !parsed.options.json)
    process.stdout.write(`${renderWork(result)}\n`);
  else if (isAgentCommand(parsed) && !parsed.options.json)
    process.stdout.write(`${renderAgentResult(result)}\n`);
  else if (isImprovementCommand(parsed) && !parsed.options.json)
    process.stdout.write(`${renderImprovementResult(parsed.command, parsed.args, result, parsed.options)}\n`);
  else process.stdout.write(`${JSON.stringify(result, null, parsed.options.json ? 0 : 2)}\n`);
} catch (error) {
  const known = error instanceof CliError ? error : new CliError("unexpected_error", error instanceof Error ? error.message : "Unexpected failure.");
  process.stderr.write(`${JSON.stringify({ error: { code: known.code, message: redactErrorMessage(known.message), retryable: known.retryable } })}\n`);
  process.exitCode = known.exitCode;
}
