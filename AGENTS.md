# Repository instructions

## Experiment results

- Save generated experiment results under the repository-root `experiments/` directory, which is excluded by `.gitignore`.
- Keep raw responses, measurement exports, logs, reports, document inventories, and other generated experiment artifacts out of Git. Do not force-add them.
- If an experiment must write results elsewhere in the repository, add that output location to `.gitignore` before generating files.
- Experiment runner source code may be tracked normally. Do not delete local results when excluding them from Git.

## Deployment geography

- Read [deployment inventory](docs/deployment-geography.md) before answering questions about hosting, data flows or regions.
- Application compute and document storage are configured for Frankfurt, Germany; OpenAI inference through Vercel AI Gateway is restricted to the EU. Preserve these regional settings.
- Dashboard settings are authoritative alongside repository configuration. A missing region in vercel.json/render.yaml does not mean the deployed region is unknown or outside the EU.
- Do not claim that every type of provider metadata, logging, billing data or CDN traffic stays in the EU. The inference restriction does not establish that guarantee.
