import assert from "node:assert/strict";
import { it } from "node:test";
import { approvalFor } from "../approvals.ts";
import { ARTIFACT_TOOLS } from "../catalog.ts";

it("asks nobody about the person's own private artifacts", () => {
	const alone = ARTIFACT_TOOLS.filter(
		({ name }) => approvalFor(name, { slug: "a1", shared_live: "owner" }) !== undefined,
	);
	assert.deepEqual(
		alone.map(({ name }) => name),
		["read_shared_artifact", "declare_capabilities", "read_all_comments", "delete_artifact", "delete_asset"],
	);
});

it("asks about every deletion, naming the artifact", () => {
	const approval = approvalFor("delete_artifact", { slug: "a1", artifact_title: "Report" });
	assert.match(approval!.question, /the artifact “Report”.*cannot be undone/);
	assert.match(approvalFor("delete_asset", { slug: "a1", id: "f" })!.question, /claude\.ai\/code\/artifact\/a1/);
	assert.equal(approval!.remember, undefined);
});

it("asks once per artifact and audience before changing what others see", () => {
	const change = (slug: string, shared_live: string) => approvalFor("publish_files", { slug, shared_live })!;
	assert.match(change("a1", "public").question, /anyone who has its link/);
	assert.match(change("a1", "org").question, /everyone in your organization/);
	assert.match(change("a1", "something-new").question, /other people/);
	const remembered = [change("a1", "public"), change("a1", "org"), change("b2", "public")].map(
		({ remember }) => remember,
	);
	assert.equal(new Set(remembered).size, 3);
});

it("asks once per artifact before documents are deleted, not before they are written", () => {
	const write = (slug: string, ...ops: string[]) =>
		approvalFor("db_write", { slug, ops: ops.map((op) => ({ op, path: "rows/one" })) });
	assert.equal(write("a1", "set", "merge", "update"), undefined);
	assert.match(write("a1", "set", "delete")!.question, /Delete documents .*a1.*cannot be undone/);
	assert.equal(write("a1", "delete")!.remember, write("a1", "delete", "delete")!.remember);
	assert.notEqual(write("a1", "delete")!.remember, write("b2", "delete")!.remember);
});

it("asks about deleting documents of a shared artifact apart from other changes to it", () => {
	const write = (op: string) =>
		approvalFor("db_write", { slug: "a1", shared_live: "public", ops: [{ op, path: "a/b" }] })!;
	assert.match(write("delete").question, /Delete documents .*a1.*anyone who has its link.*cannot be undone/);
	assert.notEqual(write("delete").remember, write("set").remember);
});

it("names the powers a page asks for", () => {
	const approval = approvalFor("declare_capabilities", { slug: "a1", capabilities: { db: {}, mcp: {} } });
	assert.match(approval!.question, /use: db, mcp\./);
});
