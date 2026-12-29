# How it works

The plugin gives Pi's agents the tools of Claude Code's own artifacts server. This page says what runs where, and why.

## The path of a call

```text
Pi's agent ── script ──► plugin, in the session's worker ──► claude -p ──► claude.ai
                          approvals · file copies             Claude makes the call
```

1. The agent calls a tool, such as `publish_files`, from a script.
2. When the call cannot be undone or reaches other people, the plugin parks it and asks a person (`gate.ts`).
3. The plugin copies the files the call names into a private folder, from whichever machine the session works on (`relay/hand-over.ts`).
4. It asks Claude, in a `claude -p` process, to make that one call (`relay/relay.ts`). A hook gives the tool the exact input, so the model never has to copy it, and refuses any other tool.
5. A second hook takes the whole answer for Pi, and leaves the model one short line. The plugin sorts it into `data`, `text` and `files` (`relay/answer.ts`).

The process starts at the first call, serves one session, and ends after three idle minutes.

## Why a model makes the calls

Claude Code offers three ways to reach artifacts. We tried each with version 2.1.358:

| Way | Result |
| --- | --- |
| `claude mcp serve` | Creates artifacts, but refuses to update or delete them: it keeps no record of what was read and can ask nobody for confirmation |
| The control protocol's `mcp_call` | With permission checks it answers "only Claude can call Artifacts tools here" |
| A turn of Claude, with hooks and permissions | Does everything, and Claude Code's own checks stay in place |

The plugin takes the third. With each change it says what the person's rules in Pi decided: they approved it, or it runs without asking them. It never claims an approval it does not have, and Claude declines a change that comes without either.

## Copies between artifacts

Files copied from another organization mark an artifact as written from outside, for good. Before a copy, the plugin therefore looks the source up in the person's own list of artifacts, which takes two more calls. When it is theirs, the copy runs. Otherwise the call fails and says so, and the same call made again asks the person.

## Two tools made here

Claude Code turns `edit_version` off in this mode and says to publish files instead. The plugin's `edit_version` does so: it reads the live file, checks its length and version, applies the replacements and publishes it. `download_files` saves an artifact's live files byte for byte, so that the agent can change them with its own tools.

## What it relies on

The stream-json protocol, its hooks and its permission requests are those of the Claude Agent SDK. The names of the artifact tools are not a documented interface and may change with Claude Code. Two things limit the harm:

- Every tool takes parameters the catalog does not know yet, and errors from claude.ai reach the agent as they are.
- `npm run test:live` checks every tool's name and the whole life of an artifact against the real service.

Claude's guides are read from your Claude Code at each use. This repository holds no copy of them.
