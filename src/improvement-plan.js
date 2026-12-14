// Presentation only: priorities, eligibility and verification belong to the server.
const clean = (value) => String(value ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
const oneLine = (value) => clean(value).replace(/[\r\n\t]+/g, " ");
const titleCase = (value) => clean(value).replaceAll("-", " ");
// Local-only presentation marker cannot be forged by a JSON API response.
export const listingRecheckMarker = Symbol("listing-recheck");
export const listingFreshnessUnknownMarker = Symbol("listing-freshness-unknown");
// Internal marker, never accepted from a JSON response, for preserving the
// server's read-only context in human `next` output without changing JSON.
export const readOnlyNextMarker = Symbol("read-only-next");
// Local presentation wrapper for a human action view from a single plan snapshot.
export const actionPlanMarker = Symbol("action-plan");

export function nextImprovementAction(plan) {
  const actions = plan.actions.filter((action) => action.status !== "verified" && action.status !== "dismissed");
  return actions.find((action) => action.status === "in-progress" || action.status === "awaiting-approval") ?? actions[0] ?? null;
}

// The server identifies which verified parent checks require attention. Keep
// this separate from open actions: a recheck is not a new, unverified task.
export function listingChecksAvailable(plan) {
  return Array.isArray(plan.profileChecksNeeded) && plan.profileChecksNeeded.every((check) =>
    check && typeof check.label === "string" && typeof check.actionId === "string" &&
    /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(check.actionId));
}
// VerificationKind is not public; recognize only explicit directory evidence.
export function isDirectoryCheck(action) {
  if (action.kind === "directory" || action.verification?.requiresRegistryIdentityConfirmation === true) return true;
  try {
    const url = new URL(action.verifiedUrl ?? "");
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      url.hostname === "registry.modelcontextprotocol.io" && url.pathname === "/v0.1/servers";
  } catch { return false; }
}
export function listingRechecks(plan) {
  return (Array.isArray(plan.profileChecksNeeded) ? plan.profileChecksNeeded : [])
    .filter((check) => check && typeof check.label === "string" && typeof check.actionId === "string" &&
      /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(check.actionId) &&
      plan.actions.some((item) => item.id === check.actionId && item.status === "verified"));
}

export function credentialOriginMatches(credentials, api, defaultApi = "https://deploytoagents.com") {
  // An environment token is deliberately supplied for this execution (CI/tests).
  if (credentials.environment) return true;
  try { return new URL(credentials.api ?? defaultApi).origin === new URL(api).origin; }
  catch { return false; }
}

export function improvementDashboardUrl(api, hostname, actionId, organization) {
  const url = new URL("/dashboard", api);
  url.searchParams.set("project", hostname);
  url.searchParams.set("view", "suggestions");
  if (actionId) url.searchParams.set("action", actionId);
  if (organization) url.searchParams.set("workspace", organization);
  return url.toString();
}

function discoveryResultsUrl(api, hostname, organization) {
  const url = new URL("/dashboard", api);
  url.searchParams.set("project", hostname);
  url.searchParams.set("view", "evidence");
  if (organization) url.searchParams.set("workspace", organization);
  return url.toString();
}

function renderAction(action, options, { full = false, message, readOnly = false, recheck = false, freshnessUnknown = false } = {}) {
  const lines = [
    `${clean(action.title)}`,
    `Project: ${clean(options.project)} | ${recheck ? "Last checked · recheck needed" : freshnessUnknown ? "Last checked · freshness unknown" : titleCase(action.status)} | ${titleCase(action.priority)} priority`,
    `Action: ${clean(action.id)}`,
    `Why: ${clean(action.reason)}`,
  ];
  if (recheck) lines.push("Last checked · recheck needed: fresh evidence is needed to refresh suggestions. The last recorded result remains available; this does not mean the listing disappeared.");
  else if (freshnessUnknown) lines.push("The recheck information is unavailable from this server; review the last recorded result before relying on it.");
  if (action.effort) lines.push(`Effort: ${clean(action.effort)}`);
  if (readOnly) lines.push("Read-only project: you can review this action, but an owner, admin or operator with access must make changes.");
  if (action.previewOnly) lines.push("Unsaved suggestion: view-only preview; an editor can open the plan when the project is writable.");
  if (action.feasibility === "review-required") lines.push("Review required: confirm the destination and its rules before acting.");
  if (action.status === "awaiting-approval") lines.push("Waiting for owner approval. This status does not authorize publication.");
  if (message) lines.push(clean(message));
  if (action.verificationMessage && action.verificationMessage !== message) lines.push(clean(action.verificationMessage));
  if (action.verifiedAt) lines.push(`Last verified: ${clean(action.verifiedAt)}`);
  if (action.verifiedUrl) lines.push(`${recheck || freshnessUnknown ? "Last recorded result" : "Verified result"}: ${clean(action.verifiedUrl)}`);
  if (action.historicalVerifiedUrl || action.historicalVerifiedAt || action.historicalVerificationMessage) {
    lines.push("Historical directory evidence (not currently verified):");
    if (action.historicalVerifiedAt) lines.push(`Previously recorded: ${clean(action.historicalVerifiedAt)}`);
    if (action.historicalVerifiedUrl) lines.push(`Previous listing: ${clean(action.historicalVerifiedUrl)}`);
    if (action.historicalVerificationMessage) lines.push(clean(action.historicalVerificationMessage));
  }
  const comparison = action.measurementComparison;
  if (comparison && Array.isArray(comparison.cohorts) && comparison.cohorts.length) {
    lines.push("", "Observed before/after (not evidence of causation):");
    if (comparison.checkedAt) lines.push(`Implementation checked: ${clean(comparison.checkedAt)}`);
    if (comparison.sampleScope) lines.push(clean(comparison.sampleScope));
    if (comparison.caveat) lines.push(clean(comparison.caveat));
    if (comparison.omittedCohorts > 0) lines.push(`${clean(comparison.omittedCohorts)} additional compatible ${comparison.omittedCohorts === 1 ? "cohort is" : "cohorts are"} not shown here.`);
    if (full) {
      for (const cohort of comparison.cohorts) {
        lines.push("", `Question: ${clean(cohort.prompt)}`,
          `Provider/model: ${clean(cohort.surface)} / ${clean(cohort.model)} | Intent: ${clean(cohort.intentLevel)} | Measurement version: ${clean(cohort.measurementVersion)}`,
          `Fingerprint: ${clean(cohort.promptFingerprint)}`);
        for (const [label, sample] of [["Before", cohort.before], ["After", cohort.after]]) {
          if (!sample) continue;
          lines.push(`${label}: runs=${clean(sample.runs)}, mentions=${clean(sample.mentions)} (including recommendations), recommendations=${clean(sample.recommendations)}`);
          for (const observation of sample.observations ?? [])
            lines.push(`  ${clean(observation.observedAt)} | ${clean(observation.outcome)} | ${clean(observation.id)}`);
          if (sample.omittedObservations > 0) lines.push(`  ${clean(sample.omittedObservations)} additional ${sample.omittedObservations === 1 ? "observation" : "observations"} omitted.`);
        }
      }
    } else lines.push("Use action show for the separate questions, model samples and observation IDs.");
    lines.push(`Explore retained results: ${discoveryResultsUrl(options.api, options.project, options.organization)}`);
  }
  if (full) {
    if (action.instructions?.length) {
      lines.push("", "Steps:", ...action.instructions.map((step, index) => `${index + 1}. ${clean(step)}`));
    }
    if (action.evidence?.length) {
      lines.push("", "Evidence:", ...action.evidence.map((source) => `- ${clean(source.label)}: ${clean(source.url)}`));
    }
    if (action.destinationUrl) lines.push(`Destination: ${clean(action.destinationUrl)}`);
    if (action.verification?.description) lines.push(`Verification: ${clean(action.verification.description)}`);
    if (action.verification?.supported === false) lines.push("Automatic verification is not available for this action. It cannot be marked verified manually.");
    if (action.agentPrompt) lines.push("", "Instructions for your agent:", clean(action.agentPrompt));
  } else {
    lines.push(`Details: d2a action show ${clean(action.id)} --project ${clean(options.project)}${options.organization ? ` --organization ${clean(options.organization)}` : ""}`);
  }
  if (action.measurementStatus) lines.push(`Discovery observations: ${titleCase(action.measurementStatus)} (separate from implementation; no causation implied).`);
  lines.push(`Dashboard: ${improvementDashboardUrl(options.api, options.project, action.id, options.organization)}`);
  return lines.join("\n");
}

export function renderImprovementResult(command, args, result, options) {
  if (command === "action") {
    if (result?.[actionPlanMarker] === true)
      return renderAction(result.action, options, { full: true, readOnly: result.readOnly,
        recheck: result.recheck, freshnessUnknown: result.freshnessUnknown });
    return renderAction(result.action ?? result, options, { full: args[0] === "show", message: result.message });
  }
  if (command === "next") {
    if (result?.[readOnlyNextMarker] === true) return renderAction(result.action, options, { readOnly: true });
    if (result?.[listingFreshnessUnknownMarker] === true) return renderAction(result.action, options, { readOnly: result.readOnly, freshnessUnknown: true });
    if (result?.[listingRecheckMarker] === true) {
      const { check, readOnly, verification, verifiedAt, verifiedUrl } = result;
      const suffix = ` --project ${clean(options.project)}${options.organization ? ` --organization ${clean(options.organization)}` : ""}`;
      const lines = [
        `Review your listing check: ${oneLine(check.label)}`,
        "Fresh evidence is needed to refresh suggestions. The last recorded result remains available; this does not mean the listing disappeared.",
        `Review: d2a action show ${check.actionId}${suffix}`,
      ];
      if (verifiedAt) lines.push(`Last verified: ${oneLine(verifiedAt)}`);
      if (verifiedUrl) lines.push(`Last recorded result: ${oneLine(verifiedUrl)}`);
      if (readOnly) lines.push("An owner, admin or operator can run the check; this project is read-only for you.");
      else if (verification?.supported === true && verification?.requiresUrl === false)
        lines.push(`Recheck after review: d2a action verify ${check.actionId}${suffix}`);
      else lines.push("Review the action for its exact verification instructions.");
      lines.push("No verification was started.", `Dashboard: ${improvementDashboardUrl(options.api, options.project, check.actionId, options.organization)}`);
      return lines.join("\n");
    }
    return result ? renderAction(result, options) :
      `No action is ready to start for ${clean(options.project)}.\nReview your plan for waiting actions and listing rechecks.\nDashboard: ${improvementDashboardUrl(options.api, options.project, undefined, options.organization)}`;
  }
  const summary = result.summary;
  const waiting = result.actions.filter((action) => action.status === "awaiting-approval").length;
  const checks = listingRechecks(result);
  const checksById = new Set(checks.map((check) => check.actionId));
  const unknownListingFreshness = !listingChecksAvailable(result) && result.actions.some(action => action.status === "verified");
  const lines = [
    `${clean(result.productName)} — improvement plan`,
    `Project: ${clean(result.hostname)}`,
    `${summary.open} open | ${summary.inProgress} in progress | ${waiting} awaiting approval | ${summary.verified} last verified${checks.length ? ` (${checks.length} need recheck)` : ""} | ${summary.dismissed} dismissed`,
  ];
  if (result.readOnly) lines.push("Read-only project: you can inspect the plan, but cannot change its actions.");
  if (unknownListingFreshness) lines.push("Directory recheck information is unavailable. Some verified actions may be listing checks; inspect their last recorded evidence before relying on it.");
  if (checks.length) {
    lines.push("", "Listings need fresh evidence before suggestions can be refreshed. Last recorded results remain available; this does not mean a listing disappeared.");
    for (const check of checks) lines.push(`- ${oneLine(check.label)}: d2a action show ${check.actionId} --project ${clean(options.project)}${options.organization ? ` --organization ${clean(options.organization)}` : ""}`);
    lines.push(result.readOnly ? "An owner, admin or operator can run the check." : "Review the listing check and verify it explicitly; no check was started.");
  }
  if (command === "plan") {
    lines.push("", ...result.actions.map((action) =>
      `[${action.previewOnly ? "Unsaved suggestion" : checksById.has(action.id) ? "Last checked · recheck needed" : unknownListingFreshness && isDirectoryCheck(action) && action.status === "verified" ? "Last checked · freshness unknown" : titleCase(action.status)}] ${titleCase(action.priority)} · ${clean(action.title)}\n  ${clean(action.id)} · ${clean(action.effort)}${(checksById.has(action.id) || unknownListingFreshness && isDirectoryCheck(action) && action.status === "verified") && action.verifiedAt ? ` · Last verified: ${oneLine(action.verifiedAt)}` : ""}`));
    if (!result.actions.length) lines.push("No improvement actions are available yet.");
    if (result.references?.length) lines.push(`\n${result.references.length} consulted sources are reference material, not publication tasks.`);
  }
  const next = nextImprovementAction(result);
  if (next) lines.push("", `Next: ${clean(next.title)}`, `d2a action show ${clean(next.id)} --project ${clean(options.project)}${options.organization ? ` --organization ${clean(options.organization)}` : ""}`);
  else lines.push("", "No action is ready to start. Check waiting actions or future discovery results.");
  lines.push(`Dashboard: ${improvementDashboardUrl(options.api, options.project, undefined, options.organization)}`);
  return lines.join("\n");
}
