import { randomBytes } from "node:crypto";
import {
	agentTool,
	arr,
	type Context,
	type JsonObject,
	type JsonValue,
	obj,
	PluginError,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import type { ArtifactTool } from "./catalog.ts";
import { ArtifactToolsKind } from "./contract.ts";
import type { Approvals } from "./gate.ts";
import { runTool } from "./operations.ts";
import { claudeArtifactsPlugin } from "./plugin.ts";
import type { BinaryAnswer } from "./relay/answer.ts";
import type { MachineFiles } from "./relay/hand-over.ts";
import type { JsonRecord } from "./relay/json.ts";
import { ApprovalNeeded, ClaudeProblem } from "./relay/problem.ts";
import type { ClaudeRelay } from "./relay/relay.ts";

export type AgentToolsOptions = {
	readonly relay: () => ClaudeRelay;
	readonly approvals: Approvals;
	/** The folder of the agent's machine where the session's received files go. */
	readonly receivedFolder: (env: ExecutionEnv, context: Context) => Promise<string>;
};

const Answer = obj({ data: unknown(), text: str(), files: arr(obj({ path: str(), mimeType: str() })) });

/** The installed name of artifact tool `name`, as calls and cards carry it. */
export function installedName(name: string): string {
	return agentTool(ArtifactToolsKind.name, name.replaceAll("_", "-"));
}

export function artifactTool(
	tool: ArtifactTool,
	{ relay, approvals, receivedFolder }: AgentToolsOptions,
): CodeModeTool {
	return defineTool({
		name: installedName(tool.name),
		description: tool.description,
		parameters: tool.parameters,
		structuredOutputSchema: Answer,
		replay: tool.writes ? "unsafe" : "safe",
		subject: (args, outcome) => subjectOf(args as JsonRecord, outcome?.structuredOutput),
		execute: async (args, api, context) => {
			const input = args as JsonRecord;
			const { env } = api;
			try {
				const approved = await approvals.given(tool.name, input, api, context);
				const { data, text, binaries, saved } = await runTool(tool, input, {
					relay: relay(),
					files: filesOf(env, context),
					approved,
					signal: context.abortSignal,
				});
				const files = [
					...saved,
					...(binaries.length === 0
						? []
						: await received(machine(env), await receivedFolder(machine(env), context), binaries, context)),
				];
				return answered({ data: data as JsonObject, text, files });
			} catch (error) {
				if (error instanceof ApprovalNeeded) {
					approvals.want(tool.name, input, error.question);
					throw new PluginError(
						claudeArtifactsPlugin.id("approval-needed"),
						`claude-artifacts: a person has to approve this first: ${error.question} Make the same call again and Pi asks them.`,
					);
				}
				if (error instanceof ClaudeProblem)
					throw new PluginError(claudeArtifactsPlugin.id(error.code), `claude-artifacts: ${error.message}`);
				throw error;
			}
		},
	});
}

/** What a settled script keeps of a call, for its card: the artifact's title and link. */
function subjectOf(input: JsonRecord, output: JsonValue | undefined): JsonObject {
	const data = (output as { readonly data?: JsonRecord } | undefined)?.data ?? {};
	const title = [data.title, input.artifact_title, input.title].find((each) => typeof each === "string");
	const url = data.url;
	return {
		...(typeof title === "string" ? { title: title.slice(0, 200) } : {}),
		...(typeof url === "string" ? { url: url.slice(0, 400) } : {}),
	};
}

function machine(env: ExecutionEnv | undefined): ExecutionEnv {
	if (env === undefined)
		throw new ClaudeProblem("failed", "This session works on no machine, so there is no place for files.");
	return env;
}

function filesOf(env: ExecutionEnv | undefined, context: Context): MachineFiles {
	const full = async (path: string) => unwrapped(await machine(env).absolutePath(path, context));
	return {
		size: async (path) => unwrapped(await machine(env).fileInfo(await full(path), context)).size,
		read: async (path) => unwrapped(await machine(env).readBinaryFile(await full(path), context)),
		write: async (folder, path, bytes) => {
			const target = unwrapped(await machine(env).joinPath([await full(folder), ...path.split("/")], context));
			const parent = unwrapped(await machine(env).joinPath([target, ".."], context));
			unwrapped(await machine(env).createDir(parent, { recursive: true }, context));
			unwrapped(await machine(env).writeFile(target, bytes, context));
			return target;
		},
	};
}

async function received(
	env: ExecutionEnv,
	folder: string,
	binaries: readonly BinaryAnswer[],
	context: Context,
): Promise<{ path: string; mimeType: string }[]> {
	unwrapped(await env.createDir(folder, { recursive: true }, context));
	const files: { path: string; mimeType: string }[] = [];
	for (const { name, mimeType, bytes } of binaries) {
		const unique = `${randomBytes(4).toString("hex")}-${name.replace(/[^\w.-]+/g, "-")}`;
		const path = unwrapped(await env.joinPath([folder, unique], context));
		unwrapped(await env.writeFile(path, bytes, context));
		files.push({ path, mimeType });
	}
	return files;
}

function unwrapped<T>(
	result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: Error },
): T {
	if (result.ok) return result.value;
	throw new ClaudeProblem("failed", result.error.message);
}
