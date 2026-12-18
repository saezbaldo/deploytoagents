const ai = new Set(["chatgpt","perplexity","claude","gemini","grok","copilot"]);
const channels = new Set([...ai,"campaign","internal","other","unknown","conflict"]);
const guideLabel = value => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,79}$/.test(value);
const count = n => Number.isSafeInteger(n) && n >= 0;

export function validateSiteFilters({channel,guide}, fail) {
  if (channel !== undefined && !channels.has(channel)) fail("Use a supported --channel.");
  if (guide !== undefined && !guideLabel(guide)) fail("Use a guide slug.");
}

export function trackingStatus(data, hostname) {
  if (data?.hostname !== hostname || typeof data.traffic?.installed !== "boolean") return undefined;
  const installed = data.traffic.installed;
  return { installed, ...(!installed && hostname !== "deploytoagents.com" ? {
    recommendation: "Enable tracking (recommended). In Project overview > Website traffic, install the script once in your site template to see visited URLs, referring sites and AI referrals. If already installed, check the test page before adding another copy."
  } : {}) };
}

export async function siteViews(project, filters, {request,CliError}) {
  const {hostname} = project;
  let data;
  try {
    data = await request("/site-views?" + new URLSearchParams({hostname}));
  } catch (e) {
    // A disabled feature and a missing project deliberately share a response.
    // Never echo arbitrary collector errors or try another workspace.
    if (e.httpStatus === 404) throw new CliError("site_views_unavailable","Measurement is disabled or the project is unavailable.");
    if (e.httpStatus === 403) throw new CliError("insufficient_permissions","Site measurement access denied.");
    if (e.httpStatus === 401) throw new CliError("not_authenticated","Sign in to read site measurement.",3);
    throw new CliError("site_views_failed","Could not read site measurement.",1,!!e.retryable);
  }

  const invalid = () => { throw new CliError("invalid_response","Invalid project measurement response."); };
  if (data?.hostname !== hostname || typeof data.site !== "string" || !/^[a-f0-9]{64}$/.test(data.site) ||
      (data.organizationId !== undefined && data.organizationId !== project.organizationId) ||
      (data.productId !== undefined && data.productId !== project.productId)) invalid();
  function rows(group, cohort) {
    if (!Array.isArray(group?.rows) || group.rows.length > 500 || typeof group.truncated !== "boolean") invalid();
    const keys = new Set();
    return group.rows.map(row => {
      if (!channels.has(row?.channel) || (row.guide !== "" && !guideLabel(row.guide)) || row.guide === data.site) invalid();
      const {channel,guide,test,views,lastSeen,registrations,activations} = row;
      const key = JSON.stringify([channel,guide,cohort ? null : test]);
      if (keys.has(key)) invalid();
      keys.add(key);
      if (cohort) {
        if (!count(registrations) || !count(activations) || activations > registrations) invalid();
        return {channel,guide,registrations,activations,activationRate:registrations ? activations / registrations : null};
      }
      if (typeof test !== "boolean" || !count(views) || typeof lastSeen !== "string" ||
          !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(lastSeen) || !Number.isFinite(Date.parse(lastSeen))) invalid();
      return {channel,guide,test,views,lastSeen};
    }).filter(row => (!filters.channel || row.channel === filters.channel) && (!filters.guide || row.guide === filters.guide));
  }
  const sum = (items, field) => {
    const result = items.reduce((n,row) => n + row[field],0);
    if (!count(result)) invalid();
    return result;
  };
  const fromAI = row => ai.has(row.channel);
  const views = rows(data,false);
  const live = views.filter(row => !row.test);
  const tests = views.filter(row => row.test);
  let attribution = {available:false};
  if (data.attribution != null) {
    if (hostname !== "deploytoagents.com" || data.attribution.daysUtc !== 30) invalid();
    const entries = rows(data.attribution,true);
    const totals = items => {
      const registrations = sum(items,"registrations"), activations = sum(items,"activations");
      return {registrations,activations,activationRate:registrations ? activations / registrations : null};
    };
    attribution = {available:true,daysUtc:30,truncated:data.attribution.truncated,rows:entries,
      totals:totals(entries),ai:totals(entries.filter(fromAI))};
  }
  return {schemaVersion:1,hostname,daysUtc:30,tracking:trackingStatus(data,hostname),filters:{channel:filters.channel,guide:filters.guide},
    pageViews:{truncated:data.truncated,rows:live,total:sum(live,"views"),ai:sum(live.filter(fromAI),"views")},
    tests:{truncated:data.truncated,rows:tests,total:sum(tests,"views")},attribution,
    interpretation:"Views may repeat. Registrations use first consented entry. Activation means first project saved in the initial workspace. Browser signals do not establish causation."};
}

export function renderSiteViews({hostname,pageViews,tests,attribution:a,interpretation,tracking}) {
  const partial = group => group.truncated ? " (partial)" : "";
  const label = row => row.channel + " · " + (row.guide || "No guide");
  const rate = row => row.activationRate === null ? "—" : (100*row.activationRate).toFixed(1)+"%";
  const summary = row => row.registrations + " registrations · " + row.activations + " activations · " + rate(row);
  return [hostname + " · 30 UTC days",
    ...(tracking?.recommendation ? [tracking.recommendation] : []),
    "Page views" + partial(pageViews) + ": " + pageViews.total + " · AI " + pageViews.ai,
    ...pageViews.rows.map(r => label(r) + " · " + r.views + " · " + r.lastSeen),
    "Test views" + partial(tests) + ": " + tests.total,
    ...tests.rows.map(r => label(r) + " · " + r.views + " · " + r.lastSeen),
    ...(a.available ? ["Attribution" + partial(a) + ": " + summary(a.totals), "AI · " + summary(a.ai),
      ...a.rows.map(r => label(r) + " · " + summary(r))] : ["Attribution unavailable."]),
    interpretation].join("\n");
}
