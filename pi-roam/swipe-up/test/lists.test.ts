// What the picker lists: an order that holds still while it is open, the places by use, what a project holds, what a search finds.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { EpochMs, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ago, newestFirst, placesByUse, search, standsIn, steady } from "../lists.ts";

const id = (item: string) => item;

test("an open list keeps its order; what is new goes last, what is gone leaves", () => {
	const now = ["a", "b", "c"];
	assert.equal(steady(now, ["a", "b", "c"], id), now);
	assert.deepEqual(steady(["c", "a", "b"], ["a", "b", "c"], id), ["a", "b", "c"]);
	assert.deepEqual(steady(["d", "c", "a"], ["a", "b", "c"], id), ["a", "c", "d"]);
	assert.deepEqual(steady(["a", "b", "c", "d"], ["a", "b"], id), ["a", "b", "c", "d"]);
});

const place = (name: string) => ({ workspace: name as WorkspaceId, name });

test("the places with the newest sessions come first, the others by name", () => {
	const places = [place("yard"), place("shop"), place("home"), place("attic")];
	const used = ["home", "shop", "home"] as WorkspaceId[];
	assert.deepEqual(
		placesByUse(places, used).map(({ name }) => name),
		["home", "shop", "attic", "yard"],
	);
});

test("a search finds names, and names with their place's; the best first, then the newest", () => {
	const at = (name: string, inPlace: string, touchedAt: number) => ({
		name,
		placeName: inPlace,
		touchedAt: touchedAt as EpochMs,
	});
	const all = [
		at("Refund rounding", "shop", 1),
		at("Voucher and refund", "shop", 2),
		at("Meal plan", "home", 3),
		at("Refund rounding", "home", 4),
	];
	const found = (query: string) => search(all, query).map(({ touchedAt }) => touchedAt);
	assert.deepEqual(found("refund rounding"), [4, 1]);
	assert.deepEqual(found("home refund"), [4]);
	assert.deepEqual(found("refund shop").sort(), [1, 2]);
	assert.deepEqual(found("zzz"), []);
	assert.deepEqual(found("  "), []);
});

test("a search finds every match, however many", () => {
	const many = Array.from({ length: 120 }, (_, i) => ({
		name: `Refund ${i}`,
		placeName: "shop",
		touchedAt: i as EpochMs,
	}));
	assert.equal(search(many, "refund").length, 120);
});

test("the newest come first, and two as old always stand the same way", () => {
	const at = (id: string, touchedAt: number) => ({ id: id as WorkspaceId, touchedAt: touchedAt as EpochMs });
	const order = (items: ReturnType<typeof at>[]) => newestFirst(items).map((item) => item.id);
	assert.deepEqual(order([at("a", 1), at("c", 5), at("b", 5)]), ["b", "c", "a"]);
	assert.deepEqual(order([at("b", 5), at("a", 1), at("c", 5)]), ["b", "c", "a"]);
});

test("a project holds what is right in it and in the projects inside it; Pi only what is right in it", () => {
	const [pi, shop, mails, home] = ["pi", "shop", "mails", "home"] as WorkspaceId[] as [
		WorkspaceId,
		WorkspaceId,
		WorkspaceId,
		WorkspaceId,
	];
	assert.equal(standsIn([pi, shop], shop), true);
	assert.equal(standsIn([pi, shop, mails], shop), true);
	assert.equal(standsIn([pi, shop, mails], mails), true);
	assert.equal(standsIn([pi, home], shop), false);
	assert.equal(standsIn([pi], pi), true);
	assert.equal(standsIn([pi, shop], pi), false);
});

test("how long ago is the largest whole unit; under a minute there is none", () => {
	const now = 10 * 86_400_000;
	const before = (ms: number) => ago((now - ms) as EpochMs, now, "en");
	assert.equal(before(59_000), undefined);
	assert.equal(before(60_000), "1m");
	assert.equal(before(59 * 60_000), "59m");
	assert.equal(before(3_600_000), "1h");
	assert.equal(before(3 * 86_400_000), "3d");
	assert.equal(before(-5000), undefined);
});
