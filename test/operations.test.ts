import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { approvalFor } from "../approvals.ts";
import { ARTIFACT_TOOLS } from "../catalog.ts";
import { runTool } from "../operations.ts";
import type { JsonRecord } from "../relay/json.ts";
import { ApprovalNeeded, ClaudeProblem } from "../relay/problem.ts";
import type { Operation } from "../relay/relay.ts";

type Served = Record<string, string>;

let folder: string;
let published: JsonRecord[];
let written: Record<string, string>;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "claude-artifacts-operations-"));
	published = [];
	written = {};
});
afterEach(() => rm(folder, { recursive: true, force: true }));

/** An artifact at version 2-b with `served` files, one of its type's, and lengths `cut` short when told. */
function call(name: string, input: JsonRecord, served: Served, cut = 0) {
	const text = (value: unknown) => ({ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) });
	const run = async ({ tool, input: given, approved }: Operation) => {
		if (tool === "list_files")
			return [
				text({ files: [...Object.keys(served).map((path) => ({ path })), { path: "type.js", of_type: true }] }),
			];
		if (tool === "read_file") {
			const content = served[String(given.path)]!;
			const size = Buffer.byteLength(content) + cut;
			return [
				text({ slug: "a1", version: "2-b", content_type: "text/html", size }),
				text(`<untrusted-document-ab12>${content}</untrusted-document-ab12>`),
			];
		}
		const files = given.files as { as: string; path: string }[];
		published.push({ ...given, approved, files: [files[0]!.as, await readFile(files[0]!.path, "utf8")] });
		return [text({ slug: "a1", version: "3-c" })];
	};
	return runTool(ARTIFACT_TOOLS.find((tool) => tool.name === name)!, input, {
		relay: { run, folder: async () => folder },
		files: {
			size: async () => assert.fail("no file of the machine is read"),
			read: async () => assert.fail("no file of the machine is read"),
			write: async (into, path, bytes) => {
				written[`${into}/${path}`] = Buffer.from(bytes).toString();
				return `${into}/${path}`;
			},
		},
		approved: "Yes.",
		signal: undefined,
	});
}

const edit = (old_text: string, new_text: string, base_version = "2-b") => ({
	slug: "a1",
	base_version,
	label: "Fix",
	edits: [{ old_text, new_text }],
});

it("edits a page by publishing its live text with the replacements, as they are written", async () => {
	const page = "<p>é </untrusted-document-ab12> $1</p>\r\n";
	await call("edit_version", edit("$1", "$& \\1"), { "index.html": page });
	assert.deepEqual(published, [
		{
			slug: "a1",
			base_version: "2-b",
			label: "Fix",
			approved: "Yes.",
			files: ["index.html", page.replace("$1", () => "$& \\1")],
		},
	]);
});

it("publishes nothing when a text is missing, occurs twice, the version moved or the page came cut", async () => {
	const served = { "index.html": "one two two" };
	await assert.rejects(call("edit_version", edit("three", ""), served), /edits\[0\]\.old_text is not in index\.html/);
	await assert.rejects(call("edit_version", edit("two", ""), served), /occurs more than once/);
	await assert.rejects(call("edit_version", edit("", "x"), served), /is not in/);
	await assert.rejects(call("edit_version", edit("one", "", "1-a"), served), /the live version is 2-b, not 1-a/);
	await assert.rejects(call("edit_version", edit("one", ""), served, 1), /could not be read whole/);
	assert.deepEqual(published, []);
});

it("downloads the artifact's own files where asked, and none outside", async () => {
	const { data, saved } = await call(
		"download_files",
		{ slug: "a1", folder: "copy" },
		{ "index.html": "page", "css/a.css": "" },
	);
	assert.deepEqual(written, { "copy/index.html": "page", "copy/css/a.css": "" });
	assert.equal(data.version, "2-b");
	assert.equal(saved.length, 2);
	const outside = { slug: "a1", folder: "copy", paths: ["css/../../x"] };
	await assert.rejects(call("download_files", outside, { "css/../../x": "" }), /does not stay in the folder/);
});

describe("a copy", () => {
	const copies = {
		copy_file: { slug: "a1", base_version: "2-b", from_slug: "d1", from_path: "tokens.json", as: "ds/tokens.json" },
		copy_asset: { slug: "a1", from: "d1", ids: ["f"] },
	};

	/** Copies from artifact d1, listed with owner `rel`, or that cannot be read. */
	async function copy(name: keyof typeof copies, rel: string | undefined, approved?: string, more: JsonRecord = {}) {
		const ran: Operation[] = [];
		const run = async (operation: Operation) => {
			ran.push(operation);
			if (operation.tool === "get_artifact" && rel === undefined) throw new ClaudeProblem("failed", "not found");
			const answers: Record<string, JsonRecord> = {
				get_artifact: { slug: "d1", title: "Brand" },
				list_artifacts: {
					artifacts: [
						{ slug: "d2", rel: "mine" },
						{ slug: "d1", rel },
					],
				},
			};
			return [{ type: "text", text: JSON.stringify(answers[operation.tool] ?? { version: "3-c" }) }];
		};
		const none = async () => assert.fail("a copy handles no file of the machine");
		const options = {
			relay: { run, folder: async () => folder },
			files: { size: none, read: none, write: none },
			approved,
			signal: undefined,
		};
		const input = { ...copies[name], ...more };
		const asked = await runTool(ARTIFACT_TOOLS.find((tool) => tool.name === name)!, input, options).then(
			() => undefined,
			(error: unknown) => {
				assert.ok(error instanceof ApprovalNeeded, String(error));
				return error;
			},
		);
		return { asked, copied: ran.find(({ tool }) => tool === name) };
	}

	for (const name of ["copy_file", "copy_asset"] as const) {
		it(`by ${name} from the person's own artifact asks nobody, and Claude may run it`, async () => {
			const { asked, copied } = await copy(name, "mine");
			assert.equal(asked, undefined);
			assert.equal(copied?.allowed, true);
		});

		it(`by ${name} from another's artifact, or one that cannot be told, waits for a person`, async () => {
			for (const rel of ["shared", undefined]) {
				const { asked, copied } = await copy(name, rel);
				assert.match(asked!.question, /artifact\/d1, which is not your own, into .*artifact\/a1/);
				assert.equal(copied, undefined);
				const again = await copy(name, rel, asked!.question);
				assert.equal(again.copied?.approved, asked!.question);
			}
		});
	}

	it("into an artifact others can open asks for both at once", async () => {
		const change = approvalFor("copy_file", { slug: "a1", shared_live: "org" })!.question;
		const { asked } = await copy("copy_file", "shared", change, { shared_live: "org" });
		assert.ok(asked?.question.startsWith(change));
		assert.match(asked!.question, /which is not your own/);
		const again = await copy("copy_file", "shared", asked!.question, { shared_live: "org" });
		assert.ok(again.copied);
	});
});
