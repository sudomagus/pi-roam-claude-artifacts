import type { JsonRecord } from "./relay/json.ts";
import { isRecord, textAt } from "./relay/json.ts";

export type Approval = {
	/** What the person reads, whole. */
	readonly question: string;
	/** Asked at every call, or once in a session for the same artifact. */
	readonly remember: string | undefined;
};

const AUDIENCES: Readonly<Record<string, string>> = {
	public: "anyone who has its link",
	org: "everyone in your organization",
	users: "the people it is shared with",
};

/** What a person must approve before `tool` runs with `input`; `undefined` when it concerns only their private artifact. */
export function approvalFor(tool: string, input: JsonRecord): Approval | undefined {
	const artifact = nameOf(input);
	switch (tool) {
		case "delete_artifact":
			return {
				question: `Permanently delete ${artifact}. Its link stops working for everyone, and this cannot be undone.`,
				remember: undefined,
			};
		case "delete_asset":
			return {
				question: `Permanently delete the file ${textAt(input, "id") ?? ""} from ${artifact}.`,
				remember: undefined,
			};
		case "declare_capabilities":
			return {
				question: `Let the page of ${artifact} use: ${capabilitiesOf(input)}.`,
				remember: undefined,
			};
		case "read_shared_artifact":
			return {
				question: `Read ${artifact}, which someone outside your organization may have written.`,
				remember: `read:${slugOf(input)}`,
			};
		case "read_all_comments":
			return {
				question: `Read every comment on ${artifact}, also those not sent to Claude.`,
				remember: `comments:${slugOf(input)}`,
			};
	}
	const audience = textAt(input, "shared_live");
	const reaches =
		audience === undefined || audience === "" || audience === "owner"
			? undefined
			: `, which reaches ${AUDIENCES[audience] ?? "other people"}`;
	// Before the audience: a person who approved changes to a shared artifact has not approved deletions from it.
	if (deletesDocuments(input))
		return {
			question: `Delete documents from the database of ${artifact}${reaches ?? ""}. This cannot be undone. This holds for this session.`,
			remember: `documents:${slugOf(input)}${reaches === undefined ? "" : `:${audience}`}`,
		};
	if (reaches !== undefined)
		return {
			question: `Change ${artifact}${reaches}. This holds for this session.`,
			remember: `change:${slugOf(input)}:${audience}`,
		};
	return undefined;
}

/** What a person must approve before files of `source`, which is not their own artifact, are copied into theirs. */
export function copyApproval(source: string, input: JsonRecord): Approval {
	return {
		question:
			`Copy files from ${linkOf(source)}, which is not your own, into ${nameOf(input)}. If it comes from another ` +
			"organization, yours stays marked as written from outside. This holds for this session.",
		remember: `copy:${source}:${slugOf(input)}`,
	};
}

function deletesDocuments({ ops }: JsonRecord): boolean {
	return Array.isArray(ops) && ops.some((each) => isRecord(each) && each.op === "delete");
}

/** The artifact by its title, which claude.ai checks against the slug before a change, else by its link. */
function nameOf(input: JsonRecord): string {
	const title = textAt(input, "artifact_title");
	return title === undefined ? linkOf(slugOf(input)) : `the artifact “${title}”`;
}

function linkOf(slug: string): string {
	return `the artifact ${slug.startsWith("https://") ? slug : `https://claude.ai/code/artifact/${slug}`}`;
}

function slugOf(input: JsonRecord): string {
	return textAt(input, "slug") ?? "";
}

function capabilitiesOf(input: JsonRecord): string {
	const names = isRecord(input.capabilities) ? Object.keys(input.capabilities) : [];
	return names.length === 0 ? "nothing beyond a plain page" : names.join(", ");
}
