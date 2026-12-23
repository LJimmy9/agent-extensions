// A model on a canvas: framed, lit, turned by hand, its animations played. It draws only when something changed: the
// view, the size, or the time of an animation that plays.

import {
	AnimationMixer,
	Box3,
	type BufferGeometry,
	InstancedMesh,
	LineSegments,
	type Material,
	Matrix4,
	Mesh,
	NeutralToneMapping,
	type Object3D,
	PerspectiveCamera,
	PMREMGenerator,
	Points,
	Scene,
	SkinnedMesh,
	Texture,
	Vector3,
	type WebGLRenderer,
	type WebGLRenderTarget,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { ModelFacts, ModelView } from "./contract.ts";
import type { ReadModel } from "./read.ts";

/** Where the camera first stands from the model: in front of it, a little to the right and above. */
const FROM = new Vector3(0.55, 0.32, 1).normalize();
/** The room left around the model, of its size. */
const ROOM = 1.12;
/** A step of the arrow keys, in radians, and of the plus and minus keys. */
const TURN = Math.PI / 16;
const STEP = 1.2;

/** `model` on `renderer`'s canvas in `host`; `undefined` when it has nothing to draw. */
export function viewModel(host: HTMLElement, renderer: WebGLRenderer, model: ReadModel): ModelView | undefined {
	const { root } = model;
	root.updateMatrixWorld(true);
	const counted = count(root);
	const box = new Box3().setFromObject(root, true);
	const size = box.getSize(new Vector3());
	const drawn = counted.triangles + counted.points + counted.lines > 0;
	if (!drawn || box.isEmpty() || !Number.isFinite(size.length())) return undefined;

	renderer.toneMapping = NeutralToneMapping;
	const scene = new Scene();
	let environment = surroundings(renderer);
	scene.environment = environment.texture;
	scene.add(root);

	const centre = box.getCenter(new Vector3());
	const radius = size.length() / 2 || 1;
	const camera = new PerspectiveCamera(35);
	const canvas = renderer.domElement;
	const controls = new OrbitControls(camera, canvas);
	controls.minDistance = radius / 100;
	controls.maxDistance = radius * 20;
	controls.zoomSpeed = 1.5;

	let frame = 0;
	let gone = false;
	let sized = false;
	/** Whether the view is still the first one, which a new size frames again. */
	let framed = true;
	const mixer = new AnimationMixer(root);
	let playing = false;
	let last = 0;

	const draw = () => {
		if (gone || !sized) return;
		const away = camera.position.distanceTo(centre);
		// Close to the model as well as far from it, at any scale: the depth kept is always the model's own.
		camera.near = Math.max(away - radius * 3, radius / 500);
		camera.far = away + radius * 3;
		camera.updateProjectionMatrix();
		renderer.render(scene, camera);
	};
	const tick = (now: number) => {
		frame = 0;
		if (playing) {
			// A page that was in the background goes on where it stood.
			mixer.update(Math.min((now - last) / 1000, 0.1));
			last = now;
		}
		draw();
		if (playing && sized) ask();
	};
	const ask = () => {
		if (frame === 0 && !gone) frame = requestAnimationFrame(tick);
	};

	const fit = () => {
		camera.position.copy(centre).addScaledVector(FROM, distance(box, centre, camera));
		controls.target.copy(centre);
		controls.update();
		framed = true;
		ask();
	};
	const moved = () => {
		framed = false;
	};
	controls.addEventListener("change", ask);
	controls.addEventListener("start", moved);

	const keys = (event: KeyboardEvent) => {
		if (!controls.enabled || event.ctrlKey || event.metaKey || event.altKey) return;
		const act = {
			ArrowLeft: () => controls.rotateLeft(TURN),
			ArrowRight: () => controls.rotateLeft(-TURN),
			ArrowUp: () => controls.rotateUp(TURN),
			ArrowDown: () => controls.rotateUp(-TURN),
			"+": () => controls.dollyIn(STEP),
			"=": () => controls.dollyIn(STEP),
			"-": () => controls.dollyOut(STEP),
			"0": fit,
		}[event.key];
		if (act === undefined) return;
		event.preventDefault();
		moved();
		act();
	};
	canvas.addEventListener("keydown", keys);
	// Once the graphics come back three.js builds the model again; what was drawn into a texture is ours to redo.
	const restored = () => {
		environment.dispose();
		environment = surroundings(renderer);
		scene.environment = environment.texture;
		ask();
	};
	canvas.addEventListener("webglcontextrestored", restored);

	const resize = () => {
		const { clientWidth: width, clientHeight: height } = host;
		sized = width > 0 && height > 0;
		if (!sized) return;
		renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
		renderer.setSize(width, height, false);
		camera.aspect = width / height;
		camera.updateProjectionMatrix();
		if (framed) fit();
		// Now, not at the next frame: a canvas is blank from its new size on.
		draw();
		if (playing) {
			last = performance.now();
			ask();
		}
	};
	const sizes = new ResizeObserver(resize);
	sizes.observe(host);
	resize();

	const facts: ModelFacts = {
		...counted,
		size: [size.x, size.y, size.z],
		metres: false,
		clips: model.clips.map((clip) => clip.name),
		missing: model.missing,
		badPictures: model.badPictures,
		unknown: model.unknown,
	};
	let shown = -1;
	return {
		facts,
		play(clip) {
			if (clip !== shown) {
				mixer.stopAllAction();
				const chosen = model.clips[clip];
				if (chosen !== undefined) mixer.clipAction(chosen).play();
				shown = clip;
			}
			playing = true;
			last = performance.now();
			ask();
		},
		pause() {
			playing = false;
		},
		reset: fit,
		hold(on) {
			controls.enabled = on;
			canvas.style.touchAction = on ? "none" : "auto";
		},
		still() {
			const copy = document.createElement("canvas");
			copy.width = canvas.width;
			copy.height = canvas.height;
			// In one go: the graphics' own canvas is blank again after this task.
			draw();
			copy.getContext("2d")?.drawImage(canvas, 0, 0);
			return copy;
		},
		dispose() {
			gone = true;
			playing = false;
			cancelAnimationFrame(frame);
			sizes.disconnect();
			controls.dispose();
			canvas.removeEventListener("keydown", keys);
			canvas.removeEventListener("webglcontextrestored", restored);
			mixer.stopAllAction();
			mixer.uncacheRoot(root);
			environment.dispose();
			release(root);
		},
	};
}

/** The light: a plain studio of white lamps, as what the model mirrors. */
function surroundings(renderer: WebGLRenderer): WebGLRenderTarget {
	const maker = new PMREMGenerator(renderer);
	const room = new RoomEnvironment();
	const light = maker.fromScene(room, 0.04);
	room.dispose();
	maker.dispose();
	return light;
}

/** How far from `centre` the camera must stand for all of `box` to be in its view. */
function distance(box: Box3, centre: Vector3, camera: PerspectiveCamera): number {
	const turned = new Matrix4().lookAt(FROM, new Vector3(), camera.up).invert();
	const up = Math.tan((camera.fov * Math.PI) / 360);
	const across = up * camera.aspect;
	let far = 0;
	for (const x of [box.min.x, box.max.x])
		for (const y of [box.min.y, box.max.y])
			for (const z of [box.min.z, box.max.z]) {
				const corner = new Vector3(x, y, z).sub(centre).applyMatrix4(turned);
				const needed = Math.max(Math.abs(corner.x) / across, Math.abs(corner.y) / up);
				far = Math.max(far, corner.z + needed * ROOM);
			}
	return far || 1;
}

function count(root: Object3D): { triangles: number; points: number; lines: number } {
	const counted = { triangles: 0, points: 0, lines: 0 };
	root.traverse((object) => {
		// The model is lit by the viewer: a lamp of its own can be as bright as a sun.
		if ("isLight" in object) object.visible = false;
		const geometry = (object as Mesh).geometry as BufferGeometry | undefined;
		if (geometry === undefined) return;
		const corners = geometry.index?.count ?? geometry.attributes.position?.count ?? 0;
		if (object instanceof Mesh) {
			const copies = object instanceof InstancedMesh ? object.count : 1;
			counted.triangles += Math.floor(corners / 3) * copies;
			// An animation moves it out of the box it was in.
			if (object instanceof SkinnedMesh) object.frustumCulled = false;
		} else if (object instanceof Points) counted.points += corners;
		else counted.lines += object instanceof LineSegments ? Math.floor(corners / 2) : Math.max(0, corners - 1);
	});
	return counted;
}

/** Lets go of all below `root` that holds graphics memory. */
export function release(root: Object3D): void {
	const materials = new Set<Material>();
	root.traverse((object) => {
		const mesh = object as Mesh;
		mesh.geometry?.dispose();
		for (const material of [mesh.material ?? []].flat()) materials.add(material);
		if (object instanceof SkinnedMesh) object.skeleton.dispose();
		if (object instanceof InstancedMesh) object.dispose();
	});
	for (const material of materials) {
		for (const value of Object.values(material)) if (value instanceof Texture) value.dispose();
		material.dispose();
	}
}
