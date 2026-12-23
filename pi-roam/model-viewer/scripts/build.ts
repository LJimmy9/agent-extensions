// Builds `built/`, committed as Pi installs no development dependency and builds no lazy part of a page: the engine
// (`engine/` with three.js) as one script, and three.js's Draco and Basis decoders as worker scripts beside their
// WebAssembly. With `--check` it writes nothing and fails when `built/` is not what the sources give.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const THREE = join(dirname(createRequire(import.meta.url).resolve("three")), "..");
const three = (path: string) => readFile(join(THREE, "examples/jsm", path));
const { version } = JSON.parse(await readFile(join(THREE, "package.json"), "utf8")) as { version: string };

const NOTICE = "MIT and Apache-2.0 licences, see THIRD-PARTY-NOTICES.md";

/** The body of function `name` of the loader's source `source`: three.js makes its workers of them the same way. */
function workerBody(source: string, name: string): string {
	const body = new RegExp(`^function ${name}\\(\\) \\{\\n([\\s\\S]*?)^\\}`, "m").exec(source)?.[1];
	if (body === undefined) throw new Error(`three.js has no ${name} any more`);
	return body;
}

/** A worker whose decoder does not start says so: the promise it waits on is nobody's else. */
const FAILS_LOUD = 'self.addEventListener("unhandledrejection", (event) => setTimeout(() => { throw event.reason; }));';

/**
 * The Basis wrapper makes its calls into WebAssembly from text (`new Function`), which the page's Content Security
 * Policy refuses, rightly. Each of the two places gets a closure doing what its text says.
 */
const BASIS_CHANGES: readonly (readonly [string, string])[] = [
	[
		"let[args,invokerFnBody]=createJsInvoker(argTypes,isClassMethodFunc,returns,isAsync);args.push(invokerFnBody);var invokerFn=newFunc(Function,args)(...closureArgs);",
		`var invokerFn = function (...given) {
			if (given.length !== argCount - 2) throwBindingError("function " + humanName + " called with " + given.length + " arguments, expected " + (argCount - 2));
			var destructors = needsDestructorStack ? [] : null;
			var wired = isClassMethodFunc ? [argTypes[1]["toWireType"](destructors, this)] : [];
			var first = isClassMethodFunc ? 1 : 2;
			given.forEach((value, at) => wired.push(argTypes[at + 2]["toWireType"](destructors, value)));
			var rv = cppInvokerFunc(cppTargetFunc, ...wired);
			if (needsDestructorStack) runDestructors(destructors);
			else wired.forEach((value, at) => { if (argTypes[first + at].destructorFunction !== null) argTypes[first + at].destructorFunction(value); });
			if (returns) return argTypes[0]["fromWireType"](rv);
		};`,
	],
	[
		"var invokerFunction=newFunc(Function,params)(...args);",
		`var invokerFunction = function (obj, func, destructorsRef, args) {
			var at = 0;
			var given = types.map((type) => {
				var value = type.readValueFromPointer(args + at);
				at += type["argPackAdvance"];
				return value;
			});
			var rv = kind === 1 ? new func(...given) : func.call(...(kind === 0 ? [obj] : []), ...given);
			if (!retType.isVoid) return emval_returnValue(retType, destructorsRef, rv);
		};`,
	],
];

function changed(source: string, changes: typeof BASIS_CHANGES): string {
	let text = source;
	for (const [from, to] of changes) {
		if (text.split(from).length !== 2) throw new Error(`the decoder's wrapper has another text now: ${from}`);
		text = text.replace(from, () => to);
	}
	return text;
}

async function script(contents: string, notice: string): Promise<Uint8Array> {
	const { outputFiles } = await build({
		stdin: { contents, resolveDir: ROOT, loader: "ts" },
		bundle: true,
		write: false,
		minify: true,
		format: "iife",
		target: "es2022",
		legalComments: "none",
		banner: { js: `/* ${notice}; ${NOTICE} */` },
		// The loaders name their decoders' files by it as they load; none is asked for (`engine/decoders.ts`).
		define: { "import.meta.url": '"https://decoders.invalid/loaders/"' },
		// The decoders' wrappers ask for these when they run in Node.
		external: ["fs", "path"],
		logLevel: "warning",
	});
	return outputFiles[0]!.contents;
}

async function draco(): Promise<Uint8Array> {
	const wrapper = (await three("libs/draco/gltf/draco_wasm_wrapper.js")).toString("utf8");
	const body = workerBody((await three("loaders/DRACOLoader.js")).toString("utf8"), "DRACOWorker");
	return await script([FAILS_LOUD, wrapper, body].join("\n"), `Draco decoder, three.js ${version}`);
}

async function basis(): Promise<Uint8Array> {
	const { KTX2Loader } = (await import(join(THREE, "examples/jsm/loaders/KTX2Loader.js"))) as {
		KTX2Loader: Record<"EngineFormat" | "EngineType" | "TranscoderFormat" | "BasisFormat", object> & {
			BasisWorker: () => void;
		};
	};
	const constants = (["EngineFormat", "EngineType", "TranscoderFormat", "BasisFormat"] as const).map(
		(name) => `const _${name} = ${JSON.stringify(KTX2Loader[name])};`,
	);
	const wrapper = changed((await three("libs/basis/basis_transcoder.js")).toString("utf8"), BASIS_CHANGES);
	const worker = KTX2Loader.BasisWorker.toString();
	const body = worker.slice(worker.indexOf("{") + 1, worker.lastIndexOf("}"));
	return await script(
		[FAILS_LOUD, ...constants, wrapper, body].join("\n"),
		`Basis Universal transcoder, three.js ${version}, changed to run without new Function`,
	);
}

const files: Readonly<Record<string, Uint8Array>> = {
	"engine.JS": await script('import "./engine/main.ts";', `Model viewer with three.js ${version}`),
	"draco.JS": await draco(),
	"draco.wasm": await three("libs/draco/gltf/draco_decoder.wasm"),
	"basis.JS": await basis(),
	"basis.wasm": await three("libs/basis/basis_transcoder.wasm"),
};

const check = process.argv.includes("--check");
await mkdir(join(ROOT, "built"), { recursive: true });
for (const [name, bytes] of Object.entries(files)) {
	const path = join(ROOT, "built", name);
	if (!check) {
		await writeFile(path, bytes);
		console.log(`built/${name}  ${bytes.length} bytes`);
	} else if (!(await readFile(path)).equals(bytes)) {
		console.error(`built/${name} is not what the sources give: run npm run build`);
		process.exitCode = 1;
	}
}
