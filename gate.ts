import { type Context, forbidden, type JsonValue, type RequestId } from "@earendil-works/pi-roam/v1";
import {
	hook,
	RequestSettled,
	type RequestSettledValue,
	raiseAsAgents,
	ToolTask,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { type Approval, approvalFor } from "./approvals.ts";
import { ArtifactApproval, QUESTION_MAX } from "./contract.ts";
import { claudeArtifactsPlugin } from "./plugin.ts";
import type { JsonRecord } from "./relay/json.ts";

type Asked = { readonly request: RequestId; readonly question: string };

type Memos = {
	memo<T extends JsonValue>(name: string, context: Context): Promise<T | undefined>;
};

const ASKED = claudeArtifactsPlugin.id("asked");
const APPROVED = claudeArtifactsPlugin.id("approved");
const WHY = "The agent asks before it does what cannot be undone or reaches other people.";

/**
 * What a session's people approved. The gate asks them before a call runs, and the call reads the answer: a call that
 * needs one and has none is refused.
 */
export class Approvals {
	readonly #remembered = new Set<string>();
	readonly #wantedByClaude = new Map<string, string>();

	/** Claude Code itself wants a person's answer for this call: the same call made again asks them. */
	want(tool: string, input: JsonRecord, question: string): void {
		this.#wantedByClaude.set(keyOf(tool, input), question);
	}

	needed(tool: string, input: JsonRecord): Approval | undefined {
		const question = this.#wantedByClaude.get(keyOf(tool, input));
		return approvalFor(tool, input) ?? (question === undefined ? undefined : { question, remember: undefined });
	}

	/** What a person approved for this call, as Claude is told; `undefined` when it needs nobody. */
	async given(tool: string, input: JsonRecord, api: Memos, context: Context): Promise<string | undefined> {
		const approval = this.needed(tool, input);
		if (approval === undefined) return undefined;
		if ((await api.memo<string>(APPROVED, context)) !== approval.question)
			throw forbidden("claude-artifacts: a person has not approved this call");
		return approval.question;
	}

	/** The hook that parks a call until a person answered. `toolOf` names the artifact tool a call is of, if any. */
	gate(toolOf: (installed: string) => string | undefined) {
		return hook(ToolTask, {
			beforeTool: async (call, api, context) => {
				const tool = toolOf(call.name);
				if (tool === undefined) return undefined;
				const approval = this.needed(tool, call.arguments);
				if (approval === undefined) return undefined;
				const { question, remember } = approval;
				if (question.length > QUESTION_MAX) return { block: "This change is too long to show a person whole." };
				const pass = async () => {
					await api.memo<string>(APPROVED, question, context);
					return undefined;
				};
				if (remember !== undefined && this.#remembered.has(remember)) return pass();
				const asked = await api.memo<Asked>(ASKED, context);
				if (asked !== undefined && asked.question !== question)
					return { block: "The call changed after a person was asked about it." };
				const settled =
					asked === undefined ? undefined : await api.readSignal(RequestSettled, asked.request, context);
				if (settled?.kind === "value") {
					if (!isApproved(settled.value)) return { block: refusal(settled.value.status) };
					if (remember !== undefined) this.#remembered.add(remember);
					return pass();
				}
				const invocation = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
				let receipt: Awaited<ReturnType<typeof raiseAsAgents>>;
				try {
					receipt = await raiseAsAgents(
						ArtifactApproval,
						{ input: { question }, why: WHY },
						withRequestInvocation(invocation, context),
					);
				} catch (error) {
					if (asked === undefined) throw error;
					return { sleep: { signals: [RequestSettled.key(asked.request)] } };
				}
				if (asked === undefined) await api.memo<Asked>(ASKED, { request: receipt.request, question }, context);
				if (receipt.status !== "open" && receipt.status !== "resolved") return { block: refusal(receipt.status) };
				return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
			},
		});
	}
}

function isApproved({ status, result }: RequestSettledValue): boolean {
	return (
		status === "resolved" &&
		typeof result === "object" &&
		result !== null &&
		"allow" in result &&
		result.allow === true
	);
}

function refusal(status: RequestSettledValue["status"]): string {
	if (status === "expired") return "Nobody approved this in time. Nothing was changed.";
	if (status === "closed") return "The approval was closed. Nothing was changed.";
	return "The person did not approve this. Nothing was changed.";
}

function keyOf(tool: string, input: JsonRecord): string {
	return `${tool} ${JSON.stringify(input)}`;
}
