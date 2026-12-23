// MessagePack as Neovim speaks it. The decoder is a small machine that keeps its place between chunks: a WebSocket
// frame may end anywhere, also inside a number or in the middle of a letter, and nothing already read is read again.

/** An extension value: Neovim's handles of buffers (0), windows (1) and tab pages (2). Sent back as it came. */
export class Ext {
	readonly type: number;
	readonly data: Uint8Array;
	constructor(type: number, data: Uint8Array) {
		this.type = type;
		this.data = data;
	}
}

const encoder = new TextEncoder();
// Bytes that are no UTF-8 become U+FFFD; a byte order mark is text like any other.
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

/** The strings of one byte, which is most of what a screen is made of. */
const ONE = Array.from({ length: 128 }, (_, code) => String.fromCharCode(code));

class Writer {
	#bytes = new Uint8Array(256);
	#view = new DataView(this.#bytes.buffer);
	#length = 0;

	finish(): Uint8Array<ArrayBuffer> {
		return this.#bytes.slice(0, this.#length);
	}

	value(value: unknown): void {
		switch (typeof value) {
			case "string": {
				const bytes = encoder.encode(value);
				const n = bytes.length;
				if (n < 32) this.#uint(1, 0xa0 | n);
				else this.#sized(n, 0xd9, 0xda, 0xdb);
				this.#raw(bytes);
				return;
			}
			case "number":
				this.#number(value);
				return;
			case "bigint":
				this.#uint(1, value < 0n ? 0xd3 : 0xcf);
				this.#room(8);
				if (value < 0n) this.#view.setBigInt64(this.#length, value);
				else this.#view.setBigUint64(this.#length, value);
				this.#length += 8;
				return;
			case "boolean":
				this.#uint(1, value ? 0xc3 : 0xc2);
				return;
			case "object":
				if (value !== null) {
					this.#object(value);
					return;
				}
		}
		this.#uint(1, 0xc0);
	}

