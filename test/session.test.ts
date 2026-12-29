import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { ArtifactToolsKind } from "../contract.ts";
import { pluginCopy } from "./plugin-copy.ts";
import { ScriptedProject } from "./scripted-project.ts";

const TOOLS = "tools.sudomagus__claude_artifacts__tools__";

let t: TestServer;
let owner: PagePerson;
let p: ScriptedProject;
let plugin: Awaited<ReturnType<typeof pluginCopy>>;

before(async () => {
	process.env.CLAUDE_ARTIFACTS_COMMAND = fileURLToPath(new URL("fake-claude.mjs", import.meta.url));
	plugin = await pluginCopy();
	t = await testServer({ plugins: [plugin.path, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
});
after(async () => {
	await t?.close(context);
	await plugin?.remove();
});
beforeEach(async () => {
	p = await ScriptedProject.make(t, owner);
});
afterEach(() => p?.remove());

it("publishes a file of the session's folder and answers its link as a value", async () => {
	await writeFile(join(p.folder, "page.html"), "<!DOCTYPE html><title>Report</title>");
	const answer = await p.run(
		`const made = await ${TOOLS}publish_files({ title: "Report", files: [{ as: "index.html", path: "page.html" }] });` +
			"return JSON.stringify([made.data.url, made.data.files, made.text]);",
	);
	assert.match(answer, /https:\/\/claude\.ai\/artifact\/a1/);
	assert.match(answer, /<!DOCTYPE html><title>Report<\/title>/);
	assert.match(answer, /A note\./);
});

it("saves an artifact's picture on the session's machine", async () => {
	const answer = await p.run(`return (await ${TOOLS}read_file({ slug: "a1", path: "img/logo.png" })).files[0].path;`);
	const path = /\/\S+-logo\.png/.exec(answer)?.[0];
	assert.ok(p.session !== undefined && path?.includes(p.session), answer);
	assert.deepEqual([...(await readFile(path!)).subarray(1, 4)], [...Buffer.from("PNG")]);
	await rm(path!);
});

it("deletes only once the person said yes on its card", async () => {
	const script = `return JSON.stringify((await ${TOOLS}delete_artifact({ slug: "a1", artifact_title: "Report" })).data.slug);`;
	const answered = p.run(script);
	await p.asked();
	assert.equal(await p.turns("delete_artifact"), 0, "nothing runs while the person is asked");
	await p.answer(true);
	assert.match(await answered, /a1/);
	assert.equal(await p.turns("delete_artifact"), 1);
});

it("deletes nothing when the person says no", async () => {
	const answered = p.run(`return await ${TOOLS}delete_artifact({ slug: "a1", artifact_title: "Report" });`);
	await p.answer(false);
	assert.match(await answered, /did not approve this\. Nothing was changed/);
	assert.equal(await p.turns("delete_artifact"), 0);
});

it("asks once before changing an artifact others can open", async () => {
	const change = `${TOOLS}db_write({ slug: "a1", shared_live: "public", ops: [{ op: "delete", path: "a/b" }] })`;
	const answered = p.run(`await ${change}; await ${change}; return "both";`);
	await p.answer(true);
	assert.match(await answered, /both/);
	assert.equal(await p.turns("db_write"), 2);
});

it("asks again before deleting documents of a shared artifact whose changes were approved", async () => {
	const write = (op: string) =>
		`await ${TOOLS}db_write({ slug: "a1", shared_live: "public", ops: [{ op: "${op}", path: "a/b", data: {} }] });`;
	const answered = p.run(`${write("set")} ${write("delete")} return "deleted";`);
	await p.answer(true);
	await p.answer(false);
	assert.match(await answered, /did not approve this\. Nothing was changed/);
	assert.equal(await p.turns("db_write"), 1);
});

it("copies from an artifact that is not the person's own only once they said yes, once per source", async () => {
	const copy = (as: string) =>
		`${TOOLS}copy_file({ slug: "a1", base_version: "2-b", from_slug: "d1", from_path: "tokens.json", as: "${as}" })`;
	const asked = (as: string) =>
		`await ${copy(as)}.then(() => { throw new Error("ran unasked"); }, (error) => text(error.message)); await ${copy(as)};`;
	const answered = p.run(`${asked("a.json")} ${asked("b.json")} return "copied";`);
	await p.answer(true);
	assert.match(await answered, /a person has to approve this first[\s\S]*copied/);
	assert.equal(await p.turns("copy_file"), 2);
});

it("gives no tool of a group switched off here", async () => {
	await p.asServer(async (ctx) => {
		const by = { kind: "person", person: owner.person } as const;
		const input = { disabled: ["delete" as const] };
		const make = { workspace: p.workspace, name: "Here", input, by };
		await makeThing(await ctx.get(Things, {}), ArtifactToolsKind, make, ctx);
	});
	const answer = await p.run(
		`return JSON.stringify([(await api("sudomagus__claude_artifacts__tools")).includes("delete_artifact"), (await ${TOOLS}get_artifact({ slug: "a1" })).data.slug]);`,
	);
	assert.match(answer, /\[false,"a1"\]/);
});

it("says why artifacts don't work here instead of failing", async () => {
	process.env.FAKE_CLAUDE = "signed-out";
	try {
		assert.match(await p.run(`return JSON.stringify(await ${TOOLS}status({}));`), /"ready":false.*\/login/);
	} finally {
		delete process.env.FAKE_CLAUDE;
	}
});
