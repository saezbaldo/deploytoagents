# Deploy to Agents for Python

Version 0.8.0 adds `d2a site-views --json` and `d2a citations budget --input offers.json --json`. The SDK README documents the project-scoped fee file and consented measurement limits. The shared CLI includes `d2a plan verify --listings path/to/server.json --json`, `d2a agent brief --json`, `d2a citations` and `d2a questions`. Start with an explicitly selected project. See the SDK README for evidence privacy, offline preview and revision checks. The CLI uses the bundled JavaScript and requires Node.js 20+.

The Python client runs on Python 3.10+. The included CLI also requires Node.js 20+ on PATH. It bundles the same JavaScript files as the npm release and does not download code at runtime.

After installation, use `d2a --version` or `deploytoagents --help`. Run `d2a login`, then `d2a init --organization ORG --project example.com` in your application directory. Inspect `d2a agent context --json` and `d2a next --executable --json`. See the [complete workflow](https://github.com/saezbaldo/deploytoagents#autonomous-improvement-plan-050) for public verification and approval boundaries.

```bash
pip install deploytoagents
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
