#!/bin/sh
# SessionStart: put the shared baseline rules into the session's context.
# Runs on startup, resume, /clear and after compaction, so the rules survive a long session.
# Never blocks a session: a missing file just prints nothing.
cat "${CLAUDE_PLUGIN_ROOT}/BASICS.md" 2>/dev/null || true
exit 0
