import type { ItemCall } from "@earendil-works/pi-roam/v1/web/transcript";
import { isRecord, type JsonRecord, parseRecord, recordAt, textAt } from "./relay/json.ts";

export type ArtifactLink = { readonly title: string | undefined; readonly url: string };

/** The artifact a done call saved: its subject's, or its answer's while the call still has one. */
export function artifactLinkOf(call: Pick<ItemCall, "subject" | "output">): ArtifactLink | undefined {
	const kept: JsonRecord = isRecord(call.subject) ? call.subject : {};
	const answer = recordAt(parseRecord(call.output ?? "") ?? {}, "data");
	const url = textAt(kept, "url") ?? textAt(answer, "url");
	if (url === undefined || !URL.canParse(url) || new URL(url).origin !== "https://claude.ai") return undefined;
	return { title: textAt(kept, "title") ?? textAt(answer, "title"), url };
}
