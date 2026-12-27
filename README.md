# openclaw-handoffs

Hand-offs for OpenClaw: when an agent hits a step only a human can do (a command to run, an admin setting, a
sign-in, a UI action), it records a hand-off (`H-<n>`) instead of asking in chat. The item is stored outside the
session, so it stays visible if the session is snoozed or archived, and the human answers it from a panel.

Two plugins live in this repo:

| Folder | Plugin id | What |
| --- | --- | --- |
| `plugin/` | `openclaw-handoffs` | Agent tools `handoff_create`, `handoff_list`, `handoff_withdraw`; a finalize check that asks the agent to record a hand-off when its reply asks the human to act without one. |
| `panel/` | `openclaw-handoffs-panel` | Control UI side panel, page and session-header chip; Gateway methods `list`, `get`, `done`, `sendBack`, `withdraw`, `create`, `setPriority`. |

`scripts/handoff.mjs` creates or lists hand-offs from a script (Bun; calls the `openclaw` CLI, or `OPENCLAW_BIN`).

## Answers

- **Done** (optional note): the asking session is woken to verify the change and continue.
- **Send back** (comment required, e.g. "Try it yourself."): the asking session is woken to follow the comment.
- **Reassess** (optional note): the asking session re-checks the item, then updates, confirms or withdraws it.
- **Comment**: wakes the asking session; the item stays pending.
- **Withdraw**: closes the item without waking anyone.

The first answer stands. Pending items are ranked across sessions: blocking first, then issue priority (P1-P3),
then how many asks the same session has open, then age.

## Install

Requires OpenClaw 2026.5.17 or newer. Download both `.tgz` files from the
[latest release](https://github.com/e9001/openclaw-handoffs-plugin/releases/latest), then install them from the folder
they are in (replace `<version>`):

```
openclaw plugins install npm-pack:./openclaw-handoffs-<version>.tgz
openclaw plugins install npm-pack:./openclaw-handoffs-panel-<version>.tgz
```

Then restart the gateway. The `plugin/` and `panel/` source folders can't be installed directly; to build the packages
yourself, see [Develop](#develop). Storage is SQLite at `~/.openclaw/handoffs/handoffs.db` (override with `HANDOFFS_DB`);
both plugins share the file.

## Configuration

Set under `plugins.entries.<id>.config` in your OpenClaw config.

`openclaw-handoffs`:

- `nudge` (boolean, default `true`): ask for a revision when a final answer asks the human to act without a hand-off.
- `humanName` (string, default `"the operator"`): how tool labels and descriptions name the person who answers.

`openclaw-handoffs-panel`:

- `approvers` (object, default `{}`): Control UI profile id to display name, e.g. `{ "<profile-id>": "Sam" }`.
  Empty means any authenticated operator may answer. When set, only listed profiles can answer or withdraw.
- `humanName` (string, default `"the operator"`): name recorded when `approvers` is empty.
- `issueUrlTemplate` (string, default off): an https URL with `{id}`, e.g. `https://example.com/issues/{id}`.
  A hand-off's `issue` number becomes a link. Full https URLs in `issue` are always linked.
- `terminal` (object): the **Copy terminal command** button on command hand-offs. It only copies; nothing is run.
  - `session` (default `"{id}"`): session name, e.g. `H-12`.
  - `command` (default `"tmux new -A -s {session}"`): the copied command. Empty hides the button.
  - `remote` (default `"ssh -t {machine} {command}"`): used when the hand-off names a `machine`.
  - `log` (default off): where the session's output is logged, e.g. `"~/.tmux-logs/{session}.*.log"`. Shown on the
    hand-off, and given to the asking session when you press Done. Set it only if your terminal writes such a log.
    Logs hold everything shown on screen, including secrets, so keep the folder private.

### Open terminal on a paired device

Set `device` on a command hand-off to a paired OpenClaw device's name or node id. **Open terminal** opens the
hand-off's tmux session there. It doesn't run the command; paste it yourself.

tmux records that session on the device, in `~/.openclaw/handoffs/session-logs`. On **Done**, **Send back** or a comment,
the Gateway copies the log (last 256 KB) to its own `session-logs` folder, next to the hand-offs database, and tells the
asking session where it is. Logs hold everything shown on screen, including secrets. Both folders are private to your
user. Opening a terminal deletes the device's logs older than 7 days; the Gateway's copies stay until you delete them.

Needs macOS and tmux. Set up once:

1. Install and enable `openclaw-handoffs-panel` on the device, then restart its node. If the Mac has only the OpenClaw
   app, use the OpenClaw inside it, then quit and reopen the app:

   ```bash
   R=/Applications/OpenClaw.app/Contents/Resources/runtime
   CLI=$(find "$R" -maxdepth 5 -name openclaw.mjs | head -1)
   oc() { OPENCLAW_SQLITE_LIBRARY="$R/lib/libsqlite3.dylib" "$R/bin/bun" --no-install "$CLI" "$@"; }
   oc plugins install npm-pack:./openclaw-handoffs-panel-<version>.tgz
   oc plugins enable openclaw-handoffs-panel
   ```

2. On the Gateway, run `openclaw nodes pending`. If the device is listed, run `openclaw nodes approve <nodeRequestId>`.

Opens in your default app for `.command` files, usually Terminal. Some apps ask first. Changing `terminal.command`
hides the button.

## Develop

```
cd plugin && npm ci && npm test
cd panel && npm ci && npm test
```

Tests run with Bun. After `npm ci`, `scripts/pack.sh dist` builds both packages and `scripts/install-test.sh dist` checks
that they install and load in an empty OpenClaw home. `scripts/leak-gate.sh` blocks denied terms in files and commit metadata; the deny list is kept
outside the repository (see [CONTRIBUTING.md](CONTRIBUTING.md)).

## License

MIT, see [LICENSE](LICENSE). Report security issues as described in [SECURITY.md](SECURITY.md).

## How this was built

Written with AI coding agents (Claude). The maintainer decides what gets merged and released.