	#object(value: object): void {
		if (Array.isArray(value)) {
			const n = value.length;
			if (n < 16) this.#uint(1, 0x90 | n);
			else this.#sized(n, undefined, 0xdc, 0xdd);
			for (const each of value) this.value(each);
			return;
		}
		if (value instanceof Uint8Array) {
			this.#sized(value.length, 0xc4, 0xc5, 0xc6);
			this.#raw(value);
			return;
		}
		if (value instanceof Ext) {
			this.#sized(value.data.length, 0xc7, 0xc8, 0xc9);
			this.#uint(1, value.type & 0xff);
			this.#raw(value.data);
			return;
		}
		const entries = Object.entries(value).filter(([, each]) => each !== undefined);
		if (entries.length < 16) this.#uint(1, 0x80 | entries.length);
		else this.#sized(entries.length, undefined, 0xde, 0xdf);
		for (const [key, each] of entries) {
			this.value(key);
			this.value(each);
		}
	}

	#number(value: number): void {
		if (!Number.isSafeInteger(value) || Object.is(value, -0)) {
			this.#uint(1, 0xcb);
			this.#room(8);
			this.#view.setFloat64(this.#length, value);
			this.#length += 8;
		} else if (value >= 0) {
			if (value < 0x80) this.#uint(1, value);
			else if (value <= 0xffffffff) this.#sized(value, 0xcc, 0xcd, 0xce);
			else this.value(BigInt(value));
		} else if (value >= -32) this.#uint(1, value & 0xff);
		else if (value >= -0x80000000) {
			this.#uint(1, 0xd2);
			this.#uint(4, value >>> 0);
		} else this.value(BigInt(value));
	}

	/** The head byte for a number of one, two or four bytes, then the number. */
	#sized(n: number, one: number | undefined, two: number, four: number): void {
		if (one !== undefined && n < 0x100) {
			this.#uint(1, one);
			this.#uint(1, n);
		} else if (n < 0x10000) {
			this.#uint(1, two);
			this.#uint(2, n);
		} else {
			this.#uint(1, four);
			this.#uint(4, n);
		}
	}

	#uint(size: 1 | 2 | 4, value: number): void {
		this.#room(size);
		if (size === 1) this.#view.setUint8(this.#length, value);
		else if (size === 2) this.#view.setUint16(this.#length, value);
		else this.#view.setUint32(this.#length, value);
		this.#length += size;
	}

	#raw(bytes: Uint8Array): void {
		this.#room(bytes.length);
		this.#bytes.set(bytes, this.#length);
		this.#length += bytes.length;
	}

	#room(n: number): void {
		if (this.#length + n <= this.#bytes.length) return;
		const next = new Uint8Array(Math.max(this.#bytes.length * 2, this.#length + n));
		next.set(this.#bytes.subarray(0, this.#length));
		this.#bytes = next;
		this.#view = new DataView(next.buffer);
	}
}

/** `value` as MessagePack. */
export function encode(value: unknown): Uint8Array<ArrayBuffer> {
	const writer = new Writer();
	writer.value(value);
	return writer.finish();
}

/** An array or a map that is still being filled. */
class Open {
	readonly into: unknown[] | Record<string, unknown>;
	left: number;
	key: string | undefined = undefined;
	constructor(into: unknown[] | Record<string, unknown>, left: number) {
		this.into = into;
		this.left = left;
	}
}

/** The bytes a value needs are not there yet. */
const MORE = Symbol("more");

/** Turns a stream of bytes into values. */
export class Decoder {
	#bytes: Uint8Array = new Uint8Array(0);
	#view: DataView = new DataView(this.#bytes.buffer);
	#at = 0;
	#end = 0;
	#open: Open[] = [];

	/** The values that are complete with `chunk`. Throws on a byte MessagePack doesn't know: the stream is lost then. */
	push(chunk: Uint8Array): unknown[] {
		this.#take(chunk);
		const done: unknown[] = [];
		for (;;) {
			const start = this.#at;
			let value = this.#next();
			if (value === MORE) {
				this.#at = start;
				return done;
			}
			// An array or a map that has begun takes its members next; anything else goes into what is open.
			for (;;) {
				if (value instanceof Open) {
					if (value.left > 0) {
						this.#open.push(value);
						break;
					}
					value = value.into;
				}
				const parent = this.#open.at(-1);
				if (parent === undefined) {
					done.push(value);
					break;
				}
				if (Array.isArray(parent.into)) parent.into.push(value);
				else if (parent.key === undefined) {
					parent.key = typeof value === "string" ? value : String(value);
					break;
				} else {
					// Not by assignment: a key "__proto__" would change the object instead.
					Object.defineProperty(parent.into, parent.key, {
						value,
						configurable: true,
						enumerable: true,
						writable: true,
					});
					parent.key = undefined;
				}
				parent.left--;
				if (parent.left > 0) break;
				this.#open.pop();
				value = parent;
			}
		}
	}

	#take(chunk: Uint8Array): void {
		const rest = this.#end - this.#at;
		if (rest === 0) {
			this.#bytes = chunk;
			this.#view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
			this.#at = 0;
			this.#end = chunk.length;
			return;
		}
		const next = new Uint8Array(rest + chunk.length);
		next.set(this.#bytes.subarray(this.#at, this.#end));
		next.set(chunk, rest);
		this.#bytes = next;
		this.#view = new DataView(next.buffer);
		this.#at = 0;
		this.#end = next.length;
	}

	#next(): unknown {
		if (this.#at >= this.#end) return MORE;
		const head = this.#bytes[this.#at++] as number;
		if (head < 0x80) return head;
		if (head >= 0xe0) return head - 256;
		if (head < 0x90) return new Open({}, head & 0x0f);
		if (head < 0xa0) return new Open([], head & 0x0f);
		if (head < 0xc0) return this.#string(head & 0x1f);
		const at = this.#at;
		const view = this.#view;
		const has = (n: number) => {
			if (at + n > this.#end) return false;
			this.#at = at + n;
			return true;
		};
		switch (head) {
			case 0xc0:
				return null;
			case 0xc2:
				return false;
			case 0xc3:
				return true;
			case 0xc4:
				return has(1) ? this.#raw(view.getUint8(at)) : MORE;
			case 0xc5:
				return has(2) ? this.#raw(view.getUint16(at)) : MORE;
			case 0xc6:
				return has(4) ? this.#raw(view.getUint32(at)) : MORE;
			case 0xc7:
				return has(1) ? this.#ext(view.getUint8(at)) : MORE;
			case 0xc8:
				return has(2) ? this.#ext(view.getUint16(at)) : MORE;
			case 0xc9:
				return has(4) ? this.#ext(view.getUint32(at)) : MORE;
			case 0xca:
				return has(4) ? view.getFloat32(at) : MORE;
			case 0xcb:
				return has(8) ? view.getFloat64(at) : MORE;
			case 0xcc:
				return has(1) ? view.getUint8(at) : MORE;
			case 0xcd:
				return has(2) ? view.getUint16(at) : MORE;
			case 0xce:
				return has(4) ? view.getUint32(at) : MORE;
			case 0xcf:
				return has(8) ? safe(view.getBigUint64(at)) : MORE;
			case 0xd0:
				return has(1) ? view.getInt8(at) : MORE;
			case 0xd1:
				return has(2) ? view.getInt16(at) : MORE;
			case 0xd2:
				return has(4) ? view.getInt32(at) : MORE;
			case 0xd3:
				return has(8) ? safe(view.getBigInt64(at)) : MORE;
			case 0xd4:
			case 0xd5:
			case 0xd6:
			case 0xd7:
			case 0xd8:
				return this.#ext(1 << (head - 0xd4));
			case 0xd9:
				return has(1) ? this.#string(view.getUint8(at)) : MORE;
			case 0xda:
				return has(2) ? this.#string(view.getUint16(at)) : MORE;
			case 0xdb:
				return has(4) ? this.#string(view.getUint32(at)) : MORE;
			case 0xdc:
				return has(2) ? new Open([], view.getUint16(at)) : MORE;
			case 0xdd:
				return has(4) ? new Open([], view.getUint32(at)) : MORE;
			case 0xde:
				return has(2) ? new Open({}, view.getUint16(at)) : MORE;
			case 0xdf:
				return has(4) ? new Open({}, view.getUint32(at)) : MORE;
			default:
				throw new Error(`no MessagePack value starts with 0x${head.toString(16)}`);
		}
	}

	#string(n: number): string | typeof MORE {
		const start = this.#at;
		const end = start + n;
		if (end > this.#end) return MORE;
		this.#at = end;
		if (n === 0) return "";
		if (n === 1) return ONE[this.#bytes[start] as number] ?? "\ufffd";
		return decoder.decode(this.#bytes.subarray(start, end));
	}

	#raw(n: number): Uint8Array | typeof MORE {
		const start = this.#at;
		if (start + n > this.#end) return MORE;
		this.#at = start + n;
		return this.#bytes.slice(start, start + n);
	}

	#ext(n: number): Ext | typeof MORE {
		if (this.#at + 1 + n > this.#end) return MORE;
		const type = this.#view.getInt8(this.#at++);
		return new Ext(type, this.#raw(n) as Uint8Array);
	}
}

/** A 64-bit integer as a number where a number holds it exactly. */
function safe(value: bigint): number | bigint {
	const number = Number(value);
	return Number.isSafeInteger(number) ? number : value;
}
