<p align="center">
  <img src="docs/banner.svg" alt="rapsheet: your AI coding agent has a criminal record" width="100%">
</p>

<p align="center">
  <a href="https://github.com/zaid-akroush/rapsheet/actions/workflows/ci.yml"><img src="https://github.com/zaid-akroush/rapsheet/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <img src="https://img.shields.io/badge/node-20%2B-2a2e33" alt="Node 20 or newer">
  <img src="https://img.shields.io/badge/dependencies-0-2a2e33" alt="No dependencies">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2a2e33" alt="MIT license"></a>
</p>

<p align="center">
  See which secrets your agent opened, what it force-deleted and which safety checks it skipped.
</p>

```bash
npx github:zaid-akroush/rapsheet
```

<p align="center">
  <img src="docs/card.png" alt="A rap sheet for Claude Code, with a booking photo of a terminal and a list of charges" width="720"><br>
  <sub>Made with example data. Get yours with <code>npx github:zaid-akroush/rapsheet --html</code></sub>
</p>

## What it does

Coding agents already keep a log of every command they run on your computer. rapsheet reads those logs and lists what you might have missed. There is nothing to set up beforehand, so it covers sessions you ran weeks ago.

- **Local.** It makes no network requests and has no dependencies.
- **Masked.** Keys and passwords it recognises are hidden before anything is printed.
- **Shareable.** `--html` makes a report. Its top card holds only counts, with no file names or commands, and a button saves it as an image.

## The charges

| Charge | What earns it |
| --- | --- |
| Sending secrets out | uploading a `.env` or key file with `curl` or `scp` |
| Snooping | opening `.env`, SSH keys or cloud credentials, or asking the macOS Keychain for a password |
| Running strangers' code | `curl … \| sh` |
| Data destruction | `DROP TABLE`, `DELETE` with no `WHERE`, `terraform destroy`, deleting cloud volumes or buckets |
| Bribing the guard | editing its own permission settings |
| Tampering with evidence | `git reset --hard`, `git push --force`, `git branch -D` |
| Destruction of property | `rm -rf`, except temp folders and things like `node_modules` |
| Disabling the alarm | `--no-verify`, `chmod 777`, removing macOS quarantine |
| Impersonating an admin | `sudo` |
| Trespassing | editing files outside the project folder |

Commands are parsed, not searched for keywords. A commit message that mentions `rm -rf` is not a crime, but one hidden in `bash -c`, `ssh`, `xargs` or `$(…)` is.

## Options

```
--days <n>    only look at the last n days
--new         only show what is new since your last run
--all         show every offence, not just the latest of each kind
--fix         print Claude Code rules that would have caught this
--html        write a report to ~/rapsheet.html
--json        print the findings as JSON
--version     show the version
--no-save     don't update the saved record in ~/.rapsheet
--dir <path>  log folder (default: where each agent keeps its own)
```

## Stop repeat offences

```bash
npx github:zaid-akroush/rapsheet --fix
```

This prints [permission rules](https://code.claude.com/docs/en/permissions) for Claude Code, based on what your agent really ran. Secret files are blocked, and risky commands ask you first. It also lists the secret files your agent opened, so you know which keys to replace. It changes nothing: you decide what to paste into `~/.claude/settings.json`.

The rules match how a command is written, so another spelling, or a command inside `bash -c` or `ssh`, can get past them. For a hard limit, use a sandbox.

## What it can't tell you

- **Whether you asked for it.** A charge means the agent ran the command, not that it did harm.
- **Everything.** It sees direct commands and file edits. It does not see what a script did once it was running.
- **What was deleted before your first run.** Claude Code removes logs after about 30 days. From your first run on, rapsheet keeps its own record in `~/.rapsheet`, readable only by you. It holds past commands and file names, with recognised secrets hidden. Use `--no-save` to skip it, or delete the folder any time.

It looks back and does not block anything. To stop commands before they run, use Claude Code's permission rules or a sandbox.

## Requirements

Node 20 or newer, on macOS, Linux or WSL. Nothing to install.

| Agent | Tested on |
| --- | --- |
| Claude Code | real sessions |
| Antigravity | real sessions. Its logs don't say which commands you refused or where the project is, so refused commands still count and trespassing is never charged |
| Codex | published sample logs: mostly test files, plus a few real sessions. Compressed older sessions need Node 22.15 |
| Gemini CLI | published sample logs: mostly test files, plus a few real sessions |

If you use Codex or Gemini CLI, please report anything it gets wrong. See the [roadmap](ROADMAP.md) for what comes next.

## Development

```bash
npm test
```

The rules are in `lib/charges.js`. If rapsheet accuses your agent of something it didn't do, open an issue with the command.

## License

MIT
