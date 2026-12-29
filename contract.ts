import { bool, type IdOf, obj, participant, str } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { claudeArtifactsPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** What a place may switch off, in the order Settings shows it: each gives a group of the tools. */
export const ARTIFACT_SWITCHES = ["read", "publish", "data", "comments", "delete"] as const;

export type ArtifactSwitch = (typeof ARTIFACT_SWITCHES)[number];

/** The Claude artifacts tools of a place: the nearest in effect decides what its sessions' agents may do. */
export const ArtifactToolsKind = claudeArtifactsPlugin.thing(
	"tools",
	toolSwitches(ARTIFACT_SWITCHES, "Claude artifacts"),
);

export type ArtifactToolsId = IdOf<typeof ArtifactToolsKind>;

export const QUESTION_MAX = 2_000;

/** Whether a call that cannot be undone, or reaches other people, may run. */
export const ArtifactApproval = claudeArtifactsPlugin.request("approval", {
	version: 1,
	input: obj({ question: str({ max: QUESTION_MAX }) }),
	answer: obj({ allow: bool() }),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("approvalTitle"),
	describe: ({ question }) => question,
	waiting: "Waiting for an answer",
});
