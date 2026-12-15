// Shared helpers for the Node-side hooks (session-start-hook.mjs,
// beacon-hook.mjs) and the outbox (beacon-outbox.mjs): key/url resolution, git
// lookup, per-session throttle state, and the failure log.
//
// Nothing here talks to the network any more. Since V3 every event is queued
// in the outbox and sent by a background process (see beacon-outbox.mjs), so a
// hook never waits on Beacon and a failed send is retried rather than lost.
//
// Same hard rules as send-event.sh: never throw past the caller, never block
// a hook longer than it has to, never print the key.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

// BEACON_HOME moves everything (key, outbox, state, logs) elsewhere: for a
// test run beside a real install, or a machine where the home folder is shared.
export const BEACON_DIR = process.env.BEACON_HOME?.trim() || path.join(os.homedir(), '.beacon')
const STATE_DIR = path.join(BEACON_DIR, 'state')
const ERROR_LOG = path.join(BEACON_DIR, 'errors.log')
const DEFAULT_URL = 'https://www.orchea.ai'

const LATEST_FILE = path.join(BEACON_DIR, 'latest-version')
const TOLD_FILE = path.join(BEACON_DIR, 'update-told')

/** The newest add-on version Orchea last named, or 0 when it never has. */
export function readLatestVersion() {
  try {
    return Number.parseInt(fs.readFileSync(LATEST_FILE, 'utf8'), 10) || 0
  } catch {
    return 0
  }
}

export function rememberLatestVersion(version) {
  try {
    fs.mkdirSync(BEACON_DIR, { recursive: true })
    fs.writeFileSync(LATEST_FILE, String(version))
  } catch {
    // best effort: it is learned again on the next delivery
  }
}

/**
 * True at most once per local day, and only while a newer version exists:
 * the person hears about an update once a day from their AI, not every session.
 */
export function shouldMentionUpdate(installed, now = new Date()) {
  const latest = readLatestVersion()
  if (latest <= Number(installed)) return false
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  try {
    if (fs.readFileSync(TOLD_FILE, 'utf8').trim() === today) return false
  } catch {
    // never told
  }
  try {
    fs.mkdirSync(BEACON_DIR, { recursive: true })
    fs.writeFileSync(TOLD_FILE, today)
  } catch {
    // best effort
  }
  return true
}

export function isDisabled() {
  return fs.existsSync(path.join(BEACON_DIR, 'disabled'))
}

function readTrimmed(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim()
  } catch {
    return ''
  }
}

export function resolveKey() {
  return process.env.BEACON_API_KEY || readTrimmed(path.join(BEACON_DIR, 'key'))
}

// Addresses Orchea used to live at. heybeacon.co stopped answering in December
// 2026, but older installs still carry it in BEACON_URL or ~/.beacon/url, and
// every update sent there is lost. Any of these means the public default.
const RETIRED_HOSTS = [/(^|\.)heybeacon\.co$/i]

/** The address to send to, with a retired Orchea address swapped for the current one. */
export function normalizeUrl(raw) {
  const url = String(raw || '').trim().replace(/\/+$/, '')
  if (!url) return DEFAULT_URL
  let host = ''
  try {
    host = new URL(url).hostname
  } catch {
    return DEFAULT_URL
  }
  return RETIRED_HOSTS.some((pattern) => pattern.test(host)) ? DEFAULT_URL : url
}

export function resolveUrl() {
  return normalizeUrl(process.env.BEACON_URL || readTrimmed(path.join(BEACON_DIR, 'url')))
}

// "2026-12-15T04.22.24Z": the Windows helper used to stamp times in the
// computer's regional format, and some regions (India among them) separate
// hours, minutes and seconds with dots. Orchea cannot read that, so it is
// rewritten with colons before sending. Anything else is left as it is.
const DOTTED_TIME = /^(\d{4}-\d{2}-\d{2}T\d{2})\.(\d{2})\.(\d{2})(.*)$/

export function normalizeTimestamp(value) {
  if (typeof value !== 'string') return value
  const match = DOTTED_TIME.exec(value)
  return match ? `${match[1]}:${match[2]}:${match[3]}${match[4]}` : value
}

