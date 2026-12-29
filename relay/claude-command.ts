import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { ClaudeProblem } from "./problem.ts";

type Environment = Readonly<Record<string, string | undefined>>;

const NOT_INHERITED = [
	"ANTHROPIC_API_KEY",
	"ANTHROPIC_AUTH_TOKEN",
	"ANTHROPIC_BASE_URL",
	"CLAUDECODE",
	"CLAUDE_CODE_ENTRYPOINT",
	"CLAUDE_CODE_USE_BEDROCK",
	"CLAUDE_CODE_USE_FOUNDRY",
	"CLAUDE_CODE_USE_VERTEX",
];

/** The full path of the person's `claude`: `CLAUDE_ARTIFACTS_COMMAND`, else the `PATH`, else where its installers put it. */
export async function findClaude(env: Environment = process.env, home: string = homedir()): Promise<string> {
	const chosen = env.CLAUDE_ARTIFACTS_COMMAND;
	if (chosen !== undefined && chosen !== "") {
		if (isAbsolute(chosen) && (await isExecutable(chosen))) return chosen;
		throw new ClaudeProblem(
			"not-installed",
			`CLAUDE_ARTIFACTS_COMMAND is "${chosen}", which is not the full path of a program Pi can run.`,
		);
	}
	const folders = [
		...(env.PATH ?? "").split(delimiter).filter(isAbsolute),
		join(home, ".local", "bin"),
		join(home, ".claude", "local"),
		"/opt/homebrew/bin",
		"/usr/local/bin",
	];
	for (const folder of folders) {
		const command = join(folder, "claude");
		if (await isExecutable(command)) return command;
	}
	throw new ClaudeProblem(
		"not-installed",
		"Claude Code is not installed on the machine that runs Pi. Ask the person to install it " +
			"(https://code.claude.com/docs/en/setup), then to run `claude` there and sign in with /login.",
	);
}

/**
 * The environment Claude Code runs in: the server's own, without what would sign it in to something else than the
 * person's claude.ai account, which artifacts need.
 */
export function claudeEnvironment(env: Environment = process.env): Record<string, string> {
	const kept = Object.entries(env).filter(
		(entry): entry is [string, string] => entry[1] !== undefined && !NOT_INHERITED.includes(entry[0]),
	);
	return {
		...Object.fromEntries(kept),
		CLAUDE_CODE_ARTIFACT: "1",
		CLAUDE_CODE_ARTIFACT_AUTO_OPEN: "0",
		MAX_MCP_OUTPUT_TOKENS: "250000",
	};
}

async function isExecutable(path: string): Promise<boolean> {
	try {
		await access(path, constants.X_OK);
		return true;
	} catch {
		return false;
	}
}
