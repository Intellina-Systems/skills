# Intellina Systems: Agent Skills

[Agent Skills](https://www.skills.sh/) maintained by Intellina Systems.

| Skill | What it does |
|---|---|
| [`beacon-insights`](skills/beacon-insights/) | Reports the work AI coding agents do to [Orchea](https://www.orchea.ai), so the team dashboard shows what everyone is working on without anyone writing status updates |

The skill keeps its original name, `beacon-insights`, so existing installs keep
working.

## Install or update

Run in each project where you use an AI coding agent, then restart the agent:

```bash
npx skills add https://github.com/Intellina-Systems/skills --skill beacon-insights -y
bash .agents/skills/beacon-insights/setup.sh
```

Windows PowerShell:

```powershell
npx skills add https://github.com/Intellina-Systems/skills --skill beacon-insights -y
powershell -File .agents\skills\beacon-insights\setup.ps1
```

Setup only writes inside the project: the Claude Code hooks in
`.claude/settings.json`, the OpenCode plugin in `.opencode/plugins/orchea.js`
(when OpenCode is used), and one line in `AGENTS.md`. Running it again is how
you update. When a newer version is out, Orchea shows a bar at the top of every
page with the command, and your AI mentions it once a day.

The first time, save your API key (from **Orchea → Settings → API Keys**, starts
with `orc_`). Run it yourself, so the key never goes into a chat:

```bash
mkdir -p ~/.beacon && printf %s 'orc_YOUR_KEY' > ~/.beacon/key && chmod 600 ~/.beacon/key
```

Don't want it on a machine? `mkdir -p ~/.beacon && touch ~/.beacon/disabled`.

## What gets reported (V5)

| Agent | Reporting |
|---|---|
| Claude Code | Automatic: every turn, session start and end, heartbeats, test results |
| OpenCode 1.x | Automatic: every turn and session start, through a project plugin |
| Others (Codex, Cursor, Copilot, Gemini…) | The agent sends a line when it plans and when it finishes, following `SKILL.md` |

For each turn the hook sends the person's message and the agent's final reply.
Orchea writes the dashboard line from them and stores only that line: secrets
are removed before anything is sent on, small talk is skipped, and the raw
text is not kept. Updates wait in a local queue (`~/.beacon/outbox/`) and are
retried for up to 7 days if the network fails, so nothing slows the agent down
and nothing is lost offline.

Not yet supported: OpenCode 2 (its new plugin format), Codex and OpenClaw.
Once they are, Codex will need `/hooks` run once to approve the hooks, and
OpenClaw the plugin enabled once.

## Tests

```bash
node tests/beacon-insights.test.mjs
```

Runs the skill end to end against a local mock server in throwaway folders; it
never touches your real `~/.beacon` or the real dashboard. See
[`tests/README.md`](tests/README.md) for which platforms have been checked.

This repo must stay **public**: installs download from it.
