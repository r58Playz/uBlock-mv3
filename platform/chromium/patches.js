// dom polyfills
globalThis.window = globalThis;
// upstream reads the window's `name` in storage.js
globalThis.name = "";
globalThis.Element = class {};
// no prototype, so that upstream's `document instanceof Object` checks for DOM
// availability fail as they should
globalThis.document = Object.assign(Object.create(null), {
	currentScript: {
		src: chrome.runtime.getURL("/js/background.sw.js"),
	},
	title: "uBlock Origin Background Page",
});
// only used to detect native `:has()`, which minimum_chrome_version guarantees
globalThis.CSS = { supports: () => true };

// stands in for vapi.js, which is about pages and content scripts
globalThis.browser = chrome;
globalThis.vAPI = { uBO: true };

// used to batch work. there are no frames here, so just approximate one
globalThis.requestAnimationFrame = (cb) =>
	setTimeout(() => cb(performance.now()), 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

globalThis.requestIdleCallback = function (cb) {
	var start = Date.now();
	return setTimeout(function () {
		cb?.({
			didTimeout: false,
			timeRemaining: function () {
				return Math.max(0, 50 - (Date.now() - start));
			},
		});
	}, 1);
};
globalThis.cancelIdleCallback = function (id) {
	clearTimeout(id);
};

// user scripts have no vAPI. provide the one method scriptlets use to reach the
// logger, see onUserScriptMessage below
const USER_SCRIPT_VAPI = `self.vAPI ??= { messaging: { send(channel, msg) {
	chrome.runtime.sendMessage({ channel, msg }).catch(() => {});
} } };
`;

// these talk to scriptlets through a global, so must run in the same world
const isUserScriptFile = (file) =>
	file.startsWith("/js/scriptlets/scriptlet-loglevel-");

// scripting/css
chrome.tabs.executeScript = (id, details, cb) => {
	let target = { tabId: id };
	if (typeof details.frameId === "number") target.frameIds = [details.frameId];
	else if (details.allFrames) target.allFrames = true;

	let injectImmediately = details.runAt === "document_start";
	let callback = (r) => cb?.(Array.isArray(r) ? r.map((x) => x && x.result) : r);
	let failed = () => cb?.(undefined);

	if (details.file && isUserScriptFile(details.file)) {
		chrome.userScripts
			.execute({ target, js: [{ file: details.file }], injectImmediately })
			.then(callback, failed);
	} else if (details.file && typeof details.file === "string") {
		chrome.scripting
			.executeScript({ target, files: [details.file], injectImmediately })
			.then(callback, failed);
	} else if (details.code && typeof details.code === "string") {
		chrome.userScripts
			.execute({
				target,
				js: [{ code: USER_SCRIPT_VAPI + details.code }],
				injectImmediately,
			})
			.then(callback, failed);
	} else {
		console.error(id, details);
		throw new Error("failed to executeScript");
	}
};
chrome.tabs.insertCSS = (id, details, cb) => {
	let target = { tabId: id };
	if (typeof details.frameId === "number") target.frameIds = [details.frameId];
	else if (details.allFrames) target.allFrames = true;

	chrome.scripting
		.insertCSS({
			target,
			css: details.code,
			origin: details.cssOrigin.toUpperCase(),
		})
		.then(cb, () => cb?.());
};
chrome.tabs.removeCSS = (id, details, cb) => {
	let target = { tabId: id };
	if (typeof details.frameId === "number") target.frameIds = [details.frameId];
	else if (details.allFrames) target.allFrames = true;

	chrome.scripting
		.removeCSS({
			target,
			css: details.code,
			origin: details.cssOrigin.toUpperCase(),
		})
		.then(cb, () => cb?.());
};

// keepalive. works because chrome treats this as a browser-side function call
// and pushes keepalive for it. cheaper than offscreen document which is
// guaranteed to work
setInterval(() => {
	chrome.runtime.getPlatformInfo().catch(() => {});
}, 20 * 1000);

// async webRequestBlocking is gated behind Manifest::IsPolicyLocation() directly,
// so --allowlisted-extension-id installs don't support it. the only way to check
// whether it's available is not available syncly. assume it's available for the
// 1 call before we can check
globalThis.__ubo_canAsyncBlock = undefined;
let getSelfPromise = chrome.management
	.getSelf()
	.then((info) => {
		globalThis.__ubo_canAsyncBlock = info.installType === "admin";
	})
	.catch(() => {});

function checkUserScripts() {
	try {
		chrome.userScripts.getScripts().catch(() => {});
		return true;
	} catch {
		return false;
	}
}

globalThis.__ubo_preinit = async () => {
	await getSelfPromise;

	while (!checkUserScripts()) {
		chrome.action.setBadgeText({ text: "!" });
		chrome.action.setBadgeBackgroundColor({
			color: "#FC0",
		});
		await new Promise((r) => setTimeout(r, 1000 * 5));
	}
	await chrome.userScripts.configureWorld({ csp: "", messaging: true });
	chrome.runtime.onUserScriptMessage.addListener((request, sender) => {
		if (request?.channel !== "contentscript") return;
		if (request.msg?.what !== "messageToLogger") return;
		vAPI.messaging.onDispatch(request, sender);
	});
	globalThis.__ubo_hasUserScripts = true;
};
