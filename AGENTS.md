# AGENTS.md

Rules for any AI coding agent working in this repository.

- Work from a GitHub issue. One pull request per issue.
- Pull request titles use Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`).
- Keep everything generic: no organisation, customer, person, hostname, internal URL or local path in code, tests, docs, commit messages, issues or PRs. Use neutral placeholders.
- Run tests (`bun test` in `plugin/` and `panel/`) and `scripts/leak-gate.sh` before pushing.
- Never weaken, bypass or remove the leak gate, the pre-commit hook or CI checks. Never put the deny list or any secret in the repository.
- Enable the hook once: `git config core.hooksPath .githooks`.
