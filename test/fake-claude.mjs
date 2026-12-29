#!/usr/bin/env node
import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const scenario = process.env.FAKE_CLAUDE ?? "";
const log = (entry) => {
	if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify(entry)}\n`);
};
const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const answers = new Map();
let requests = 0;
const ask = (request) => {
	const request_id = `claude-${++requests}`;
	write({ type: "control_request", request_id, request });
	return new Promise((resolve) => answers.set(request_id, resolve));
};
const hook = (callback_id, input) => ask({ subtype: "hook_callback", callback_id, input });
const finish = (fields = {}) => write({ type: "result", subtype: "success", is_error: false, result: "", ...fields });
const say = (text) => write({ type: "assistant", message: { content: [{ type: "text", text }] } });

const CHANGES = ["publish_files", "copy_file", "db_write", "delete_artifact"];
const TOOLS = [
	"guide",
	"list_artifacts",
	"get_artifact",
	"read_artifact",
	"read_file",
	"publish_files",
	"copy_file",
	"edit_version",
	"db_write",
	"delete_artifact",
	"list_files",
];

log({ started: true, args: process.argv.slice(2), env: process.env, cwd: process.cwd() });

function resultOf(name, input) {
	const text = (value) => ({ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) });
	const files = (input.files ?? []).map((file) => ({
		as: file.as,
		content: file.path && readFileSync(file.path, "utf8"),
	}));
	if (name === "guide") return [text("# Pages"), text("Write a good page.")];
	if (name === "read_file")
		return [
			text({ path: "logo.png" }),
			text("[Resource from claude-artifacts at artifact://a1/img/logo.png] "),
			{ type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } },
		];
	return [
		text({
			slug: "a1",
			version: "2-b",
			title: input.title ?? "Report",
			url: "https://claude.ai/artifact/a1",
			input,
			files,
		}),
		text("A note."),
	];
}

async function turn(content) {
	const [, tool] = /^Tool: mcp__claude-artifacts__(\S+)$/m.exec(content);
	const approved = /^The person approved this in Pi: (.*)$/m.exec(content)?.[1];
	const allowed = /^The person's rules in Pi let this change run without asking them\.$/m.test(content);
	log({ turn: tool, content, approved, allowed });
	const tool_name = `mcp__claude-artifacts__${tool}`;
	if (scenario === "hang") return;
	if (scenario === "crash") {
		process.stderr.write("out of memory");
		process.exit(3);
	}
	if (scenario === "limit") {
		say("You've hit your session limit.");
		return finish({ is_error: true });
	}
	if (scenario === "declines") {
		say("I won't publish this.");
		return finish();
	}
	if (CHANGES.includes(tool) && approved === undefined && !allowed) {
		say("Nothing says the person consents to this.");
		return finish();
	}
	if (scenario === "wrong-tool") {
		const denied = await hook("before", { tool_name: "Read", tool_input: { file_path: "/etc/passwd" } });
		log({ denied: denied.hookSpecificOutput.permissionDecision });
	}
	const before = await hook("before", { tool_name, tool_input: { placeholder: true } });
	const input = before.hookSpecificOutput.updatedInput;
	if (scenario === "rejects-input") {
		write({
			type: "user",
			message: {
				content: [
					{ type: "tool_result", is_error: true, content: "<tool_use_error>Missing title.</tool_use_error>" },
				],
			},
		});
		say("It failed.");
		return finish();
	}
	const interactive = tool === "delete_artifact";
	if (interactive || tool === "publish_files" || (scenario === "asks" && tool === "get_artifact")) {
		const permission = await ask({
			subtype: "can_use_tool",
			tool_name,
			input,
			description: `Claude asks about ${tool}.`,
			...(interactive ? { requires_user_interaction: true } : {}),
		});
		log({ permission: permission.behavior });
		if (permission.behavior !== "allow") {
			write({
				type: "user",
				message: { content: [{ type: "tool_result", is_error: true, content: permission.message }] },
			});
			return finish();
		}
	}
	if (scenario === "conflict") {
		await hook("failed", { tool_name, error: 'publish_files failed (HTTP 409): {"live":"3-c"}' });
		say("The version moved.");
		return finish();
	}
	const after = await hook("after", { tool_name, tool_input: input, tool_response: resultOf(tool, input) });
	log({ kept: after.hookSpecificOutput.updatedMCPToolOutput, continue: after.continue });
	finish();
}

createInterface({ input: process.stdin })
	.on("line", (line) => {
		const message = JSON.parse(line);
		if (message.type === "control_response") {
			answers.get(message.response.request_id)(message.response.response);
			return;
		}
		if (message.type === "user") {
			turn(message.message.content);
			return;
		}
		const reply = (response) =>
			write({
				type: "control_response",
				response: { subtype: "success", request_id: message.request_id, response },
			});
		if (message.request.subtype === "initialize")
			reply({
				claude_code_version: "9.9.9",
				account:
					scenario === "signed-out"
						? { tokenSource: "none", apiProvider: "firstParty" }
						: { subscriptionType: "Claude Max", apiProvider: "firstParty" },
			});
		else if (scenario === "no-artifacts") reply({ mcpServers: [] });
		else
			reply({
				mcpServers: [{ name: "claude-artifacts", status: "connected", tools: TOOLS.map((name) => ({ name })) }],
			});
	})
	.on("close", () => process.exit(0));
