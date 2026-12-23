// The bytes of a `data:` address, without `fetch`: the page's Content Security Policy lets it reach Pi's server only.

export function dataBytes(url: string): ArrayBuffer {
	const comma = url.indexOf(",");
	if (!/^data:/i.test(url) || comma < 0) throw new Error("no data address");
	const data = decodeURIComponent(url.slice(comma + 1));
	if (!/;base64$/i.test(url.slice(0, comma))) return new TextEncoder().encode(data).buffer;
	const text = atob(data);
	const bytes = new Uint8Array(text.length);
	for (let at = 0; at < text.length; at++) bytes[at] = text.charCodeAt(at);
	return bytes.buffer;
}
