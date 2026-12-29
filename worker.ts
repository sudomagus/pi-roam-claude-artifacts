import {
	bool,
	type Context,
	contribute,
	defineFacet,
	type FacetSelf,
	forbidden,
	obj,
	opt,
	str,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { type MachineUploader, MachineUploads } from "@earendil-works/pi-roam/v1/worker/environments";
import {
	againWhen,
	answered,
	type CodeModeTool,
	defineTool,
	type HeldThing,
	HeldThings,
	type Holding,
	managedPart,
	switchesTools,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { artifactTool, installedName } from "./agent-tools.ts";
import { ARTIFACT_TOOLS } from "./catalog.ts";
import { ARTIFACT_SWITCHES, type ArtifactSwitch, type ArtifactToolsId, ArtifactToolsKind } from "./contract.ts";
import { Approvals } from "./gate.ts";
import { DESCRIPTION, INSTRUCTIONS } from "./instructions.ts";
import { claudeArtifactsPlugin } from "./plugin.ts";
import { ClaudeProblem } from "./relay/problem.ts";
import { ClaudeRelay } from "./relay/relay.ts";

type Held = HeldThing<typeof ArtifactToolsKind>;

type SwitchedTool = { readonly tool: CodeModeTool; readonly by: ArtifactSwitch };

export default defineFacet((host, self) => {
	switchesTools(self as FacetSelf, ArtifactToolsKind, {
		description: DESCRIPTION,
		instructions: INSTRUCTIONS,
		names: ARTIFACT_SWITCHES,
		seed: "Claude artifacts",
	});
	// A worker without a machine has no uploads folder: what needs none must still work there.
	let uploads: { readonly value: MachineUploader } | undefined;
	contribute(host, claudeArtifactsPlugin.id("uploads"), (reader) => {
		uploads = reader.registry(MachineUploads);
	});
	contribute(host, claudeArtifactsPlugin.id("part"), (part) => {
		const holding = part.registry(HeldThings);
		const session = part.registry(WorkerRuntime);
		const relay = part.open(
			async () => new ClaudeRelay(),
			(opened) => opened.close(),
		);
		const approvals = new Approvals();
		const tools: readonly SwitchedTool[] = [
			{ tool: statusTool(() => relay.value), by: "read" },
			...ARTIFACT_TOOLS.map((tool) => ({
				tool: artifactTool(tool, {
					relay: () => relay.value,
					approvals,
					receivedFolder: async (env, context) => {
						if (uploads === undefined) throw forbidden("claude-artifacts: this session has no folder for files");
						const folder = await env.joinPath(
							[await uploads.value.folder(env, context), session.value.session],
							context,
						);
						if (!folder.ok) throw folder.error;
						return folder.value;
					},
				}),
				by: tool.switch,
			})),
		];
		const names = new Map(ARTIFACT_TOOLS.map(({ name }) => [installedName(name), name]));
		const gate = approvals.gate((installed) => names.get(installed));
		let nearestNow: ArtifactToolsId | undefined;
		const check = async (held: Held, by: ArtifactSwitch, context: Context) => {
			if (held.ref.state.value.kind === "loading") await settled(held, context);
			const use = held.ref.state.value.kind === "live" ? withTicks(held.ref, "use") : undefined;
			if (held.thing !== nearestNow || use === undefined)
				throw forbidden("claude-artifacts: these tools are no longer given here");
			if (use.disabled.value.includes(by)) throw forbidden(`claude-artifacts: "${by}" is switched off here`);
			if (!worksOnThisDevice(holding.value))
				throw forbidden(
					"claude-artifacts: the person's Claude Code runs on the machine that runs Pi, and this session's agents may " +
						'not work there. Ask a person to give them Work on "This device".',
				);
		};
		thingHarness(part, ArtifactToolsKind, (things) => {
			const nearest = things.at(-1);
			nearestNow = nearest?.thing;
			const use = nearest === undefined ? undefined : withTicks(nearest.ref, "use");
			if (nearest === undefined || use === undefined) return {};
			const off = use.disabled.value;
			return {
				tools: tools
					.filter(({ by }) => !off.includes(by))
					.map(({ tool, by }) => ({
						...tool,
						execute: async (args, api, context) => {
							await check(nearest, by, context);
							return tool.execute(args, api, context);
						},
					})),
				hooks: [gate],
				...managedPart(off),
				again: againWhen([use.disabled], (now) => ARTIFACT_SWITCHES.filter((name) => now.includes(name)).join(",")),
			};
		});
	});
});

function statusTool(relay: () => ClaudeRelay): CodeModeTool {
	return defineTool({
		name: installedName("status"),
		description:
			"Says whether artifacts work here: `ready`, the Claude Code version and plan, or the `problem` and how to fix it.",
		parameters: obj({}),
		structuredOutputSchema: obj({ ready: bool(), version: opt(str()), plan: opt(str()), problem: opt(str()) }),
		replay: "safe",
		execute: async () => {
			try {
				const { version, plan } = await relay().status();
				return answered({ ready: true, version, ...(plan === undefined ? {} : { plan }) });
			} catch (error) {
				if (error instanceof ClaudeProblem) return answered({ ready: false, problem: error.message });
				throw error;
			}
		},
	});
}

function worksOnThisDevice(holding: Holding | undefined | null): boolean {
	for (const things of holding?.things.values() ?? [])
		if (things.some(({ kind, granted }) => kind === ThisDevice.name && granted.has("work"))) return true;
	return false;
}

async function settled(held: Held, context: Context): Promise<void> {
	try {
		await until(held.ref.state, ({ kind }) => kind !== "loading", context);
	} catch {
		context.abortSignal?.throwIfAborted();
	}
}
