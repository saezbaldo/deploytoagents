# Changelog

## 0.9.0

- Surface website article work in the agent loop after guide actions are complete. Page through all ideas, inspect existing routes, verify public language editions and track progress locally with `articles`.

- Record a confirmed website deployment with `action implemented ID --url URL --published-at UTC_TIMESTAMP` on compatible APIs. Guide and article checks can also supply publication markers from publisher metadata.

- Recommend optional website tracking in `agent brief` and `site-views` when a verified site has no confirmed installation.

- Include article ideas, suggested routes, existing-page matches and consulted versus cited counts in the scoped website brief.

- Verify an approved DEV or Medium article with `action verify ID --publication URL` or reconcile stored publication URLs with `plan verify --pending` on a compatible API.

## 0.8.0

- Add read-only `site-views` with separate test counts, source and guide filters, and optional Customer Zero attribution.
- Compare shortlisted citation fees locally with `citations budget`. Reuse dashboard coverage rules in both distributions.
- Include scoped follow-up arguments in website briefs.

## 0.7.0

- Verify previously authorized MCP Registry and Glama listings with `plan verify --listings <server.json>`. Keep publication, presence, description changes and discovery outcomes separate.

## 0.6.0

- Add offline evidence preview, private library history, revision-checked import, review, freeze and fork.
- Rank external citations by exact question and prepare a website brief using the existing Improvement Plan.
- Share the dashboard import and ranking rules across both CLI distributions.

## 0.5.0 — 2026-12-14

- Include both CLI names in the Python package using the same Node.js implementation.

- Includes the previous 0.4.2 candidate. Bind a working directory to a selected workspace and project.
- Read agent context, check existing work, select executable actions, save blockers and implementation evidence, resume a scoped audit and verify a batch.
- Requires the matching dashboard API with execution metadata for agent progress. Existing project commands and MCP commands remain available.

## 0.4.2 — local release candidate, not published

- Add shared improvement-plan commands for authenticated projects; keep the legacy audit-ID plan.
- Resolve an unambiguous workspace or require an explicit organization for scoped commands.
- Bind stored credentials to their API origin across authenticated commands and reject redirects.
- Display historical directory evidence and observational comparisons without implying causation.
