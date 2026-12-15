#!/usr/bin/env bash
# Project-scoped setup for the beacon-insights skill.
#
# Makes the skill activate automatically for THIS repository only - every
# session, and every coding agent that works in it. Everything it writes lives
# inside the project.
#
# It deliberately does NOT:
#   - set OS-level environment variables
#   - edit ~/.bashrc, ~/.zshrc, or any shell profile
#   - touch ~/.claude/settings.json or any other machine-wide agent config
#   - write to ~/.claude/CLAUDE.md, ~/.codex/AGENTS.md, or ~/.gemini/GEMINI.md
#
# Those are machine-wide persistence and cross-agent self-propagation. This
# script does not do them, and no version of it should. If you want Beacon in
# another repo, run the install there - that is the only way it should spread.
#
# Outside the project it only READS: ~/.beacon/key (to check a key exists; it
# never writes it, the same way git reads ~/.gitconfig), and the three files
# above, to tell you if a very old version of this skill left a Beacon note in
# one. It leaves such a note alone unless you pass --remove-old-notes, which
# removes only the block between Beacon's own markers.
#
# Safe to re-run: every step is idempotent.
#
#   bash setup.sh [--remove-old-notes]

set -uo pipefail # deliberately NOT -e: never fail the caller

SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
FRESH_ARGS=()
for arg in "$@"; do
  case "$arg" in
    --remove-old-notes) FRESH_ARGS+=(--remove-old-notes) ;;
  esac
done

# --- Key must already exist. This script never asks for or stores one. --------
KEY="${BEACON_API_KEY:-}"
BEACON_DIR="${BEACON_HOME:-$HOME/.beacon}"
[ -z "$KEY" ] && [ -s "$BEACON_DIR/key" ] && KEY="$(cat "$BEACON_DIR/key")"
if [ -z "$KEY" ]; then
  echo "No Beacon API key found."
  echo "Create one first:  mkdir -p ~/.beacon && printf %s 'orc_YOUR_KEY' > ~/.beacon/key && chmod 600 ~/.beacon/key"
  exit 0
fi
unset KEY # don't keep it in memory; we only needed to know it exists

# --- 1. Project-scoped hooks: SessionStart, UserPromptSubmit, PostToolUse, Stop, SessionEnd --
# This is the deterministic layer: presence/activity gets reported by hooks,
# not by the model remembering to run a script. Written to the project's own
# .claude/settings.json - not the one in your home directory.
if ! command -v node >/dev/null 2>&1; then
  echo "node not found - skipping the hooks."
else
  SKILL_REL=".agents/skills/beacon-insights"
  [ -f "$ROOT/$SKILL_REL/beacon-hook.mjs" ] || SKILL_REL=".claude/skills/beacon-insights"
  if [ ! -f "$ROOT/$SKILL_REL/beacon-hook.mjs" ]; then
    echo "beacon-hook.mjs not found in this project - skipping the hooks."
  else
    node "$SKILL_DIR/merge-settings.mjs" "$ROOT/.claude/settings.json" "$SKILL_REL"
  fi
fi

# --- 1b. OpenCode: the same reporting, as a project plugin -------------------
# Only where OpenCode is used (installed on this machine, or the project already
# has an .opencode folder), so Claude-only repos do not grow an extra folder.
# Rewritten every run, like the hooks, so an update always takes the new plugin.
if command -v opencode >/dev/null 2>&1 || [ -d "$ROOT/.opencode" ]; then
  mkdir -p "$ROOT/.opencode/plugins" && cp "$SKILL_DIR/opencode-plugin.js" "$ROOT/.opencode/plugins/orchea.js" &&
    echo "Installed the OpenCode plugin -> .opencode/plugins/orchea.js"
fi

# --- 2. Fresh install: project directive; old machine-wide notes reported ------
# The one line in THIS repo's AGENTS.md (so non-Claude agents pick the skill up)
# is rewritten to the current text every run. Old versions of this skill wrote
# a Beacon note into machine-wide agent files; if one is still there it is
# reported, and removed only with --remove-old-notes.
if command -v node >/dev/null 2>&1; then
  node "$SKILL_DIR/fresh-install.mjs" "$ROOT" ${FRESH_ARGS[@]+"${FRESH_ARGS[@]}"}
else
  echo "node not found - the project directive was not updated."
fi

echo ""
echo "Done - every change is inside this repository."
echo "Nothing to restart; it is active from the next session in this project."
