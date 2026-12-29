# Contribute

Open an issue before a large change, so that we agree on the approach first. Report vulnerabilities through the [security policy](SECURITY.md), never in an issue.

## Make a change

You need Node.js 26.15.1 or later.

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```

The tests need no Claude account: `test/fake-claude.mjs` speaks Claude Code's protocol. To run those that open a browser too, set `PI_ROAM_BROWSER_TESTS=1` and have Chrome or Chromium installed.

When you change what the plugin sends to Claude Code, also run the live tests:

```sh
npm run test:live
```

They use the account `claude` is signed in to. They create a few private artifacts named "Pi live test", and delete them at the end.

## Try it in your Pi

```sh
pi-roam plugin install .
```

After an edit, press **Apply** on the Plugins page.

## Release

1. Set the version in `package.json` with `npm version <version> --no-git-tag-version`, and the same one in `plugin.json`.
2. Add a `## [<version>]` section to `CHANGELOG.md`.
3. Run the live tests.
4. Merge, then push the tag `v<version>` on `main`.

The release workflow runs every check and publishes the notes of the changelog. It stops if the tag, the two versions and the changelog disagree.

## What we look for

- One subject per pull request, with a test that fails without the change.
- No copy of Claude's guides or tool descriptions: they belong to Anthropic, and the plugin reads them from the installed Claude Code.
- No way around a check of Claude Code or claude.ai. When one refuses, tell the agent why.
- A line in `CHANGELOG.md` when users will notice the change.
- No credentials, links to private artifacts or content from them.

Your contribution is released under the [MIT license](LICENSE).
