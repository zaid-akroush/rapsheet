# Roadmap

rapsheet answers one question: what has my AI agent already done on this computer? Features that don't help answer it, or help you act on the answer, stay out.

## 0.2: more agents, bigger crimes

- [x] Codex, including compressed older sessions
- [x] Cloud deletions: `terraform destroy`, volumes, buckets, clusters. In April 2026 an agent [deleted a company's production database and its backups](https://www.techspot.com/news/112207-ai-coding-agent-running-claude-wiped-startup-database.html) this way.
- [x] Agents changing their own permission settings
- [ ] Check Codex support against real sessions from users

## 0.3: do something about it

- [x] `--fix`: suggest permission rules that would have caught what it found. It prints them and changes nothing.
- [ ] Mark charges your permission rules already allow, so the rest stand out
- [x] A list of secret files an agent opened, so you know which keys to replace

## 0.4: easier to share and repeat

- [ ] Save the card as an image
- [x] Keep the record after the logs are gone. Claude Code deletes sessions after about 30 days, and their charges vanish with them.
- [x] `--new`: show only what happened since the last run
- [ ] Compare projects, and compare agents

## 0.5: the rest of the line-up

- [ ] Gemini CLI
- [ ] Cursor and Copilot CLI, if their logs hold enough detail
- [ ] Windows paths and PowerShell commands

## Not planned

- **Blocking commands.** Permission rules and sandboxes do this better.
- **A background process or a hook to install.** Working on logs you already have is the point.
- **Uploading anything, or asking an AI to judge.** Results stay local, free and the same every time.

Want something moved up? Open an issue. Wrong accusations get fixed first.
