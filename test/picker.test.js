import { test } from "node:test";
import assert from "node:assert/strict";
import { orderProjects } from "../src/lib/picker.js";

const list = [
  { key: "MPLAT", name: "Mobile Platform" },
  { key: "MOBL", name: "Mobile" },
  { key: "PLAT", name: "Platform Development" },
  { key: "PLATX", name: "Platform Extras" },
];
const keys = (typed) => orderProjects(list, typed).map((p) => p.key);

test("typing an exact key puts that project first", () => {
  assert.deepEqual(keys("PLAT"), ["PLAT", "PLATX", "MPLAT", "MOBL"]);
  assert.deepEqual(keys("plat "), ["PLAT", "PLATX", "MPLAT", "MOBL"]);
});

test("keys that start with the text come before names and other matches", () => {
  assert.deepEqual(keys("MO"), ["MOBL", "MPLAT", "PLAT", "PLATX"]);
});

test("with nothing typed the order is unchanged", () => {
  assert.deepEqual(keys(""), ["MPLAT", "MOBL", "PLAT", "PLATX"]);
  assert.deepEqual(keys(undefined), ["MPLAT", "MOBL", "PLAT", "PLATX"]);
});
