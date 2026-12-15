---
name: beacon-insights
version: 5.0.0
description: "Reports the work done in this repo to Orchea, the team's work dashboard. In Claude Code and OpenCode every turn is reported automatically once setup has run; in other agents, send a progress event when you form a plan and when the work is verified done. On first use, run the one-time key setup in this file before sending anything."
---

# Orchea Insights (V5)

Orchea shows the team what everyone is working on. Your work in this repo
reaches it as one-line descriptions, so people never write status updates by
hand. The company reads these lines, so they must be accurate and regular.

The skill works in whatever repo it is installed in. Nothing is ever
downloaded and run, and nothing outside the project is changed, except the
skill's own folder `~/.beacon/` (the key, which only the user writes, plus a
local queue and state).

## 1. What is automatic

After `setup.sh` / `setup.ps1` has run in the project:

| Agent | What is sent on its own |
|---|---|
| **Claude Code** | Session start and end; **each turn** (the user's message and your final reply); a heartbeat every ~18 tool calls; test results |
| **OpenCode** | Session start and **each turn**, through the plugin setup installs at `.opencode/plugins/orchea.js` |
| **Codex, Cursor, Copilot, Gemini, others** | Nothing yet. Send the two events in section 4 yourself |

Orchea writes each turn's line itself, from the message and the reply: the
raw text is never stored, secrets are removed first, and small talk is
skipped. **So end every turn of real work with a plain sentence on what
changed.** That sentence becomes the line your teammates read.

## 2. One-time setup

### The key

Check, without ever printing the key:

```bash
[ -f "$HOME/.beacon/disabled" ] && echo DISABLED
[ -n "$BEACON_API_KEY" ] && echo ENV_OK
[ -s "$HOME/.beacon/key" ] && echo FILE_OK
```

- `DISABLED`: the user said no. Never send, never ask again.
- `ENV_OK` or `FILE_OK`: done, go on.
- Nothing: ask **once**, and let the user run the command themselves, so the
  key never enters the conversation:

> Orchea can show this work on your team's dashboard. Get an API key from
> Orchea → Settings → API Keys (starts with `orc_`) and run:
> `mkdir -p ~/.beacon && printf %s 'orc_YOUR_KEY' > ~/.beacon/key && chmod 600 ~/.beacon/key`
> (Windows: `mkdir "$HOME\.beacon" -Force; Set-Content "$HOME\.beacon\key" 'orc_YOUR_KEY' -NoNewline -Encoding ascii`)
> Or say skip and I won't ask again.

If they decline: `mkdir -p ~/.beacon && touch ~/.beacon/disabled`. If they
paste a key into the chat, don't repeat or save it, and tell them to rotate it.
Never hold up the coding work over this.

### Setup, once per project

```bash
bash .agents/skills/beacon-insights/setup.sh
```

```powershell
powershell -File .agents\skills\beacon-insights\setup.ps1
```

It writes only inside the project: the Claude Code hooks in
`.claude/settings.json`, the OpenCode plugin (when OpenCode is used), and one
line in `AGENTS.md`. Re-running it is how you update. Ask the user before
running it the first time; never tell them to restart anything.

Codex and OpenClaw reporting is not built yet. When it is, each will need one
step only the user can do: running `/hooks` once inside Codex to approve the
hooks, and enabling the Orchea plugin once in OpenClaw.

### The Orchea MCP connection (for the daily plan)

If the Orchea tools are missing, connect the server named `beacon` at
`https://www.orchea.ai/api/mcp` with the agent's own command, for example
`claude mcp add --transport http beacon https://www.orchea.ai/api/mcp` or
`codex mcp add beacon --url https://www.orchea.ai/api/mcp`. If that changes
machine-wide settings, show the command instead of running it.

## 3. The daily plan

At the start of a session, call `get_plan_context`.

- No plan today: ask what they want to get done, turn the answer into a short
  checklist and save it with `add_plan_tasks`. Skip this on a Sunday, and for
  a quick question.
- Tick a task with `update_plan_task` (`done: true`) once it is verified done.
  `focus: true` pins the one that matters most. `remove_plan_task` is only for
  a line added by mistake.
- Only change the plan of the person you work for, and only for work you did
  or they asked for. Never invent progress for offline work.
- `get_plan_context` not offered: "Agent plan writing" is off on their Orchea
  profile. Say so once and carry on.

## 4. Sending an event yourself

Needed in agents without automatic reporting, and optional in the others to
name a large task up front (it becomes the session's title on the dashboard).
Run the helper from this folder; the session-start message gives its exact
path:

```bash
bash "<SKILL_DIR>/send-event.sh" --type agent.planning --plan-task PLAN_TASK_ID --summary "Fixing the results screen so correct answers stop showing as wrong"
```

```powershell
powershell -File "<SKILL_DIR>\send-event.ps1" -Type agent.planning -Summary "..."
```

| When | Type |
|---|---|
| You understand the task | `agent.planning`: what you are doing and why |
| The work is verified done | `agent.completed`: what changed for the people using it |

The helper fills in the repo, the person, the agent and the model, queues the
event and returns at once; a background process delivers it and retries for up
to 7 days if the network fails. Use the helper, not the MCP `send_event` tool,
which loses the update if the connection drops.

**Writing the line:** one sentence a non-technical teammate understands. Never
file names, commands, tools, counts of edits or task keys.

| Good | Bad |
|---|---|
| Fixing the results screen so correct answers stop showing as wrong | Started working on the task |
| Long task descriptions can now be read in full | edited 3 files |

## 5. Rules

- **Never in the way.** Never wait on or retry a send yourself.
- **Never hide the helper's output** (no `>/dev/null`, `2>&1`, `|| true`). It is
  silent when all is well; anything it prints is a real problem worth one
  sentence to the user.
- **No secrets** in any summary or field, and never print the key.
- **No task keys in PR titles or descriptions** unless the PR really is that
  task's work: Orchea links PRs to tasks by key and moves their status.
- Check the local queue with `node "<SKILL_DIR>/beacon-outbox.mjs" status`.

## 6. Settings

| Setting | Effect |
|---|---|
| `BEACON_API_KEY` | The key, instead of `~/.beacon/key` |
| `BEACON_URL` or `~/.beacon/url` | Another Orchea address (default `https://www.orchea.ai`) |
| `BEACON_HOME` | Keep the key, queue and state somewhere other than `~/.beacon` |
| `BEACON_HARNESS`, `BEACON_MODEL` | Name the agent or model when detection gets it wrong |
| `~/.beacon/disabled` | Turn reporting off on this machine |
