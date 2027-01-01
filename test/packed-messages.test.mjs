import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { transformSync } from "esbuild";
import { packMessages } from "../scripts/pack-messages.mjs";

const require = createRequire(import.meta.url);
const { message } = require("../out/messages.js");

test("packed locale columns preserve every native key, fallback, and placeholder", () => {
  const source = readFileSync(new URL("../src/messages.ts",import.meta.url),"utf8");
  const {code,keys,columns} = packMessages(source);
  const js=transformSync(code,{loader:"ts",format:"cjs"}).code;
  const module={exports:{}};
  new Function("module","exports",js)(module,module.exports);
  const packed=module.exports.message;
  assert.equal(keys.length,new Set(keys).size);
  assert.equal(columns[0].length,keys.length);
  for (const key of keys) for (const locale of ["ru","ru-RU","en","ja"]) {
    assert.equal(packed(locale,key),message(locale,key),key);
    assert.equal(packed(locale,key,"α","😀","42"),message(locale,key,"α","😀","42"),key);
  }
  assert.throws(()=>packMessages(source.replace('objectCopy: "Copy metadata object"','bad: "Copy metadata object"')),/locales differ/);
});
