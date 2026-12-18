# Deploy to Agents for Python

Version 0.9.0 bundles the same article workflow as npm. After binding a project, read `d2a next --executable --json` and check `websiteWork.nextArticle` even when `next` is null. Use `d2a articles list`, `d2a articles show SLUG` and `d2a articles inspect SLUG` before implementing a confirmed gap. After an authorized deployment, `d2a articles verify SLUG --json` checks public language editions. Technical receipts and `articles defer|resume SLUG` are local to the current account and project.

With CLI 0.9.0, a compatible API can automatically mark verified guide and article publication dates in Website traffic. For a deployment receipt use `d2a action implemented ID --url URL --published-at UTC_TIMESTAMP` on an open action. Supply the exact project HTTPS URL and an actual UTC release timestamp ending in Z. Omit unknown dates. Verification remains a separate step.

The 0.9.0 wheel includes article ideas in `d2a agent brief --json` and verification of approved DEV and Medium publications via `d2a action verify ID --publication URL --json` with a compatible API. These features use the bundled Node CLI. Reading a brief never publishes content.

CLI 0.9.0 recommends optional website tracking in `d2a site-views` and `d2a agent brief` when the selected site has no confirmed installation. Neither command sends traffic or installs a script.

Version 0.8.0 adds `d2a site-views --json` and `d2a citations budget --input offers.json --json`. The SDK README documents the project-scoped fee file and consented measurement limits. The shared CLI includes `d2a plan verify --listings path/to/server.json --json`, `d2a agent brief --json`, `d2a citations` and `d2a questions`. Start with an explicitly selected project. See the SDK README for evidence privacy, offline preview and revision checks. The CLI uses the bundled JavaScript and requires Node.js 20+.

The Python client runs on Python 3.10+. The included CLI also requires Node.js 20+ on PATH. It bundles the same JavaScript files as the npm release and does not download code at runtime.

After installation, use `d2a --version` or `deploytoagents --help`. Run `d2a login`, then `d2a init --organization ORG --project example.com` in your application directory. Inspect `d2a agent context --json` and `d2a next --executable --json`. See the [complete workflow](https://github.com/saezbaldo/deploytoagents#autonomous-improvement-plan-050) for public verification and approval boundaries.

```bash
pip install deploytoagents==0.9.0
```

```python
import asyncio
from deploytoagents import DeployToAgentsClient

async def main():
    async with DeployToAgentsClient() as client:
        evidence = await client.get_customer_zero_evidence()
        print(evidence["receipt_url"])

asyncio.run(main())
```

The client exposes `audit_app`, `get_audit_result`, `create_distribution_plan`, `get_customer_zero_evidence`, and `list_tools`. Audit receipts for third-party apps are unlisted and noindex by default.
