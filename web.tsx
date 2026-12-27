// The plugin's page: the bili proxy's own Web UI (ledger, sessions, settings) in an app view, in a session's side
// area, in Pi's Settings as a row and in Cmd+K as a command. Every surface frames the proxy's origin served by the
// server facet's `/x/shin.billion-context/origin` route.

import { Text } from "@earendil-works/elanor-react";
import {
	defineFacet,
	PAGE_SIGN_IN_STORAGE,
	SIGN_IN_STORAGE,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	appView,
	type Command,
	CompressIcon,
	command,
	homePath,
	navigate,
	PiSettings,
	pageHold,
	plugin,
	useCommand,
	useLinkHref,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { messages } from "./messages.ts";
import { billionContextPlugin } from "./plugin.ts";

const billionContextWeb = plugin("shin.billion-context");
const BiliApp = billionContextPlugin.app("bili");
const BiliPane = billionContextWeb.sidePart<undefined>("bili");
const ORIGIN_ROUTE = billionContextPlugin.route("origin");
const BILI_HOME = homePath([], BiliApp);

const ShowBiliCommand: Command = {
	id: billionContextPlugin.id("show"),
	title: messages.message("commandTitle"),
	searchTerms: [messages.message("commandSearchTerm")],
	priority: 1,
};

export default defineFacet((_host, self) => {
	appView(self, {
		id: BiliApp,
		title: messages.message("appTitle"),
		icon: CompressIcon,
		component: BiliPage,
	});
	self.contribute(SessionParts, [
		sidePart({
			token: BiliPane,
			title: messages.message("paneTitle"),
			icon: CompressIcon,
			component: BiliPage,
		}),
	]);
	self.contribute(PiSettings, [
		{ slot: "this-pi", part: billionContextPlugin.id("bili-row"), order: 12, component: BiliSettingRow },
	]);
	self.contribute(Translations, messages.translations);
	command(self, ShowBiliCommand);
	pageHold(self, BiliCommandHold);
});

function BiliPage() {
	const { t } = useMessages(messages);
	const [origin, setOrigin] = useState<string>();
	const [token, setToken] = useState<string>();
	const [unavailable, setUnavailable] = useState(false);
	useEffect(() => {
		let live = true;
		// The page's own sign-in token: this fetch is outside the WebSocket link, so the bearer header is explicit.
		const signIn = sessionStorage.getItem(PAGE_SIGN_IN_STORAGE) ?? localStorage.getItem(SIGN_IN_STORAGE);
		void fetch(ORIGIN_ROUTE, signIn ? { headers: { Authorization: `Bearer ${signIn}` } } : undefined)
			.then((response) =>
				response.ok ? (response.json() as Promise<{ origin?: string; token?: string }>) : undefined,
			)
			.then((body) => {
				if (!live) return;
				if (body?.origin) {
					setOrigin(body.origin);
					setToken(body.token);
				} else setUnavailable(true);
			})
			.catch(() => {
				if (live) setUnavailable(true);
			});
		return () => {
			live = false;
		};
	}, []);
	if (unavailable) return <Text>{t("unavailable")}</Text>;
	if (!origin) return <Text>{t("loading")}</Text>;
	const tokenQuery = token ? `token=${encodeURIComponent(token)}` : "";
	return (
		<div
			style={{
				display: "flex",
				flexDirection: "column",
				flex: "1 1 auto",
				width: "100%",
				height: "100%",
				minHeight: 0,
			}}
		>
			<div style={{ display: "flex", justifyContent: "flex-end", padding: "4px 8px" }}>
				<a href={`${origin}/__bili/${tokenQuery ? `?${tokenQuery}` : ""}`} target="_blank" rel="noreferrer">
					{t("openInBrowser")}
				</a>
			</div>
			<iframe
				title={t("appTitle")}
				src={`${origin}/__bili/?embed=1${tokenQuery ? `&${tokenQuery}` : ""}`}
				style={{ flex: 1, width: "100%", minHeight: 0, border: 0 }}
			/>
		</div>
	);
}

/** Pi's "This Pi" settings row: opens the Web UI. */
function BiliSettingRow() {
	const { t } = useMessages(messages);
	const href = useLinkHref();
	return (
		<ValueRow
			data={{ "data-bili-setting": "" }}
			Icon={CompressIcon}
			href={href(BILI_HOME)}
			label={t("appTitle")}
			value={t("settingValue")}
		/>
	);
}

/** Cmd+K: "Billion Context" opens the Web UI. */
function BiliCommandHold() {
	useCommand(ShowBiliCommand, () => navigate(BILI_HOME));
	return null;
}
