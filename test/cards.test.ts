import assert from "node:assert/strict";
import { it } from "node:test";
import { artifactLinkOf } from "../artifact-link.ts";

const url = "https://claude.ai/artifact/a1";

it("finds the saved artifact in what a settled script kept, else in the answer", () => {
	assert.deepEqual(artifactLinkOf({ subject: { title: "Report", url } }), { title: "Report", url });
	assert.deepEqual(artifactLinkOf({ output: JSON.stringify({ data: { title: "Report", url } }) }), {
		title: "Report",
		url,
	});
	assert.equal(artifactLinkOf({ output: "not an answer" }), undefined);
});

it("links to claude.ai only", () => {
	for (const other of [
		"https://claude.ai.example.com/a",
		"javascript:alert(1)",
		"http://claude.ai/artifact/a1",
		"nowhere",
	])
		assert.equal(artifactLinkOf({ subject: { url: other } }), undefined);
});
