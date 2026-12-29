import { CopyButton, FileCard, IconButton, Tooltip } from "@earendil-works/elanor-react";
import { OpenInNewIcon, PublicIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { CardCall, ItemCall, Label, ToolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { artifactLinkOf } from "./artifact-link.ts";
import styles from "./cards.module.css";
import type { CardWords } from "./catalog.ts";
import { messages } from "./messages.ts";

export function cardOf(words: CardWords): ToolCard {
	const card: ToolCard = {
		describe: (call) => labelOf(call, words, "Done"),
		running: (call) => labelOf(call, words, "Running"),
	};
	return words === "save" || words === "create" ? { ...card, standalone: true, item: SavedArtifact } : card;
}

function labelOf(call: CardCall, words: CardWords, state: "Done" | "Running"): Label {
	const title = call.args.kind === "object" ? call.args.value.title : undefined;
	if ((words === "save" || words === "create") && typeof title === "string" && title !== "")
		return { kind: "tool", verb: messages.message(`${words}Named${state}`, title), object: title };
	return { kind: kindOf(words), verb: messages.message(`${words}${state}`) };
}

function kindOf(words: CardWords): Label["kind"] {
	if (words === "guide" || words === "look" || words === "readData" || words === "readComments") return "read";
	return words === "list" ? "search" : "tool";
}

function SavedArtifact({ call }: { readonly call: ItemCall }) {
	const { t } = useMessages(messages);
	const link = artifactLinkOf(call);
	if (link === undefined) return null;
	const open = () => window.open(link.url, "_blank", "noopener,noreferrer");
	const label = t("cardOpen");
	return (
		<FileCard.Root className={styles.card} data-claude-artifact={link.url}>
			<FileCard.Icon>
				<PublicIcon />
			</FileCard.Icon>
			<FileCard.Title render={<button onClick={open} type="button" />}>
				{link.title ?? t("cardArtifact")}
			</FileCard.Title>
			<FileCard.Description>{t("cardSavedItem")}</FileCard.Description>
			<FileCard.Actions>
				<Tooltip.Root>
					<Tooltip.Trigger
						render={
							<IconButton aria-label={label} data-claude-artifact-open hierarchy="tertiary" onClick={open}>
								<OpenInNewIcon />
							</IconButton>
						}
					/>
					<Tooltip.Portal>
						<Tooltip.Positioner>
							<Tooltip.Popup>{label}</Tooltip.Popup>
						</Tooltip.Positioner>
					</Tooltip.Portal>
				</Tooltip.Root>
				<CopyButton
					aria-label={t("cardCopy")}
					copiedLabel={t("cardCopied")}
					errorLabel={t("cardCopyFailed")}
					value={link.url}
				/>
			</FileCard.Actions>
		</FileCard.Root>
	);
}
