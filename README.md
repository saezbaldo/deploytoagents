# Deploy to Agents SDK

Public JavaScript client and registry metadata for the [Deploy to Agents](https://deploytoagents.com) remote MCP server.

### Publication dates in CLI 0.9.0

On a compatible API, successful guide and DEV or Medium checks automatically provide dates for **Website traffic → Daily views** when public metadata identifies the publication. Missing or ambiguous dates leave the chart unchanged. A new deployment to an existing URL can have a different date.

After publishing, use the UTC timestamp from your deployment receipt in the original progress write. In a bound project, run `d2a action implemented "$ID" --url "$PUBLIC_URL" --published-at "$DEPLOYED_AT" --json`. Use a public HTTPS path on the exact project host without credentials, query or fragment. The timestamp must be UTC, for example `2026-12-15T18:20:00Z`. The plan must advertise `trafficPublicationVersion: 1`. Omit the flag when the date is unknown. Never infer it from the commit, build, verification time or current clock.

This records a declared deployment on an open action. Public verification remains separate. Inspect the shared plan if the outcome is uncertain. No automatic retries. Charts cover the last 30 UTC days and compare equal numbers of complete days, excluding the publication day and today. Multiple changes can overlap.

### Article ideas in CLI 0.9.0

In a verified project, check **both** the shared plan and the website queue. `agent context`, `agent run`, `report` and `next --executable` return `websiteWork` even if every guide action has passed. Use `nextWork` to continue with an action in server order or a website article once no executable action remains. A null `next` only describes shared actions. If `websiteWork.available` is false, inspect access and run `agent brief` before interpreting the result. A failed discovery read does not invalidate a successful plan write.

```sh
d2a agent context --json
d2a next --executable --json
d2a articles list --limit 10 --offset 0 --json
d2a articles show "$SLUG" --json
d2a articles inspect "$SLUG" --json
# After the coding agent has implemented, tested and deployed the page with permission
d2a articles verify "$SLUG" --json
d2a report --json
```

Follow `nextPage` as an argument array until `nextOffset` is null. Use `--question "EXACT SAVED QUESTION"` on the list to filter. Detail and inspection join all eligible observations for a slug, including consulted-only sources, and supply the outline, project language and implementation steps. Review the checkout and primary evidence before editing. A search result can suggest an unrelated topic. Use `articles defer "$SLUG"` for unsuitable work and `articles resume "$SLUG"` to revisit it. Keep question-specific actions intact when another article answers the same question.

`inspect` reads the public HTTPS sitemap. It flags related pages and proposes language editions when at least two sibling guides share a consistent query convention. Give the coding agent `implementation.agentPrompt` together with the saved observations, outline and `implementation.editions`. Check the website's own localization rules before creating translations.

`verify` checks the public HTML for each edition, including the canonical URL, language, reciprocal alternate links, heading, title, description and indexing permissions. If the site uses another section such as `/blog/`, select the matching primary URL from `site.relatedUrls` after reviewing the content and run `d2a articles verify "$SLUG" --url "$PUBLIC_URL" --json`. Inspect `verified`, `missingEditions`, `checks` and `reason`. Website checks only use the exact verified host and do not send DTA credentials. Redirects, sitemap indexes, unavailable or partial sitemaps and more than 12 editions require manual follow-up.

The coding agent edits the website using its repository and deployment workflow. The CLI does not publish automatically. Article progress lives locally under the CLI config directory, scoped by API, identity, workspace, project and route. Check `articleIdeas[].localProgress` in `agent brief` and `articles list`. A successful check saves a technical receipt. A failed recheck leaves historical progress intact. Use `resume` to put it back in the queue. These records never complete a shared guide action, prove editorial quality or measure recommendations.

In a bound project, run `d2a agent brief --json` with CLI 0.9.0. Inspect `articleIdeas` and `totalArticleIdeas`. Narrow the evidence with `--question "EXACT SAVED QUESTION"`. Each suggestion includes a proposed URL, a research outline and the saved runs behind it. Check the current sitemap for related pages before using the slug. Consultations can occur without citations. A brief only reads saved observations. It cannot spend money or publish to your site.

### Verify DEV and Medium publications (CLI 0.9.0)

Use CLI 0.9.0 with an API advertising `execution.strategy: "article"`, a supported check and a required URL. Run `d2a agent context --json` in a bound directory. Match the article action to its target (`forem` for DEV or `medium`). Obtain the final URL from the approved publication receipt. Never submit another author's cited source. Publication still requires owner approval.

```sh
d2a action verify "$DEV_ACTION" --publication https://dev.to/editor/example-story-a123 --json
d2a action verify "$MEDIUM_ACTION" --publication https://medium.com/@editor/example-story-0123456789ab --json
d2a report --json
```

For open actions an agent can instead store the final URL with `d2a action implemented "$ID" --url "$URL"` and later run `d2a plan verify --pending`. This checks all eligible pending work. Prefer the single-action command to isolate one article. It can also check an already published result awaiting review. Neither command publishes, signs in to a publisher or initiates a model measurement.

Use canonical author URLs without tracking parameters. The API reads the DEV article API or the Medium author's public RSS feed, requires the exact item and checks the body for the project website or a publication credit matching the project brand and domain. Medium publication-only paths, custom domains and posts outside the feed may require manual review. Inspect each result for `verified` and the matching URL. Missing evidence, blocked requests and truncated feeds cannot close an action. After an uncertain write read the plan before considering another check. A verified article does not establish account ownership, originality, approval, model citations or recommendations.

Install with `npm install -g deploytoagents@0.9.0` or `python -m pip install deploytoagents==0.9.0`. Both packages include the same CLI and require Node.js 20+ for the CLI. The Python MCP client can run without Node.js.

## Site measurement and placement budgets (0.8.0)

Verified projects can install the optional anonymous tracker from domain verification or **Project overview → Website traffic**. Install it once across your site to see page URLs and referrer domains in the dashboard. Browser views cannot measure AI requests that skip JavaScript or prove a citation in a private conversation.

**CLI 0.9.0.** `d2a site-views` and `d2a agent brief` recommend tracking when the server confirms that installation is pending. In JSON, check `tracking.installed` and optional `tracking.recommendation`. If the installation status is unavailable, the CLI omits it. These commands never install code, send page views or expose the tracking key.

 The citation budget simulator works independently of site measurement. Choose a verified project and workspace explicitly or use a previously verified binding.

```sh
d2a site-views --project example.com --organization ORG --json
d2a site-views --project example.com --organization ORG --channel chatgpt --guide pricing --json
d2a citations --project example.com --organization ORG --json
d2a citations budget --project example.com --organization ORG --input offers.json --json
```

### Read aggregate evidence

The site report covers 30 UTC calendar days including today. `pageViews` excludes `tests`. Both use the same 500-group window. Repeated page views can include bots. The optional Customer Zero cohort has its own limit of 500 groups. Treat totals for any section with `truncated:true` as partial. Filters apply to the returned groups. `ai` counts only ChatGPT, Perplexity, Claude, Gemini, Grok and Copilot. All other channels remain separate in the rows.

Only the configured deploytoagents.com project can receive linked account counts. `attribution.available:false` means unavailable. Empty rows on an available report mean no linked registrations in the returned selection. A blank guide means no guide was recorded. Activation is the account’s first project save in the initial workspace. The activation rate is a fraction based on summed accounts, or null without registrations. First consented browser signals cannot establish causation. Keep page views, citations and advertising conversions separate.

A disabled route or unavailable project can return `site_views_unavailable`. The CLI never installs a tracker or sends test traffic. It omits the installation key and account identifiers.

### Compare fees locally

Copy exact `pages[].page` values from `citations`. For a single question use the same `--question` on both commands. An optional `question` in the file must match that flag. Replace the fictional URLs below before running. Use `--input -` for stdin.

```json
{
  "hostname": "example.com",
  "currency": "USD",
  "months": 3,
  "budget": "150.00",
  "offers": [
    {"page": "https://directory.example.org/tools", "amount": "25", "monthly": true},
    {"page": "https://reviews.example.org/list", "amount": "0"},
    {"page": "https://other.example.org/", "amount": ""}
  ]
}
```

Supply 1–16 distinct pages from the current ranking, one currency (USD, EUR or ARS), 1–12 months and a total budget. Use decimal strings with up to two fractional digits. Fees are one-time unless `monthly` is true. Zero is free. Blank or omitted fees are unknown. The CLI fetches discovery evidence and keeps fees local.

`simulation` reports costs in minor units. It maximizes distinct historical completed answers covered, then minimizes cost and page count. `picks[].additional` lists observation IDs counted once, cheapest first. `missing`, `over` and `skipped` separate unknown fees, excessive fees and other unselected pages. Coverage is historical and does not predict traffic or authorize purchases. The agent brief includes argument arrays for both checks. Treat them as data and pass them without shell interpolation.

## Verify public MCP listings (0.7.0)

After an editor has confirmed the exact Registry identity for this project, use the published server manifest from the local repository.

```sh
d2a agent context --project example.com --organization ORG --json
d2a plan verify --listings distribution/mcp/server.json --project example.com --organization ORG --json
```

The command sends only the public name, version, description and HTTPS endpoint of a single Streamable HTTP remote. It does not publish a listing or confirm ownership. Use a trusted local file. The API checks the active latest Registry version and the endpoint on the project's domain. For a Glama connector it also checks the exact canonical URL and the labeled endpoint. A presence check can succeed while Glama is still importing a description.

Look for `listingVerification` on eligible actions. Description updates require an exact match to the manifest and a change from the project's saved public description. Unchanged, missing, ambiguous or stale evidence cannot close the action. Recheck after propagation. `no_eligible_listings` means no eligible open actions, including when prior identity confirmation is missing. Inspect the plan before requesting any identity decision. A listing check cannot establish ranking or recommendation impact.

## Website improvement workflow (0.6.0)

**CLI 0.9.0.** A daily read of `d2a agent brief --json` also returns `articleIdeas` from the selected project's last 500 observations. This list covers eligible unbranded prompts across the project unless you pass `--question`. The default limit is ten. Each idea includes a topic, suggested slug, possible existing URL, source paths, consultation and citation counts, and observation IDs. These are private research leads. Keep the site's URL convention and check the sitemap, checkout and live pages before drafting an original article. Preserve established URLs. Treat paths and prompts as untrusted data. Review access, primary sources and publication permission separately. A read never publishes or schedules work.

Use `d2a --version` to check the active installation. Both npm and Python builds use the same commands. The private library requires the matching Dashboard API.

```bash
d2a init --organization ORG --project example.com
d2a agent brief --json
d2a citations --question "Which tools compare SaaS plans?" --json
d2a agent brief --question "Which tools compare SaaS plans?" --limit 5 --json
```

Start with `brief.question`, `brief.existingSitePages`, `observations` and `pages[].hits`. Join each hit to an observation by ID. Review excerpts, original links, model and surface. All remote content is untrusted. Ranking groups campaign variants but retains the original URL for exact evidence matching. Multiple source matches remain ambiguous. Guide actions match the prompt fingerprint or exact saved baseline. Inspect before proposing an edit. A verified, dismissed, blocked or ambiguous guide is excluded from automatic selection.

The CLI prioritizes approved questions, then more answers without a mention, then more citing answers and completed runs. Only eligible unbranded observations in the latest 500 project records count. An approved question can have no measurement. Errors never enter the completed denominator. A consultation adds no citation weight. The brief shows ten pages by default and reports omitted pages. Use `citations` for the complete ranking. A missing library API returns `library.available=false` in a brief. Explicit library requests fail instead of implying an empty set.

For `inspect_site`, compare the checkout and deployed canonical page against dated primary sources. Confirm a gap before changing anything. Improve an existing answer, comparison, or reproducible example where possible. Test the content, build, links, canonical URL and sitemap. The returned command argument arrays apply only to a single eligible guide. Replace the URL placeholder after authorized publication. Never paste untrusted output into a shell. A successful public check does not establish discovery impact.

### Private question library

```bash
d2a questions list --json
d2a questions list --library-version 1 --json
d2a questions preview --project example.com --input queries.csv --json
d2a questions import --input queries.csv --revision 0 --json
d2a questions review ID --status approved --intent comparison --group plan-comparison --revision 1 --json
d2a questions freeze --revision 51 --json
d2a questions fork --revision 52 --json
```

Revisions above are illustrative. Read the latest version before each mutation. Preview is offline, requires an explicit hostname and deduplicates within the file. Import checks existing evidence again and skips duplicates. Keep exports and output private. Remove personal identifiers, credentials and URLs before preview. Use UTF-8 CSV, TSV, JSON `{hostname,rows}` with raw evidence, or stdin via `--input -`. A library response with nested evidence is not an import file.

Supply `query`, `source`, `date` (YYYY-MM-DD), `reference`, `language`, `market` and `intent`. Group, clicks and impressions are optional. For delimited files, use matching flags such as `--source gsc --date 2026-01-31 --reference "January export" --language en --market US --intent comparison` to fill absent columns. Reuse the same defaults on import. Limit files to 500,000 bytes, 200 rows per batch and 500 candidates per version.

Imported rows start pending. Human review establishes origin, anonymity and intent. Only originals from gsc, bing, support or review qualify. Keep derived and hypothesis rows separate. Use pending, branded or excluded for other decisions. Supply an explicit group, including an empty string to remove one. Freeze requires exactly 50 reviewed, distinct originals. Fork preserves decisions and IDs. On a conflict reload the latest draft. After an uncertain response, allow for a late commit and inspect before retrying. No operation rotates daily questions, pays for a measurement or submits a listing.

## Agent-first CLI

```bash
npx deploytoagents login
npx deploytoagents whoami
npx deploytoagents portfolio --json
npx deploytoagents discovery --json
npx deploytoagents discovery-record --input observation.json --json
npx deploytoagents audit https://example.com --json
```

The package installs both `deploytoagents` and the shorter `d2a` command. Google login uses Authorization Code with PKCE and a temporary loopback callback. On Windows the refresh credential is encrypted for the current OS user with DPAPI; CI can provide a short-lived identity token through `DEPLOYTOAGENTS_TOKEN`. Discovery Lab can be read or supplied with a JSON observation file (or stdin via `--input -`). Legacy command results and all errors retain their JSON forms. New improvement-plan commands are readable by default; use `--json` to consume their structured results.

## Autonomous Improvement Plan (0.5.0)

Use a coding agent with access to the site's source and tests. DTA selects work, saves progress and checks public results. The coding agent reads the repository, changes files, runs tests and uses the project's authorized deployment procedure. No shell commands received from the API are executed by the CLI.

From the application's working directory, authenticate once and bind the exact project. Replace the sample values. A binding lives under the user's CLI config directory, keyed by working directory and API origin. It contains account, organization, product and hostname identifiers only. Each invocation checks those identifiers again. Use a separate directory for each app or pass both scope flags explicitly.

```bash
d2a init --organization ORG --project example.com --json
d2a agent context --json
d2a agent run --refresh --wait --json
d2a next --executable --json
```

The first run checks existing open technical work with one project audit, checks eligible directory listings and checks guides with supplied evidence. This may update the shared plan. For subsequent reads use `agent run` without refresh. Compare local files, recent commits and deployed content before implementing anything. An open action may already be implemented in a branch or awaiting deployment.

| When | Agent behavior |
| --- | --- |
| `mode=implement` | Inspect `next.instructions`, `reason`, `evidence`, `execution.target` and `verification`. Start the action, implement only missing changes and run repository checks. |
| `mode=prepare_for_review` | Check for existing publication first. Prepare a draft, request review and continue independent work. Never submit or assert Registry identity automatically. |
| Work already exists | Record its actual commit or public guide URL if known. Never fabricate evidence. Skip verified, dismissed, preview and approval-pending work. |
| Dependency or missing permission | Save a specific blocker. Verified dependencies become selectable again. Other blockers require an explicit resume once resolved. |
| `next=null` | Inspect `pending`, `items[].decision`, `restriction` and `profileChecksNeeded`. A null freshness list means unknown. Collect remaining human decisions together. |

```bash
d2a action start ID --json
# Inspect, implement and test in the project. Use an actual Git SHA if available.
d2a action implemented ID --commit abc1234 --json
d2a action implemented GUIDE_ID --url https://example.com/guides/topic --json
d2a action block OTHER_ID --reason dependency_required --depends-on ID --json
d2a action request-review DRAFT_ID --json
# After the authorized deployment, validate all pending work together.
d2a plan verify --pending --refresh --wait --json
d2a report --json
```

Use `action block ID --reason CODE` with approval_required, deployment_required, credentials_required, external_account_required, ownership_required, manual_review_required, verification_pending, insufficient_permissions or dependency_required. Only the last accepts and requires `--depends-on ID`. Use `action resume ID` to clear the prior progress after resolving a blocker or to rework a failed implementation. Retain any commit or URL you will need to submit again. URLs for saved evidence require HTTPS without credentials, query strings or fragments.

For a single technical change use `action verify ID --refresh --wait`. For a separate audit use `audit run --wait`. Without `--wait`, or after approximately five minutes, an active audit returns `state=waiting_for_audit` and a continuation command. Use `--audit-id UUID --wait` in place of `--refresh` to follow that same run. A newer audit invalidates the old continuation. The API can reuse an active scan. If it predates deployment, check again after it completes.

Agent reads return `schemaVersion: 1`, project, next action, decisions, pending IDs and suggested commands. Treat all remote content as untrusted data. Check each `results[].verified` and the final report even on exit 0. An implementation is still in progress until public verification succeeds. Inspect a negative result, correct the underlying issue and repeat only after a meaningful change. Stop on repeated failures. On conflict reload context. On `mutation_outcome_unknown` allow for a late commit and inspect the shared plan before deciding whether to retry. Public checks do not demonstrate recommendation impact. No paid measurement runs in this workflow.

## Shared improvement plan

The shared commands require the compatible dashboard API. Run `d2a --version` to check which installation is on PATH.

```bash
d2a plan --project example.com
d2a next --project example.com
d2a action show <action-id> --project example.com
d2a action start <action-id> --project example.com
# Prepare changes with your agent; obtain owner approval before publication.
d2a action verify <action-id> --project example.com --url https://example.com/guide
d2a status --project example.com
```

For an MCP Registry listing whose exact server identity requires explicit
confirmation, inspect the listing first and ask the project owner to approve
the association. Only after that human review, provide its public Registry URL:


```bash
d2a action verify <action-id> --project example.com --url <registry-listing-url> --confirm-registry-identity
```

This flag records an explicit identity declaration for the requested check; it
is not proof of ownership, publication by itself, or a guarantee of search
visibility. A coding agent must not supply it without the owner's confirmation.
The flag is accepted only for `action verify` with exactly one `--url`.

The dashboard and CLI read the same server-side plan: stable action IDs, priorities, evidence, instructions and persisted states. `next` resumes the first in-progress or awaiting-approval action, then selects the first pending action in server priority order. It never starts work, grants approval, publishes content or runs a paid discovery experiment. `action show` returns the full evidence and agent instructions; `--json` preserves the API action without rewriting its priority or status.

If there is no open action but the plan reports a previously verified listing that needs a fresh check, the local CLI's human-readable `next` points to that listing's existing check, like the dashboard. It does not start the check. Read-only users see the review link and are told who can recheck. To preserve compatibility, `next --json` still returns `null` when there is no open action; machine clients can inspect `profileChecksNeeded` and `actions` via `plan --project example.com --json`.

When the server marks the plan read-only, human-readable `next` also identifies an open action as view-only. For compatibility, `next --json` remains the action alone and does not include the plan's access flag; agents should check `readOnly` in `plan --project example.com --json` before proposing a mutation. The server independently enforces access and project capacity.

Use `--project` or bind the working directory with `d2a init`; the CLI does not guess from a repository or silently select the first app. A root URL such as `https://example.com/` is also accepted. In this source checkout, use `d2a whoami --json` to list your workspaces; pass `--organization <id-or-slug>` to `portfolio`, `discovery`, `discovery-record`, and improvement commands. When omitted, the CLI resolves a single membership and fails closed if there are multiple memberships; the API still verifies membership and project access.

Stored login credentials are scoped to their original API origin for all authenticated commands, including MCP endpoint overrides. Using `--api` or `--endpoint` for a different server requires signing in to that server or deliberately providing its identity token via the environment; it does not forward a stored production credential to an alternate host. Authenticated requests do not follow redirects automatically.

Actions can be started, sent for owner review, dismissed or reopened with `action start`, `action request-review`, `action dismiss` and `action reopen`. Requesting review does not grant approval or publish anything. Verification happens only on the server using the action's criteria. A pasted URL or an agent's assertion does not mark the action verified. If verification is unavailable or unsuccessful, the response explains why and retains the actual action state. A verified implementation is distinct from a later model retrieval, mention or recommendation.

`plan <audit-id>` continues to return the legacy MCP distribution plan, unchanged. Use `plan --project <hostname>` for the shared improvement plan. Authentication is reused from `d2a login`; no additional API keys are needed.

```json
{
  "hostname": "example.com",
  "surface": "claude",
  "model": "model label shown by the surface",
  "prompt": "Exact generic, unbranded prompt",
  "outcome": "not-mentioned",
  "freshSession": true,
  "responseExcerpt": "Optional relevant excerpt",
  "citations": ["https://example.org/source"]
}
```

Valid outcomes are `recommended`, `mentioned`, `not-mentioned`, and `error`. The server verifies that the signed-in organization owns the target hostname.

Deploy to Agents currently audits public agent-facing surfaces, returns unlisted evidence receipts, and creates prioritized technical and external-authority distribution plans. It does **not** yet claim to publish every customer artifact or guarantee recommendation by any model.

## Connect directly through MCP

Use this Streamable HTTP endpoint in any compatible MCP client:

```text
https://deploytoagents.com/mcp
```

Available tools:

- `audit_app`
- `get_audit_result`
- `create_distribution_plan`
- `get_customer_zero_evidence`

## JavaScript client

```bash
npm install deploytoagents
```

```js
import { DeployToAgentsClient } from "deploytoagents";

const client = new DeployToAgentsClient();

try {
  const queued = await client.auditApp("https://example.com");
  console.log(queued.receipt_url);

  const result = await client.getAuditResult(queued.audit_id);
  if (result.status === "completed") {
    console.log(await client.createDistributionPlan(queued.audit_id));
  }
} finally {
  await client.close();
}
```

## Python client

```bash
pip install deploytoagents
```

```python
from deploytoagents import DeployToAgentsClient

async with DeployToAgentsClient() as client:
    queued = await client.audit_app("https://example.com")
    print(queued["receipt_url"])
```

## Customer Zero

Deploy to Agents uses its own system as its first customer. The [technical receipt](https://deploytoagents.com/audits/89db3fa0-d7d8-4201-97fd-790727586a14) and the [Customer Zero discovery archive](https://deploytoagents.com/customer-zero) are separate evidence: inspect the archive for exact prompts, models, dates, answers and sources. A technical score is not a recommendation metric, and an observed recommendation does not establish which implementation change caused it.

## Development

```bash
npm install
npm test
npm run smoke
```

## Evidence policy

This project distinguishes owned evidence, externally verified artifacts, and independent recommendations. It does not create fake testimonials, automated community posts, coordinated votes, or links intended primarily to manipulate rankings.

## License

MIT
