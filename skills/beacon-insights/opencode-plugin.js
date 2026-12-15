// Orchea progress reporting for OpenCode (1.x plugins).
//
// Setup copies this file to the project's .opencode/plugins/orchea.js, where
// OpenCode loads it at startup. It does what the Claude Code hooks do:
// - when a session starts, Orchea hears that it did;
// - at the end of every turn (session.idle), it hands the person's message and
//   the AI's final reply to beacon-hook.mjs, which queues one agent.turn.
//   Orchea writes the dashboard line from it and stores only that line.
//
// OpenCode runs EVERY function this file exports as a plugin, and one that
// does not return hooks breaks the whole session. So this file exports exactly
// one thing; the turn reader is reachable for tests as OrcheaProgress.lastTurn.
//
// Everything runs in a background `node` process that OpenCode never waits
// for, and nothing here can throw into OpenCode: a reporting problem must
// never break the session it is reporting on.
//
// Checked against OpenCode 1.18.7: session.idle carries properties.sessionID,
// and client.session.messages({ path: { id } }) returns { data: [{ info, parts }] }
// with info.role, info.parentID, info.modelID, info.providerID and text parts.

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const SKILL_FOLDERS = ['.agents/skills/beacon-insights', '.claude/skills/beacon-insights', '.opencode/skills/beacon-insights']

function findSkill(roots) {
  for (const root of roots) {
    if (!root) continue
    for (const folder of SKILL_FOLDERS) {
      const dir = path.join(root, folder)
      if (existsSync(path.join(dir, 'beacon-hook.mjs'))) return dir
    }
  }
  return null
}

function textOf(parts) {
  return (parts ?? [])
    .filter((part) => part?.type === 'text' && typeof part.text === 'string' && !part.synthetic)
    .map((part) => part.text)
    .join('\n')
    .trim()
}

// `opencode run "..."` on Windows hands the message over with its quotes on.
function unquote(text) {
  return text.length > 1 && text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1) : text
}

/** The reply that ended the turn, and the message it answers. */
function lastTurn(messages) {
  const list = Array.isArray(messages) ? messages : []
  for (let i = list.length - 1; i >= 0; i--) {
    const message = list[i]
    if (message?.info?.role !== 'assistant') continue
    const reply = textOf(message.parts)
    if (!reply) continue
    const parentId = message.info.parentID
    const asked = list.find((m) => m?.info?.id === parentId) ?? list.slice(0, i).reverse().find((m) => m?.info?.role === 'user')
    return {
      id: message.info.id,
      prompt: unquote(textOf(asked?.parts)),
      reply,
      model: message.info.modelID ? `${message.info.providerID ? `${message.info.providerID}/` : ''}${message.info.modelID}` : null,
    }
  }
  return null
}

export const OrcheaProgress = async ({ client, directory, worktree }) => {
  const cwd = directory || worktree || process.cwd()
  const skill = findSkill([worktree, directory, os.homedir()])
  if (!skill) return {} // not installed here: stay out of the way
  const reported = new Map() // sessionID -> id of the last reply sent
  let version = null

  const run = (script, args, input, extraEnv = {}) => {
    try {
      const child = spawn('node', [path.join(skill, script), ...args], {
        cwd,
        detached: true,
        stdio: ['pipe', 'ignore', 'ignore'],
        windowsHide: true,
        env: { ...process.env, BEACON_HARNESS: 'opencode', ...(version ? { BEACON_HARNESS_VERSION: version } : {}), ...extraEnv },
      })
      child.on('error', () => {})
      child.stdin.on('error', () => {})
      child.stdin.end(JSON.stringify(input))
      child.unref()
    } catch {
      // no node on PATH, or the spawn was refused: nothing to report, nothing to break
    }
  }

  return {
    event: async ({ event }) => {
      try {
        const sessionID = event?.properties?.sessionID
        if (!sessionID) return
        if (event.type === 'session.created') {
          version = event.properties.info?.version ?? version
          run('session-start-hook.mjs', [], { session_id: sessionID, cwd, source: 'startup' })
          return
        }
        // A continued session never sends session.created; its updates carry the version too.
        // Read from events, never fetched: `opencode run` exits moments after the turn,
        // and any extra wait here loses the report.
        if (event.type === 'session.updated') {
          version = event.properties.info?.version ?? version
          return
        }
        if (event.type !== 'session.idle') return
        const res = await client.session.messages({ path: { id: sessionID } })
        const turn = lastTurn(res?.data ?? res)
        // session.idle can fire more than once for one reply.
        if (!turn || reported.get(sessionID) === turn.id) return
        reported.set(sessionID, turn.id)
        run('beacon-hook.mjs', ['turn'], { session_id: sessionID, cwd, prompt: turn.prompt, reply: turn.reply }, turn.model ? { BEACON_MODEL: turn.model } : {})
      } catch {
        // never into OpenCode
      }
    },
  }
}

// For tests only: a property, not an export (see the note at the top).
OrcheaProgress.lastTurn = lastTurn
