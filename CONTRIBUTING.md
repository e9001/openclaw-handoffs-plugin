# Contributing

Thanks for helping. Keep everything generic: no company, customer or personal data, hostnames, internal URLs or local paths in code, tests, docs, issues, PRs or commit messages.

## Setup

```sh
git config core.hooksPath .githooks
```

The pre-commit hook runs the leak gate on staged content and, if [gitleaks](https://github.com/gitleaks/gitleaks) is installed, `gitleaks protect --staged`.

## Leak gate

`scripts/leak-gate.sh` fails when a denied term appears in files, file names or (with `--range A..B`) commit messages and author/committer names and e-mails. The deny list is not in the repository. Provide it with env `LEAK_DENYLIST` (newline- or comma-separated) or a gitignored `.leak-denylist` file (one term per line). Without one the gate fails closed. CI reads the `LEAK_DENYLIST` repository secret. Contributors without the list rely on CI.

## Workflow

- Work from a GitHub issue; one pull request per issue.
- Pull request titles follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:`).
- Run tests in `plugin/` and `panel/` (`bun test`) and the leak gate before pushing.
- Never weaken the leak gate or CI.
