// MV3 overrides of upstream's vAPI. Evaluated after vapi-background-ext.js has
// created vAPI.net, and before start.js pulls in the rest of uBO.

const { net } = vAPI;

/******************************************************************************/

// network request suspension. same approach as platform/firefox when async
// blocking is available, otherwise falls back to upstream's chromium approach
// (cancel, then reload the tab once ready)

const suspendOneRequest = net.suspendOneRequest.bind(net);
const unsuspendManyRequests = net.unsuspendManyRequests.bind(net);

net.suspendOneRequest = (defer, details) => {
	if (defer === false || globalThis.__ubo_canAsyncBlock !== true) {
		return suspendOneRequest(defer, details);
	}
	const { promise, resolve } = Promise.withResolvers();
	return { details, resolve, outcome: promise };
};

net.unsuspendManyRequests = (tabId, entries, discard = false) => {
	const cancelled = [];
	for (const entry of entries) {
		const { resolve } = entry;
		if (resolve === undefined) {
			cancelled.push(entry);
			continue;
		}
		let r;
		if (discard) {
			entry.outcome = undefined;
		} else {
			try {
				r = net.onBeforeRequest(entry.details);
			} catch {}
		}
		resolve(r);
		entry.resolve = undefined;
	}
	if (cancelled.length !== 0) {
		unsuspendManyRequests(tabId, cancelled, discard);
	}
};

// optimistically say we support suspending since we can't tell syncly
vAPI.Net.canSuspend = () => true;
net.suspend();

/******************************************************************************/

const addListener = net.addListener.bind(net);

net.addListener = (which, listener, filters, options) => {
	if (which === "onHeadersReceived") {
		options = [...options, "extraHeaders"];
	}
	return addListener(which, listener, filters, options);
};
