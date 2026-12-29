import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	SHOTS,
	TEST_MODEL_PROVIDER,
} from "@earendil-works/pi-roam/v1/testing";
import { ArtifactToolsKind } from "../contract.ts";
import { pluginCopy } from "./plugin-copy.ts";
import { ScriptedProject } from "./scripted-project.ts";

const TOOLS = "tools.sudomagus__claude_artifacts__tools__";

describe("on the page", { skip: BROWSER_SKIP }, () => {
	let page: OpenedPage;
	let p: ScriptedProject;
	let plugin: Awaited<ReturnType<typeof pluginCopy>>;
	before(async () => {
		process.env.CLAUDE_ARTIFACTS_COMMAND = fileURLToPath(new URL("fake-claude.mjs", import.meta.url));
		await mkdir(SHOTS, { recursive: true });
		plugin = await pluginCopy();
		page = await openPage({ plugins: [plugin.path, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, context);
		p = await ScriptedProject.make(page.server, page.as);
	});
	after(async () => {
		await page?.close(context);
		await p?.remove();
		await plugin?.remove();
	});

	it("shows a saved artifact as a card that opens it on claude.ai", async () => {
		await writeFile(join(p.folder, "page.html"), "<!DOCTYPE html><title>Report</title>");
		await p.run(
			`await ${TOOLS}publish_files({ title: "Weekly figures", files: [{ as: "index.html", path: "page.html" }] });`,
		);
		await page.open(`/at/w/${p.session}`);
		const card = '[data-claude-artifact="https://claude.ai/artifact/a1"]';
		await page.browser.wait(`document.querySelector(${JSON.stringify(card)}) !== null`);
		assert.match(await page.browser.text(card), /Weekly figures/);
		await page.browser.screenshot(join(SHOTS, "claude-artifacts-card.png"));
		await page.browser.size(PHONE);
		await page.browser.screenshot(join(SHOTS, "claude-artifacts-card-phone.png"));
		await page.browser.size(DESKTOP);
	});

	it("asks before a deletion with the artifact's name on the card", async () => {
		const answered = p.run(`await ${TOOLS}delete_artifact({ slug: "a1", artifact_title: "Weekly figures" });`);
		await p.asked();
		await page.open(`/at/w/${p.session}`);
		await page.browser.wait('document.body.innerText.includes("Permanently delete the artifact “Weekly figures”")');
		await page.browser.screenshot(join(SHOTS, "claude-artifacts-approval.png"));
		await p.answer(false);
		await answered;
	});

	it("shows a place's switches in its Settings", async () => {
		const thing = await p.asServer(async (ctx) => {
			const by = { kind: "person", person: page.as.person } as const;
			const make = {
				workspace: p.workspace,
				name: "Claude artifacts",
				input: { disabled: ["delete" as const] },
				by,
			};
			return (await makeThing(await ctx.get(Things, {}), ArtifactToolsKind, make, ctx)).thing;
		});
		await page.open(`/at/w/${p.workspace}/t/${thing}/settings`);
		await page.browser.wait("document.querySelectorAll('[data-switch]').length >= 5");
		await page.browser.screenshot(join(SHOTS, "claude-artifacts-settings.png"));
	});
});
