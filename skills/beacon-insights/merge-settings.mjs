#!/usr/bin/env node
// Idempotently registers every beacon-insights hook into a project's own
// .claude/settings.json. A committed file that setup.sh/setup.ps1 call
// directly, rather than piping a heredoc into `node -` — same result, but a
// static file being run is a completely different, and much less alarming,
// shape than a variable being piped into an interpreter's stdin.
//
// Usage: node merge-settings.mjs <settingsPath> <skillRelPath>
//   skillRelPath is the project-relative folder this skill lives in, e.g.
//   ".agents/skills/beacon-insights" — used to build every hook's command.

import fs from 'node:fs'
import path from 'node:path'

const [settingsPath, skillRelPath] = process.argv.slice(2)
if (!settingsPath || !skillRelPath) {
  console.error('merge-settings: usage: node merge-settings.mjs <settingsPath> <skillRelPath>')
  process.exit(0) // never fail the caller over a bad invocation
}

const base = `\${CLAUDE_PROJECT_DIR}/${skillRelPath}`
// Seconds. A backstop only: since V3 the hooks queue events and return in
// milliseconds — sending happens in a background process (beacon-outbox.mjs).
const HOOK_TIMEOUT = 8

// hookEvent -> { matcher?, command }. Matcher only applies to PostToolUse
// here; the rest fire unconditionally for their event. Notification and
// PreCompact used to be registered here too (presence pings for permission
// prompts and auto-compaction) — retired because they read as noise on the
// dashboard timeline, not signal. RETIRED_EVENTS below cleans up any install
// that already has them.
const registrations = [
  { event: 'SessionStart', matcher: 'startup|resume|clear|compact', command: `node "${base}/session-start-hook.mjs"` },
  { event: 'UserPromptSubmit', command: `node "${base}/beacon-hook.mjs" prompt` },
  { event: 'PostToolUse', matcher: 'Edit|Write|MultiEdit|NotebookEdit|Bash', command: `node "${base}/beacon-hook.mjs" tool` },
  { event: 'Stop', command: `node "${base}/beacon-hook.mjs" stop` },
  { event: 'SessionEnd', command: `node "${base}/beacon-hook.mjs" session-end` },
]
const RETIRED_EVENTS = ['Notification', 'PreCompact']

// No file yet: start from nothing. A file that exists but can't be read or
// parsed is the user's, and may hold settings we can't see: it is never
// replaced. Setup stops here and says why, and the file is left exactly as it was.
let settings = {}
let raw = null
try {
  raw = fs.readFileSync(settingsPath, 'utf8')
} catch (err) {
  if (err?.code !== 'ENOENT') {
    console.log(`Could not read ${settingsPath} - left it as it is, and did not install the hooks.`)
    process.exit(0)
  }
}
if (raw !== null && raw.trim() !== '') {
  try {
    settings = JSON.parse(raw)
  } catch {
    settings = null
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    console.log(`${settingsPath} is not valid JSON - left it as it is, and did not install the hooks.`)
    console.log('Fix the file (or move it aside) and run setup again.')
    process.exit(0)
  }
}
settings.hooks = settings.hooks || {}

// Always a fresh install: our own entries (command mentions beacon-insights)
// are removed and written again from the current registrations, so an older
// install's paths, matchers or timeouts never survive a re-run. Any other hook
// a user registered for the same event is left exactly as it was.
const ours = (entry) => entry.hooks?.some((h) => h.command?.includes('beacon-insights'))
const before = JSON.stringify(settings.hooks)
for (const { event, matcher, command } of registrations) {
  const others = (Array.isArray(settings.hooks[event]) ? settings.hooks[event] : []).filter((entry) => !ours(entry))
  const entry = { hooks: [{ type: 'command', command, timeout: HOOK_TIMEOUT }] }
  if (matcher) entry.matcher = matcher
  settings.hooks[event] = [...others, entry]
  console.log(`Installed ${event} hook -> .claude/settings.json`)
}
let changed = JSON.stringify(settings.hooks) !== before

for (const event of RETIRED_EVENTS) {
  if (!Array.isArray(settings.hooks[event])) continue
  const before = settings.hooks[event].length
  // Only strips entries that are ours (command mentions beacon-insights) —
  // any other hook a user registered for the same event is left alone.
  settings.hooks[event] = settings.hooks[event].filter(
    (entry) => !entry.hooks?.some((h) => h.command?.includes('beacon-insights')),
  )
  if (settings.hooks[event].length !== before) {
    changed = true
    console.log(`Removed retired ${event} hook from .claude/settings.json`)
  }
  if (settings.hooks[event].length === 0) delete settings.hooks[event]
}

if (!changed) {
  console.log('All beacon-insights hooks already installed.')
  process.exit(0)
}

fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n')
