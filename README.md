# Claude artifacts

[![CI](https://github.com/sudomagus/pi-roam-claude-artifacts/actions/workflows/ci.yml/badge.svg)](https://github.com/sudomagus/pi-roam-claude-artifacts/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/sudomagus/pi-roam-claude-artifacts)](https://github.com/sudomagus/pi-roam-claude-artifacts/releases/latest)
[![MIT license](https://img.shields.io/github/license/sudomagus/pi-roam-claude-artifacts)](LICENSE)

![Make Claude artifacts from Pi Roam: the plugin that lets your Pi agent build pages, slides and dashboards on claude.ai. In a Pi Roam chat, someone asks for a sales dashboard; an arrow leads to the finished dashboard on claude.ai.](docs/images/banner.png)

Create, update, read and discuss your [claude.ai artifacts](https://code.claude.com/docs/en/artifacts) from any [Pi Roam](https://pi.dev) session. The agent works through your own Claude Code, so it gets the same artifact types, the same design guides and the same account as Claude Code itself.

![A saved artifact in a Pi conversation, with a button that opens it on claude.ai and one that copies its link](docs/images/card.png)

Ask for what you want in the conversation:

- "Make an artifact that explains this pull request."
- "Turn these figures into a dashboard I can share."
- "Update https://claude.ai/artifact/… with this week's numbers."
- "Read the comments on my onboarding page and make the changes they ask for."

## Install

You need:

- Pi Roam 1.12 or later.
- [Claude Code](https://code.claude.com/docs/en/setup) on the machine that runs Pi, signed in with `/login` to a claude.ai account whose plan includes artifacts (Pro, Max, Team or Enterprise). An API key does not give access to artifacts.

```sh
pi-roam plugin install git:github.com/sudomagus/pi-roam-claude-artifacts
```

To stay on one release, add its tag to the source, such as `@v0.1.0`.

Every session has the tools from its next message on. Ask the agent "do Claude artifacts work here?": it checks the installation, and says how to fix what is missing.

## What the agent can do

| Group | What it gives |
| --- | --- |
| Read artifacts | List, read and download your artifacts and those shared with you; read Claude's design guides and artifact types |
| Create and update artifacts | Publish pages from files, edit them in place, start decks, dashboards, designs and whiteboards from their type, upload assets, pin |
| Read and write artifact data | Query and change the database a page keeps |
| Read and answer comments | Read threads, reply, resolve |
| Delete artifacts | Delete an artifact or one of its assets |

Open **Claude artifacts** in the settings of your Pi, a project or a session to switch a group off there and below.

![The switches in a project's settings](docs/images/settings.png)

## When it asks you

A new artifact is private, and only you can share it, from its page on claude.ai. The agent changes your private artifacts without asking. It waits for your answer before it:

- deletes an artifact or one of its uploaded files, every time
- deletes documents from a page's database, once per artifact and session
- changes an artifact that other people can open, once per artifact and session
- copies files from an artifact that is not your own, once per source and session
- gives a page new powers, such as a database or your connectors
- reads something Claude Code itself wants you to confirm, such as a page from another organization

![A card that asks before the agent deletes an artifact](docs/images/approval.png)

## Who can use your account

The tools act as the claude.ai account that Claude Code is signed in to on the machine that runs Pi. Only sessions whose agents may work on **This device** can use them: these agents can already run commands there. If you share your Pi with other people, switch the tools off in the places where their agents should not reach your artifacts.

The plugin runs the unmodified `claude` program. It never reads, stores or sends your sign-in.

## What it costs

Claude itself makes each call, with a small model (Haiku), on your Claude plan. In our measurements one call used the equivalent of about $0.001 at API prices, and took 1 to 5 seconds. Page contents do not go through that model: Pi hands files over directly and receives answers whole.

## What it does not do

- Fill Docs and Sheets artifacts: Claude writes these through a separate connector.
- Wake a session when someone comments. Ask the agent to read the comments.
- Change who can see an artifact.

## Settings

Set these in the environment of the Pi server when you need them:

| Variable | Effect |
| --- | --- |
| `CLAUDE_ARTIFACTS_COMMAND` | The full path of `claude`, when Pi does not find it |
| `CLAUDE_ARTIFACTS_MODEL` | The model that makes the calls, `haiku` unless set |

## Learn more

- [How it works](docs/how-it-works.md): what runs where, and why the calls go through Claude
- [Troubleshooting](docs/troubleshooting.md)
- [Contribute](CONTRIBUTING.md) and [report a vulnerability](SECURITY.md)

## Disclaimer

This is an independent community plugin, released under the [MIT license](LICENSE). It is not affiliated with, endorsed by or supported by Anthropic or Earendil. Claude is a trademark of Anthropic.
