# Roadmap

rapsheet answers one question: what has my AI agent already done on this computer? Features that don't help answer it, or help you act on the answer, stay out.

## Done

- Claude Code, Codex, Gemini CLI and Antigravity
- Cloud deletions: `terraform destroy`, volumes, buckets, clusters. In April 2026 an agent [deleted a company's production database and its backups](https://www.techspot.com/news/112207-ai-coding-agent-running-claude-wiped-startup-database.html) this way.
- Agents changing their own permission settings
- `--fix`: permission rules that would have caught what it found, and the secret files an agent opened
- A private record that outlives the agents' own logs, and `--new` to see only what changed
- A card you can save as an image

## Next

- [ ] Reports from people who use Codex and Gemini CLI every day. So far they are checked against published sample logs.

## Later, if people ask

- [ ] `--fix` for Codex and Gemini CLI
- [ ] Mark charges your permission rules already allow, so the rest stand out
- [ ] Cursor and Copilot CLI, if their logs hold enough detail
- [ ] Windows paths and PowerShell commands
- [ ] Compare projects

## Not planned

- **Blocking commands.** Permission rules and sandboxes do this better.
- **A background process or a hook to install.** Working on logs you already have is the point.
- **Uploading anything, or asking an AI to judge.** Results stay local, free and the same every time.

Want something moved up? Open an issue. Wrong accusations get fixed first.
