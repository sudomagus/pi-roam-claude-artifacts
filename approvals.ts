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
	if (audience === undefined || audience === "" || audience === "owner") return undefined;
	return {
		question: `Change ${artifact}, which reaches ${AUDIENCES[audience] ?? "other people"}. This holds for this session.`,
		remember: `change:${slugOf(input)}:${audience}`,
	};
}

/** The artifact by its title, which claude.ai checks against the slug before a change, else by its link. */
function nameOf(input: JsonRecord): string {
	const title = textAt(input, "artifact_title");
	const slug = slugOf(input);
	if (title !== undefined) return `the artifact “${title}”`;
	return `the artifact ${slug.startsWith("https://") ? slug : `https://claude.ai/code/artifact/${slug}`}`;
}

function slugOf(input: JsonRecord): string {
	return textAt(input, "slug") ?? "";
}

function capabilitiesOf(input: JsonRecord): string {
	const names = isRecord(input.capabilities) ? Object.keys(input.capabilities) : [];
	return names.length === 0 ? "nothing beyond a plain page" : names.join(", ");
}
