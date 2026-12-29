import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { readAnswer } from "../relay/answer.ts";
import { handOver, type MachineFiles } from "../relay/hand-over.ts";
import type { JsonRecord } from "../relay/json.ts";
import { ApprovalNeeded, ClaudeProblem } from "../relay/problem.ts";
import { ClaudeRelay, type Operation, type RelayOptions } from "../relay/relay.ts";

const FAKE = fileURLToPath(new URL("fake-claude.mjs", import.meta.url));

let folder: string;
let relay: ClaudeRelay;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "claude-artifacts-test-"));
});
afterEach(async () => {
	await relay?.close();
	await rm(folder, { recursive: true, force: true });
});

function start(scenario = "", options: RelayOptions = {}): void {
	relay = new ClaudeRelay({
		connectMs: 400,
		...options,
		env: {
			...process.env,
			CLAUDE_ARTIFACTS_COMMAND: FAKE,
			FAKE_CLAUDE: scenario,
			FAKE_CLAUDE_LOG: join(folder, "log"),
			ANTHROPIC_API_KEY: "never passed on",
			...options.env,
		},
	});
}

async function log(): Promise<JsonRecord[]> {
	const text = await readFile(join(folder, "log"), "utf8");
	return text
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line) as JsonRecord);
}

const read: Operation = { tool: "get_artifact", input: { slug: "a1" }, allowed: false };
const publish: Operation = { tool: "publish_files", input: { title: "Report", files: [] }, allowed: true };
const remove: Operation = { tool: "delete_artifact", input: { slug: "a1", artifact_title: "Report" }, allowed: true };

async function dataOf(operation: Operation) {
	return (await readAnswer(await relay.run(operation))).data;
}

const problem = (code: string, message: RegExp) => (error: unknown) => {
	assert.ok(error instanceof ClaudeProblem, String(error));
	assert.equal(error.code, code);
	assert.match(error.message, message);
	return true;
};

