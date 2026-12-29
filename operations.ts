import { posix } from "node:path";
import { approvalFor, copyApproval } from "./approvals.ts";
import { ARTIFACT_TOOLS, type ArtifactTool } from "./catalog.ts";
import { type Answer, readAnswer } from "./relay/answer.ts";
import { handOver, type MachineFiles } from "./relay/hand-over.ts";
import { isRecord, type JsonRecord, textAt } from "./relay/json.ts";
import { ApprovalNeeded, ClaudeProblem } from "./relay/problem.ts";
import type { ClaudeRelay } from "./relay/relay.ts";

export type OperationsOptions = {
	readonly relay: Pick<ClaudeRelay, "run" | "folder">;
	readonly files: MachineFiles;
	/** What a person approved for this call. */
	readonly approved: string | undefined;
	readonly signal: AbortSignal | undefined;
};

export type OperationAnswer = Answer & {
	/** Files the call itself wrote on the agent's machine. */
	readonly saved: readonly { readonly path: string; readonly mimeType: string }[];
};

type LiveFile = {
	readonly bytes: Uint8Array;
	readonly mimeType: string;
	readonly version: string;
	readonly data: JsonRecord;
};

const PAGE = "index.html";
const SAME_TITLE_MAX = 100;

/** Runs one of the catalog's tools: as Claude Code's own, or made of several of them. */
export async function runTool(
	tool: ArtifactTool,
	input: JsonRecord,
	options: OperationsOptions,
): Promise<OperationAnswer> {
	if (tool.name === "edit_version") return { ...(await editVersion(input, options)), saved: [] };
	if (tool.name === "download_files") return downloadFiles(input, options);
	if (tool.sourceField !== undefined) await checkSource(textAt(input, tool.sourceField) ?? "", input, options);
	return { ...(await relayed(tool, input, options)), saved: [] };
}

async function relayed(
	tool: ArtifactTool,
	input: JsonRecord,
	{ relay, files, approved, signal }: OperationsOptions,
): Promise<Answer> {
	const handed =
		tool.fileField === undefined ? undefined : await handOver(input, tool.fileField, files, await relay.folder());
	try {
		const content = await relay.run({
			tool: tool.name,
			input: handed?.input ?? input,
			allowed: tool.writes && approvalFor(tool.name, input) === undefined,
			...(approved === undefined ? {} : { approved }),
			...(signal === undefined ? {} : { signal }),
		});
		return await readAnswer(content);
	} finally {
		await handed?.discard();
	}
}

async function checkSource(source: string, input: JsonRecord, options: OperationsOptions): Promise<void> {
	const { question, remember } = copyApproval(source, input);
	const { approved } = options;
	if (approved?.includes(question) || (await isOwn(source, options))) return;
	if (approved === undefined) throw new ApprovalNeeded(question, remember);
	throw new ApprovalNeeded(`${approved} ${question}`);
}

async function isOwn(artifact: string, options: OperationsOptions): Promise<boolean> {
	const lookup = { ...options, approved: undefined };
	try {
		const { data } = await relayed(toolNamed("get_artifact"), { slug: artifact }, lookup);
		const named = { query: data.title, limit: SAME_TITLE_MAX };
		const { data: found } = await relayed(toolNamed("list_artifacts"), named, lookup);
		return (Array.isArray(found.artifacts) ? found.artifacts : [])
			.filter(isRecord)
			.some(({ slug, rel }) => slug === data.slug && rel === "mine");
	} catch (error) {
		if (error instanceof ClaudeProblem && error.code === "failed") return false;
		throw error;
	}
}

async function editVersion(input: JsonRecord, options: OperationsOptions): Promise<Answer> {
	const { path = PAGE, edits, ...rest } = input;
	const served = String(path);
	const live = await liveFile(input.slug, served, options);
	if (live.version !== input.base_version)
		throw new ClaudeProblem(
			"failed",
			`Nothing was changed: the live version is ${live.version}, not ${String(input.base_version)}. Read it again, ` +
				"redo your edits on what it holds now and give that version.",
		);
	let text = Buffer.from(live.bytes).toString("utf8");
	for (const [index, edit] of (Array.isArray(edits) ? edits : []).filter(isRecord).entries()) {
		const old = textAt(edit, "old_text") ?? "";
		const parts = old === "" ? [] : text.split(old);
		if (parts.length !== 2)
			throw new ClaudeProblem(
				"failed",
				`Nothing was changed: edits[${index}].old_text ${parts.length < 2 ? "is not in" : "occurs more than once in"} ${served}.`,
			);
		text = parts.join(textAt(edit, "new_text") ?? "");
	}
	const edited = Buffer.from(text);
	const files: MachineFiles = {
		...options.files,
		size: async () => edited.length,
		read: async () => edited,
	};
	return relayed(
		toolNamed("publish_files"),
		{ ...rest, files: [{ as: served, path: served }] },
		{ ...options, files },
	);
}

async function downloadFiles(input: JsonRecord, options: OperationsOptions): Promise<OperationAnswer> {
	const folder = textAt(input, "folder") ?? "";
	const paths = Array.isArray(input.paths) ? input.paths.map(String) : await ownPaths(input.slug, options);
	const saved: { path: string; mimeType: string }[] = [];
	let data: JsonRecord = {};
	for (const path of paths) {
		const target = posix.normalize(path);
		if (target.startsWith("..") || posix.isAbsolute(target))
			throw new ClaudeProblem("failed", `"${path}" does not stay in the folder.`);
		const live = await liveFile(input.slug, path, options);
		data = { slug: live.data.slug, version: live.version, url: live.data.url };
		saved.push({ path: await options.files.write(folder, target, live.bytes), mimeType: live.mimeType });
	}
	return { data, text: "", binaries: [], saved };
}

async function ownPaths(slug: unknown, options: OperationsOptions): Promise<string[]> {
	const { data } = await relayed(toolNamed("list_files"), { slug }, options);
	const files = Array.isArray(data.files) ? data.files.filter(isRecord) : [];
	return files
		.filter(({ of_type, ref }) => !of_type && ref === undefined)
		.flatMap((file) => textAt(file, "path") ?? []);
}

/** A file of the live version, byte for byte: refused when the answer does not have its whole length. */
async function liveFile(slug: unknown, path: string, options: OperationsOptions): Promise<LiveFile> {
	const { data, text, binaries } = await relayed(toolNamed("read_file"), { slug, path }, options);
	const document = /<(untrusted-document-\w+)>([\s\S]*)<\/\1>/.exec(text)?.[2];
	const bytes = binaries[0]?.bytes ?? (document === undefined ? undefined : Buffer.from(document));
	if (bytes === undefined || bytes.length !== data.size)
		throw new ClaudeProblem("failed", `${path} could not be read whole. Nothing was changed.`);
	return {
		bytes,
		mimeType: binaries[0]?.mimeType ?? textAt(data, "content_type") ?? "application/octet-stream",
		version: textAt(data, "version") ?? "",
		data,
	};
}

function toolNamed(name: string): ArtifactTool {
	const tool = ARTIFACT_TOOLS.find((each) => each.name === name);
	if (tool === undefined) throw new Error(`no artifact tool ${name}`);
	return tool;
}
