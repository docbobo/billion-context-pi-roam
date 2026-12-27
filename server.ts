// The plugin on the server process: installs the fetch patch for model calls made here,
// ensures the bili proxy is running (spawning it detached with a parent-pid watchdog when absent),
// and serves the proxy's Web UI through Pi Roam's own origin so a remote browser never needs
// to reach the pod's loopback 127.0.0.1.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Http, type HttpRequest, type HttpResponse } from "@earendil-works/pi-roam/v1/server";
import { readConfigSync } from "./config.ts";
import { installFetchPatch } from "./patch.ts";
import { billionContextPlugin } from "./plugin.ts";
import { ensureProxy, startProxyHeartbeat } from "./proxy.ts";

const ORIGIN_ROUTE = billionContextPlugin.route("origin");
const PROXY_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"] as const;
const PROXY_BODY_LIMIT = 16 * 1024 * 1024;

/** CSP for the proxied bili UI document: bili serves one inline HTML page (inline style/script). */
const UI_CSP = [
	"default-src 'self'",
	"script-src 'self' 'unsafe-inline'",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data: blob: https:",
	"font-src 'self' data:",
	"connect-src 'self'",
	"frame-ancestors 'self'",
	"base-uri 'none'",
].join("; ");

const STRIPPED_REQUEST_HEADERS = [
	"host",
	"connection",
	"content-length",
	"accept-encoding",
	"cookie",
	"origin",
	"referer",
];

/** Forward a `/__bili/*` request to the local bili proxy and return its answer to the browser. */
async function proxyBili(request: HttpRequest, proxyOrigin: string): Promise<HttpResponse> {
	const query = request.query.toString();
	const target = new URL(`${request.path}${query === "" ? "" : `?${query}`}`, proxyOrigin);
	const headers = new Headers(request.headers);
	for (const name of STRIPPED_REQUEST_HEADERS) headers.delete(name);

	let body: Uint8Array | undefined;
	if (request.method !== "GET" && request.method !== "HEAD") {
		const chunks: Uint8Array[] = [];
		for await (const chunk of request.body(PROXY_BODY_LIMIT)) chunks.push(chunk);
		if (chunks.length > 0) {
			const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
			const combined = new Uint8Array(total);
			let offset = 0;
			for (const chunk of chunks) {
				combined.set(chunk, offset);
				offset += chunk.byteLength;
			}
			body = combined;
		}
	}

	let upstream: Response;
	try {
		upstream = await fetch(target, { method: request.method, headers, body });
	} catch {
		return { kind: "error", status: 502, message: "billion-context proxy unavailable" };
	}

	const contentType = upstream.headers.get("content-type") ?? "application/octet-stream";
	const type = contentType.toLowerCase();
	if (type.includes("text/html")) {
		return {
			kind: "html",
			body: await upstream.text(),
			status: upstream.status,
			headers: {
				"Content-Type": contentType,
				"Content-Security-Policy": UI_CSP,
				"X-Frame-Options": "SAMEORIGIN",
			},
		};
	}
	if (
		type.startsWith("text/") ||
		type.includes("json") ||
		type.includes("javascript") ||
		type.includes("xml")
	) {
		return {
			kind: "html",
			body: await upstream.text(),
			status: upstream.status,
			headers: { "Content-Type": contentType },
		};
	}
	const bytes = new Uint8Array(await upstream.arrayBuffer());
	return {
		kind: "bytes",
		mime: contentType,
		size: bytes.byteLength,
		inline: true,
		headers: { "Content-Type": contentType },
		read: async (offset, length) => bytes.subarray(offset, offset + length),
	};
}

export default defineFacet((_host, self) => {
	console.log(installFetchPatch());
	const origin = new URL(process.env.BILLION_CONTEXT_PROXY?.trim() || readConfigSync().origin).origin;
	const routes: Record<string, { handler: (request: HttpRequest) => Promise<HttpResponse> }> = {
		[`GET ${ORIGIN_ROUTE}`]: {
			handler: async (request) => ({ kind: "json", value: { origin: request.origin } }),
		},
		"GET /__bili": { handler: (request) => proxyBili(request, origin) },
	};
	for (const method of PROXY_METHODS) {
		routes[`${method} /__bili/*`] = { handler: (request) => proxyBili(request, origin) };
	}
	self.contribute(Http, {
		csp: { "frame-src": ["'self'"] },
		routes,
	});
	void ensureProxy().then((ready) => {
		if (ready) console.log(`[billion-context] proxy ready at ${ready}`);
		else console.warn(`[billion-context] proxy not available at startup; heartbeat will keep retrying`);
	});
	startProxyHeartbeat();
});