describe("an operation", () => {
	it("runs with exactly the input it was given, however long, and hands the whole answer over", async () => {
		start();
		const content = "x".repeat(200_000);
		const input = { slug: "a1", base_version: "1-a", edits: [{ old_text: content, new_text: "é…" }, 1, 2, 3, 4] };
		assert.deepEqual((await dataOf({ tool: "db_write", input, allowed: true })).input, input);
		const [, turn, kept] = await log();
		assert.ok(String(turn?.content).length < 1_000, "Claude reads a shortened input");
		assert.deepEqual(kept, { kept: "Done: Pi has the result.", continue: false });
	});

	it("shares one Claude Code process between operations, one at a time, in order", async () => {
		start();
		const slugs = ["a", "b", "c", "d"];
		const answers = await Promise.all(slugs.map((slug) => dataOf({ ...read, input: { slug } })));
		assert.deepEqual(
			answers.map(({ input }) => input),
			slugs.map((slug) => ({ slug })),
		);
		assert.equal((await log()).filter(({ started }) => started).length, 1);
	});

	it("goes on after one failed", async () => {
		start("conflict");
		await assert.rejects(relay.run(publish), problem("failed", /HTTP 409.*3-c/));
		await assert.rejects(relay.run(publish), problem("failed", /HTTP 409/));
	});

	it("never lets Claude use another tool", async () => {
		start("wrong-tool");
		await dataOf(read);
		assert.ok((await log()).some(({ denied }) => denied === "deny"));
	});

	it("says what the tool said of an input it refused", async () => {
		start("rejects-input");
		await assert.rejects(relay.run(publish), problem("failed", /^Missing title\.$/));
	});

	it("says why Claude declined", async () => {
		start("declines");
		await assert.rejects(relay.run(publish), problem("declined", /I won't publish this/));
	});

	it("says when the plan's limit is reached", async () => {
		start("limit");
		await assert.rejects(relay.run(read), problem("usage-limit", /session limit/));
	});

	it("is refused when this Claude Code has no such tool", async () => {
		start();
		await assert.rejects(relay.run({ ...read, tool: "from_the_future" }), problem("unavailable", /claude update/));
	});
});

describe("a permission", () => {
	it("is given to a change of the person's own private artifact", async () => {
		start();
		await dataOf(publish);
		assert.ok((await log()).some(({ permission }) => permission === "allow"));
	});

	it("comes with the person's consent, without which Claude declines a change", async () => {
		start();
		await dataOf(publish);
		await dataOf(read);
		const turns = (await log()).filter(({ turn }) => turn !== undefined);
		assert.deepEqual(
			turns.map(({ turn, allowed, approved }) => [turn, allowed, approved]),
			[
				["publish_files", true, undefined],
				["get_artifact", false, undefined],
			],
		);
		await assert.rejects(relay.run({ ...publish, allowed: false }), problem("declined", /consents/));
	});

	it("is never given to a deletion nobody approved", async () => {
		start();
		await assert.rejects(relay.run(remove), new ApprovalNeeded("Claude asks about delete_artifact."));
		assert.ok((await log()).some(({ permission }) => permission === "deny"));
	});

	it("is given to a deletion a person approved, and Claude is told so", async () => {
		start();
		await dataOf({ ...remove, approved: "Permanently delete Report." });
		assert.ok((await log()).some(({ approved }) => approved === "Permanently delete Report."));
	});

	it("goes to a person when Claude Code asks about a read", async () => {
		start("asks");
		await assert.rejects(relay.run(read), ApprovalNeeded);
	});
});

describe("Claude Code", () => {
	it("runs in a folder of its own, signed in to nothing but the person's account", async () => {
		start();
		await dataOf(read);
		const [started] = await log();
		const env = started?.env as JsonRecord;
		assert.equal(env.ANTHROPIC_API_KEY, undefined);
		assert.equal(env.CLAUDE_CODE_ARTIFACT, "1");
		assert.equal(started?.cwd, await relay.folder());
	});

	it("is asked to sign in when it is not", async () => {
		start("signed-out");
		await assert.rejects(relay.status(), problem("signed-out", /\/login/));
	});

	it("is asked for when it is missing", async () => {
		start("", { env: { CLAUDE_ARTIFACTS_COMMAND: "/nowhere/claude" } });
		await assert.rejects(relay.status(), problem("not-installed", /\/nowhere\/claude/));
	});

	it("is said to have no artifacts when it gives none", async () => {
		start("no-artifacts");
		await assert.rejects(relay.status(), problem("unavailable", /plan/));
	});

	it("tells its version and plan", async () => {
		start();
		const { version, plan } = await relay.status();
		assert.deepEqual({ version, plan }, { version: "9.9.9", plan: "Claude Max" });
	});

	it("starts again after it stopped", async () => {
		start("crash");
		await assert.rejects(relay.run(read), problem("stopped", /out of memory/));
		await assert.rejects(relay.run(read), problem("stopped", /out of memory/));
		assert.equal((await log()).filter(({ started }) => started).length, 2);
	});

	it("is ended when an operation is cancelled or takes too long", async () => {
		start("hang", { operationMs: 300 });
		await assert.rejects(relay.run(publish), problem("timeout", /check before trying again/));
		await assert.rejects(relay.run({ ...publish, signal: AbortSignal.timeout(50) }), { name: "TimeoutError" });
	});

	it("ends when idle and starts again when needed", async () => {
		start("", { idleMs: 1 });
		await dataOf(read);
		await new Promise((resolve) => setTimeout(resolve, 300));
		await dataOf(read);
		assert.equal((await log()).filter(({ started }) => started).length, 2);
	});

	it("leaves nothing behind once closed", async () => {
		start();
		await dataOf(read);
		const own = await relay.folder();
		await relay.close();
		assert.equal(existsSync(own), false);
		await assert.rejects(relay.run(read), problem("stopped", /stopping/));
	});
});

describe("an answer", () => {
	it("tells the summary, the texts and the pictures apart", async () => {
		start();
		const content = await relay.run({ tool: "read_file", input: { slug: "a1" }, allowed: false });
		const { data, text, binaries } = await readAnswer(content);
		assert.deepEqual(data, { path: "logo.png" });
		assert.equal(text, "");
		assert.deepEqual(
			binaries.map(({ name, mimeType, bytes }) => ({ name, mimeType, size: bytes.length })),
			[{ name: "logo.png", mimeType: "image/png", size: 8 }],
		);
	});

	it("takes a file Claude Code saved from where it saved it", async () => {
		const saved = join(folder, "blob.woff2");
		await writeFile(saved, "font");
		const { binaries } = await readAnswer([
			{
				type: "text",
				text: `[Resource from claude-artifacts at artifact://a1/fonts/body.woff2] Binary content (font/woff2, 4 bytes) saved to ${saved}`,
			},
		]);
		assert.deepEqual(
			binaries.map(({ name, mimeType, bytes }) => [name, mimeType, Buffer.from(bytes).toString()]),
			[["body.woff2", "font/woff2", "font"]],
		);
	});
});

describe("files to publish", () => {
	const files = (contents: Record<string, string>, size?: number): Pick<MachineFiles, "size" | "read"> => ({
		size: async (path) => size ?? contents[path]!.length,
		read: async (path) => Buffer.from(contents[path]!),
	});

	it("are copied where Claude Code may read them, and removed after", async () => {
		const { input, discard } = await handOver(
			{
				title: "T",
				files: [
					{ as: "index.html", path: "a/page.html" },
					{ as: "x.css", path: "b/page.html" },
				],
			},
			"path",
			files({ "a/page.html": "one", "b/page.html": "two" }),
			folder,
		);
		const copies = (input.files as { as: string; path: string }[]).map(({ path }) => path);
		assert.deepEqual(await Promise.all(copies.map((path) => readFile(path, "utf8"))), ["one", "two"]);
		assert.ok(copies.every((path) => path.startsWith(folder)));
		await discard();
		assert.ok(copies.every((path) => !existsSync(path)));
	});

	it("are refused when too large, before any is read", async () => {
		const huge = files({ "a.html": "" }, 33 * 1024 * 1024);
		await assert.rejects(
			handOver({ files: [{ as: "index.html", path: "a.html" }] }, "path", huge, folder),
			problem("failed", /32 MiB/),
		);
	});

	it("each need a path", async () => {
		await assert.rejects(
			handOver({ files: [{ as: "index.html" }] }, "path", files({}), folder),
			problem("failed", /files\[0\] needs `path`/),
		);
	});
});
