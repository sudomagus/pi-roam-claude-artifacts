import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, it } from "node:test";
import { approvalFor } from "../../approvals.ts";
import { ARTIFACT_TOOLS } from "../../catalog.ts";
import { type OperationAnswer, runTool } from "../../operations.ts";
import { isRecord, type JsonRecord } from "../../relay/json.ts";
import { ClaudeRelay } from "../../relay/relay.ts";

const NAME = "Pi live test";
const relay = new ClaudeRelay();
let folder: string;

before(async () => {
	folder = await mkdtemp(join(tmpdir(), "claude-artifacts-live-"));
});
after(async () => {
	try {
		const { data } = await call("list_artifacts", { query: NAME });
		for (const { slug, title, rel } of (Array.isArray(data.artifacts) ? data.artifacts : []).filter(isRecord))
			if (rel === "mine" && String(title).startsWith(NAME))
				await call("delete_artifact", { slug, artifact_title: title });
	} finally {
		await relay.close();
		await rm(folder, { recursive: true, force: true });
	}
});

/** Runs a tool as the plugin does. Whoever runs this file approves what it does to the artifacts it makes. */
function call(name: string, input: JsonRecord): Promise<OperationAnswer> {
	return runTool(ARTIFACT_TOOLS.find((each) => each.name === name)!, input, {
		relay,
		files: {
			size: async (path) => (await readFile(path)).length,
			read: (path) => readFile(path),
			write: async (into, path, bytes) => {
				await mkdir(dirname(join(into, path)), { recursive: true });
				await writeFile(join(into, path), bytes);
				return join(into, path);
			},
		},
		approved: approvalFor(name, input)?.question,
		signal: undefined,
	});
}

async function file(name: string, content: string | Uint8Array): Promise<string> {
	const path = join(folder, name);
	await writeFile(path, content);
	return path;
}

const page = (body: string) =>
	`<!DOCTYPE html><html><head><title>Pi live test</title></head><body>${body}</body></html>`;

it("offers every tool of the catalog", async () => {
	const { tools } = await relay.status();
	assert.deepEqual(
		ARTIFACT_TOOLS.filter(({ composed }) => !composed)
			.map(({ name }) => name)
			.filter((name) => !tools.includes(name)),
		[],
	);
});

it("gives Claude's guides whole", async () => {
	for (const topic of ["pages", "design", "diagrams"])
		assert.ok((await call("guide", { topic })).text.length > 2_000, topic);
	assert.match((await call("guide", { intent: "slides" })).text, /create_from_type/);
});

it("creates, edits and protects a page made of several files", async () => {
	const pixel = Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
		"base64",
	);
	const font = randomBytes(2_000);
	const files = [
		{ as: "index.html", path: await file("index.html", page('<h1>One “é” 🎉</h1><img src="img/a.png">')) },
		{ as: "img/a.png", path: await file("a.png", pixel) },
		{ as: "fonts/body.woff2", path: await file("body.woff2", font) },
	];
	const { data } = await call("publish_files", { title: "Pi live test", icon: "flask", files });
	const { slug, version } = data;
	assert.match(String(data.url), /^https:\/\/claude\.ai\/artifact\//);
	const picture = await call("read_file", { slug, path: "img/a.png" });
	assert.deepEqual(
		picture.binaries.map(({ name, mimeType }) => [name, mimeType]),
		[["a.png", "image/png"]],
	);
	const read = await call("read_file", { slug, path: "fonts/body.woff2" });
	assert.deepEqual(Buffer.from(read.binaries[0]!.bytes), font);
	const edits = [{ old_text: "One “é” 🎉", new_text: "Two <b>“quoted”</b> \\ $& ü" }];
	const edited = await call("edit_version", { slug, base_version: version, edits });
	assert.match((await call("read_artifact", { slug })).text, /Two <b>“quoted”<\/b> \\ \$& ü/);
	await assert.rejects(call("edit_version", { slug, base_version: version, edits }), /the live version is/);
	const outdated = [{ as: "index.html", path: await file("outdated.html", page("Old")) }];
	await assert.rejects(call("publish_files", { slug, base_version: version, files: outdated }), /base_version/);
	const { saved, data: downloaded } = await call("download_files", { slug, folder: join(folder, "copy") });
	assert.equal(downloaded.version, edited.data.version);
	assert.deepEqual(saved.map(({ path }) => path.slice(folder.length)).sort(), [
		"/copy/fonts/body.woff2",
		"/copy/img/a.png",
		"/copy/index.html",
	]);
	assert.deepEqual(await readFile(join(folder, "copy/fonts/body.woff2")), font);
	assert.deepEqual(await readFile(join(folder, "copy/img/a.png")), pixel);
	assert.notEqual(edited.data.version, version);
});

it("carries a large page both ways", async () => {
	const body = Array.from({ length: 6_000 }, (_, line) => `<p>Line ${line} ${"lorem ipsum ".repeat(4)}</p>`).join(
		"\n",
	);
	const files = [{ as: "index.html", path: await file("large.html", page(body)) }];
	const { slug } = (await call("publish_files", { title: "Pi live test large", icon: "book", files })).data;
	const { text } = await call("read_file", { slug, path: "index.html", offset: 5_990, limit: 20 });
	assert.match(text, /Line 5995 /);
});

it("creates a deck from its type and gets the instructions to fill it", async () => {
	const { text } = await call("guide", { intent: "slides" });
	const type = /[0-9a-f]{8}-[0-9a-f-]{27}/.exec(text)?.[0];
	const deck = await call("create_from_type", { slug: type, title: "Pi live test deck" });
	assert.ok(`${JSON.stringify(deck.data)}${deck.text}`.length > 10_000);
	assert.ok(String(deck.data.url).startsWith("https://claude.ai/"));
	const tokens = '{"color":{}}';
	const files = [
		{ as: "index.html", path: await file("source.html", page("Source")) },
		{ as: "project/tokens.json", path: await file("tokens.json", tokens) },
	];
	const source = await call("publish_files", { title: "Pi live test source", icon: "palette", files });
	const { slug } = deck.data;
	const as = "project/ds/brand/tokens.json";
	await call("copy_file", {
		slug,
		base_version: deck.data.version,
		from_slug: source.data.slug,
		from_path: "project/tokens.json",
		as,
	});
	assert.ok((await call("read_file", { slug, path: as })).text.includes(tokens));
});

it("keeps data in a page's database", async () => {
	const files = [{ as: "index.html", path: await file("data.html", page("<h1>Data</h1>")) }];
	const { slug, version } = (await call("publish_files", { title: "Pi live test data", icon: "table", files })).data;
	await call("declare_capabilities", { slug, base_version: version, capabilities: { db: {} } });
	const document = { name: "é", nested: { list: Array.from({ length: 200 }, (_, index) => `row ${index}`) } };
	await call("db_write", { slug, ops: [{ op: "set", path: "rows/one", data: document }] });
	const path = await file("two.json", JSON.stringify({ name: "two" }));
	await call("db_write_files", { slug, files: [{ op: "set", path: "rows/two", file_path: path }] });
	await call("db_write", { slug, ops: [{ op: "delete", path: "rows/gone" }] });
	const { data, text } = await call("db_list", { slug, collection: "rows" });
	assert.match(`${JSON.stringify(data)}${text}`, /row 199[\s\S]*two/);
	assert.ok((await call("read_comments", { slug })).data);
});