// Existence only — never read the key just to decide whether one exists. A
// stat is enough and it means this function can never leak a value to a log
// or an error path by accident.
export function hasKey() {
  if (process.env.BEACON_API_KEY) return true
  try {
    return fs.statSync(path.join(BEACON_DIR, 'key')).size > 0
  } catch {
    return false
  }
}

function git(cwd, args) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

// Everything derivable from git state without asking the model — repo,
// engineer, and (when the branch follows a ticket-style naming convention)
// task. The model can still override `task` when it knows better; this just
// means the common case never depends on it remembering to.
export function getGitInfo(cwd) {
  let repo = ''
  const remote = git(cwd, ['remote', 'get-url', 'origin'])
  if (remote) {
    const cleaned = remote.replace(/\.git$/, '')
    repo = `${path.basename(path.dirname(cleaned))}/${path.basename(cleaned)}`
  } else {
    const top = git(cwd, ['rev-parse', '--show-toplevel'])
    repo = path.basename(top || cwd)
  }

  const engineer = git(cwd, ['config', 'user.name']) || git(cwd, ['config', 'user.email'])
  const branch = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const task = branch.match(/\b([A-Z][A-Z0-9]+-\d+)\b/)?.[1]

  return { repo, engineer, branch, task }
}

function sessionStatePath(sessionId) {
  return path.join(STATE_DIR, `${sessionId}.json`)
}

export function readSessionState(sessionId) {
  try {
    return JSON.parse(fs.readFileSync(sessionStatePath(sessionId), 'utf8'))
  } catch {
    return {}
  }
}

// Atomic write (temp + rename) — a hook can be killed mid-write (the parent
// process exiting) and a half-written state file would otherwise corrupt the
// next read silently.
export function writeSessionState(sessionId, state) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true })
    const target = sessionStatePath(sessionId)
    const tmp = `${target}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(state))
    fs.renameSync(tmp, target)
  } catch {
    // Best-effort — a failed state write just means the next hook call
    // re-derives from scratch, not a crash.
  }
}

// What the session is working on, in the AI's own words: the summary of its
// latest agent.planning / agent.completed / agent.blocked report. Written by
// the outbox when such a report is queued (whichever helper sent it), read by
// the hook so its automatic updates say what the work is instead of "Making
// progress on the task". Plain text, one line, capped; never file contents.
function workNotePath(sessionId) {
  return path.join(STATE_DIR, `${sessionId}.work`)
}

export function readWorkNote(sessionId) {
  if (!sessionId) return ''
  return readTrimmed(workNotePath(sessionId)).slice(0, 300)
}

export function writeWorkNote(sessionId, text) {
  const line = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 300)
  if (!sessionId || !line) return
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true })
    fs.writeFileSync(workNotePath(sessionId), line)
  } catch {
    // Best-effort, like the rest of the session state.
  }
}

// Called opportunistically from session-start — state files are small but
// there's no other natural cleanup point across many short-lived sessions.
export function pruneOldState(maxAgeMs = 7 * 24 * 60 * 60 * 1000) {
  try {
    const now = Date.now()
    for (const name of fs.readdirSync(STATE_DIR)) {
      const file = path.join(STATE_DIR, name)
      if (now - fs.statSync(file).mtimeMs > maxAgeMs) fs.rmSync(file, { force: true })
    }
  } catch {
    // No state dir yet, or a transient FS error — nothing to prune either way.
  }
}

export function logFailure(line) {
  try {
    fs.mkdirSync(BEACON_DIR, { recursive: true })
    const stamped = `${new Date().toISOString()} ${line}\n`
    fs.appendFileSync(ERROR_LOG, stamped)
    // Cap it crudely rather than pulling in a rotation dependency: if it's
    // grown past ~200 lines, keep only the most recent half.
    const lines = readTrimmed(ERROR_LOG).split('\n')
    if (lines.length > 200) fs.writeFileSync(ERROR_LOG, lines.slice(-100).join('\n') + '\n')
  } catch {
    // Logging the failure must never itself be able to fail the caller.
  }
}

// Field caps matching what SKILL.md documents but nothing previously
// enforced — a truncated field is a working event; an oversized one risks
// the request itself being rejected.
export function cap(value, max) {
  if (typeof value !== 'string') return value
  return value.length > max ? value.slice(0, max) : value
}
