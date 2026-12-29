# Troubleshooting

Ask the agent whether Claude artifacts work here. Its `status` tool names the problem; this page says how to fix each.

## Claude Code is not installed

Pi looks for `claude` in the `PATH` of its server, then in `~/.local/bin`, `~/.claude/local`, `/opt/homebrew/bin` and `/usr/local/bin`. If yours is elsewhere, set `CLAUDE_ARTIFACTS_COMMAND` to its full path in the environment of the Pi server and restart Pi.

## Claude Code is not signed in

Run `claude` as the user that runs Pi, then `/login`, and choose your claude.ai account. The plugin ignores `ANTHROPIC_API_KEY` and gateway settings, because artifacts need that account.

## Claude Code gave no access to artifacts

Check that:

- your plan includes artifacts, and your organization allows them
- Claude Code is up to date: run `claude update`
- neither `CLAUDE_CODE_DISABLE_ARTIFACT` nor `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set for the Pi server

The plugin does not load your Claude Code settings files, so `"enableArtifact": false` there does not turn it off. Switch the tools off in Pi instead.

## The agents may not work on this device

The session's agents need the Work right on **This device**, where Claude Code runs. A session that works on another machine needs it too. Give it in the settings of This device, under Share.

## Claude declined an operation

Claude reads what it is asked to do, and may refuse, for example a page that imitates a real organization. The agent gets its reason. The plugin does not retry it.

## A call took too long

A call ends after five minutes. A change may have been made before that, so have the agent read the artifact before it tries again.
