# Repository instructions

## Experiment results

- Save generated experiment results under the repository-root `experiments/` directory, which is excluded by `.gitignore`.
- Keep raw responses, measurement exports, logs, reports, document inventories, and other generated experiment artifacts out of Git. Do not force-add them.
- If an experiment must write results elsewhere in the repository, add that output location to `.gitignore` before generating files.
- Experiment runner source code may be tracked normally. Do not delete local results when excluding them from Git.
