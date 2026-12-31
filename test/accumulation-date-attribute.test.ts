import { test } from "bun:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { Connection } from "../src/connection";
import { BackendProcess } from "../src/process";
import { creationRoute, creationSchemaParams, typedCreationKind } from "../src/metadata-creation";
import { creationPlan, creationPreview, creationSchema, type CreationSchema } from "../src/metadata-creation-protocol";
import { editingSchema } from "../src/property-editing";
import { API_VERSION, ExplorerError, isRecord } from "../src/protocol";
import { revealNode } from "../src/search";
import { MetadataTree } from "../src/tree";

// Opt in per verified Designer pair. Pin the expected server minor to exercise
// fallback with older Cores, or run all fixtures against the new Core.
const expectedMinor = process.env.ESKA_TEST_ACCUMULATION_API_MINOR;
const pairs = [
  { title: "Date", since: 135, fixture: process.env.ESKA_TEST_ACCUMULATION_DATE, type: { kind: "date", fractions: "date" },
    uuid: "0ddcc120-7334-4ba0-be66-01ac024ac850", sha256: "4494613e431c0e8220b76337b0fc070f2316afb5feb716c030eeb8d717e01932" },
  { title: "Boolean", since: 137, fixture: process.env.ESKA_TEST_ACCUMULATION_BOOLEAN, type: { kind: "boolean" },
    uuid: "9af22e38-becb-4d43-978d-41f20e06e247", sha256: "e605fd0b5f49bc11d3cf5eb1ea6f8821a70ff16fd90777feb41c4e8d88b42d00" },
  { title: "Number", since: 138, fixture: process.env.ESKA_TEST_ACCUMULATION_NUMBER,
    type: { kind: "number", digits: 15, fractionDigits: 2, nonNegative: false },
    uuid: "6fd4e158-862c-4e0d-8752-fd379cc3efbd", sha256: "d4d3831e900166708f266d191b79e8106c312b85af6899930ebfd10a1e31ea45" },
] as const;
const owner = "accumulation-register:F_AccumTurnovers";
const register = "AccumulationRegisters/F_AccumTurnovers.xml";
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function assertPrimitiveContract(schema: CreationSchema, minor: number) {
  // creationRoute checks the closed alternatives. Also check the exact wire
  // generation: legacy clients require the Date item directly, without oneOf.
  const choices = schema.capabilities.primitiveTypes;
  const expected = pairs.filter(pair => minor >= pair.since).map(pair => pair.type.kind);
  assert.deepEqual(choices.map(choice => choice.default.kind).sort(), expected.sort());
  const add = schema.requestSchemas?.add;
  assert.ok(isRecord(add) && isRecord(add.properties));
  const request = add.properties.request;
  assert.ok(isRecord(request) && isRecord(request.properties));
  const types = request.properties.types;
  assert.ok(isRecord(types) && isRecord(types.items));
  if (minor < 137) assert.equal(types.items.oneOf, undefined);
  else assert.ok(Array.isArray(types.items.oneOf) && types.items.oneOf.length === expected.length);
}

for (const pair of pairs) {
  const backendTest = pair.fixture ? test : test.skip;
  const scenario = Number(expectedMinor) < pair.since
    ? "preview rejected without file changes" : "plan, reveal and comment history";
  for (const locale of ["ru-RU", "en-US"] as const)
    backendTest(`real accumulation ${pair.title} ${scenario}: ${locale}`, () => exercise(pair, locale), 60_000);
}

async function exercise(pair: typeof pairs[number], locale: "ru-RU" | "en-US") {
  const { fixture, title, type } = pair, name = "Probe" + title;
  const { ESKA_TEST_BINARY: executable, ESKA_TEST_ROOT: temp } = process.env;
  assert.ok(fixture && executable && temp);
  const root = await mkdtemp(join(temp, "explorer-accumulation-" + title + "-"));
  const versions: unknown[] = [];
  let hello: unknown;
  const connection = new Connection("test", () => {}, () => {}, options => {
    const backend = new BackendProcess(options), request = backend.request.bind(backend);
    backend.request = async (...args: Parameters<BackendProcess["request"]>) => {
      if (args[0] !== "initialize") return request(...args);
      assert.ok(isRecord(args[1]));
      versions.push(args[1].apiVersion);
      hello = await request(...args);
      return hello;
    };
    return backend;
  });
  let tree: MetadataTree | undefined;
  try {
    await cp(join(fixture, "v1"), root, { recursive: true, dereference: true });
    const file = join(root, "src", register);
    const before = await readFile(file), native = await readFile(join(fixture, "v2", "src", register));
    assert.equal(hash(before), "329eeb4ea62f3acaa60894f2091efc3dee6165852ab8d31d59e3a9645ace1185");
    assert.equal(hash(native), pair.sha256);
    await connection.connect({ executable, path: root, locale, name: "accumulation-" + title });
    const state = connection.state;
    assert.ok(state.kind === "ready", JSON.stringify(state));
    assert.ok(isRecord(hello) && isRecord(hello.apiVersion));
    const minor = expectedMinor === undefined ? hello.apiVersion.minor : Number(expectedMinor);
    assert.ok(minor === 135 || minor === 136 || minor === 137 || minor === 138 || minor === 139 || minor === 140 || minor === 141 || minor === 142 || minor === 143 || minor === 144 || minor === 145 || minor === 146 || minor === 147 || minor === 148 || minor === 149 || minor === 150 || minor === 151 || minor === 152 || minor === 153 || minor === 154);
    assert.deepEqual(hello.apiVersion, { major: 1, minor });
    assert.deepEqual(versions, minor < API_VERSION.minor ? [API_VERSION, { major: 1, minor }] : [API_VERSION]);
    const kind = typedCreationKind(state, { kind: "collection", owner, metadataKind: "attribute" });
    assert.ok(kind === "attribute");
    tree = new MetadataTree(connection, state.session, () => {}, () => {});
    const [project] = tree.projects;
    assert.ok(project);
    const schema = creationSchema(await tree.request(project, "metadata/creationSchema", creationSchemaParams(owner, kind)), owner);
    assert.equal(creationRoute(schema, kind), "typed");
    assert.equal(schema.snapshot, hash(before));
    const choices = schema.capabilities.primitiveTypes;
    assertPrimitiveContract(schema, minor);
    const types = choices.filter(choice => choice.default.kind === type.kind).map(choice => choice.default);
    assert.deepEqual(choices.find(choice => choice.default.kind === "date")?.default, pairs[0].type);
    if (minor >= 137) {
      assert.equal(choices.find(choice => choice.default.kind === "boolean")?.caption[locale], locale === "ru-RU" ? "Булево" : "Boolean");
    }
    assert.equal(schema.capabilities.dateFractions[0]?.caption[locale], locale === "ru-RU" ? "Дата" : "Date");
    if (minor < pair.since) {
      assert.deepEqual(types, []);
      // Deliberately bypass the picker: the old Core must reject the new write.
      await assert.rejects(tree.request(project, "metadata/previewCreate", {
        request: { owner, snapshot: schema.snapshot, kind, name, types: [type], synonyms: [], comment: "" },
      }), error => error instanceof ExplorerError && error.domain === "creation_invalid"
        && error.details?.field === "types" && error.details.reason === "unsupported_type");
      assert.deepEqual(await readFile(file), before);
      return;
    }
    assert.deepEqual(types, [type]);
    if (type.kind === "number") {
      assert.equal(choices.find(choice => choice.default.kind === "number")?.caption[locale], locale === "ru-RU" ? "Число" : "Number");
      assert.deepEqual(schema.capabilities.numberQualifiers, [{ digits: type.digits,
        fractionDigits: type.fractionDigits, nonNegative: type.nonNegative }]);
      // Bypass the picker to verify that the Core enforces the advertised profile.
      for (const invalid of [{ ...type, digits: 14 }, { ...type, fractionDigits: 3 }, { ...type, nonNegative: true }]) {
        await assert.rejects(tree.request(project, "metadata/previewCreate", {
          request: { owner, snapshot: schema.snapshot, kind, name, types: [invalid], synonyms: [], comment: "" },
        }), error => error instanceof ExplorerError && error.domain === "creation_invalid"
          && error.details?.field === "types" && error.details.reason === "number_qualifiers");
        assert.deepEqual(await readFile(file), before);
      }
    }
    const request = { owner, snapshot: schema.snapshot, kind, name, types, synonyms: [], comment: "" };
    const preview = await tree.request(project, "metadata/previewCreate", { request });
    const plan = creationPlan(preview);
    assert.deepEqual(plan.prepared.request, request);
    assert.deepEqual(plan.changes.map(change => change.range), [{ start: 5224, end: 5224 }]);
    assert.ok(isRecord(preview.prepared));
    const source = await realpath(join(root, "src"));
    assert.equal(preview.prepared.projectSnapshot, hash(Buffer.from(source)));
    assert.deepEqual(preview.prepared.referenceSnapshots, {
      "configuration:F_DimensionControl": hash(await readFile(join(source, "Configuration.xml"))),
      "document:F_RecorderOne": hash(await readFile(join(source, "Documents/F_RecorderOne.xml"))),
      "document:F_RecorderTwo": hash(await readFile(join(source, "Documents/F_RecorderTwo.xml"))),
      "catalog:F_Buckets": hash(await readFile(join(source, "Catalogs/F_Buckets.xml"))),
    });
    const { uuid } = plan.prepared.identity;
    assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notEqual(uuid, pair.uuid);
    const expected = Buffer.from(native.toString().replace(pair.uuid, uuid));
    assert.equal(plan.prepared.expectedOutputSnapshot, hash(expected));
    assert.equal(creationPreview(before, plan).after, expected.toString().replace(/^\uFEFF/, ""));
    assert.deepEqual(await readFile(file), before);
    const created = await tree.request(project, "metadata/create", { prepared: plan.prepared });
    const objectId = owner + "/attribute:" + name;
    assert.equal(created.objectId, objectId);
    assert.equal(created.uuid, uuid);
    assert.equal(created.snapshot, hash(expected));
    assert.deepEqual(await readFile(file), expected);
    const entry = await revealNode(tree, project, { kind: "object", objectId });
    assert.equal(entry.node.metadataKind, "attribute");
    const all = await tree.request(project, "metadata/creationSchema", { owner, allKinds: true });
    assert.ok(Array.isArray(all.availableKinds) && !all.availableKinds.includes(kind));

    const editing = editingSchema(await tree.request(project, "metadata/propertyEditing", { objectId }));
    assert.ok(editing.readOnlyProperties?.some(property => property.key.name === "Type"));
    assert.ok(!editing.fields.some(field => field.path[0]?.key.name === "Type"));
    const comment = editing.fields.find(field => field.path.length === 1 && field.path[0]?.key.name === "Comment");
    assert.ok(editing.writable && comment);
    const saved = await tree.request(project, "metadata/updateProperty", { objectId, snapshot: editing.snapshot,
      path: comment.path, change: { kind: "text", value: "UndoProbe" } });
    const changed = await readFile(file);
    assert.match(changed.toString(), new RegExp(`<Name>${name}</Name>\\s*<Synonym/>\\s*<Comment>UndoProbe</Comment>`));
    assert.equal(changed.toString().replace("<Comment>UndoProbe</Comment>", "<Comment/>"), expected.toString());
    let current = editingSchema(saved.editing);
    for (const direction of ["undo", "redo", "undo"] as const) {
      assert.equal(current[direction], true);
      const result = await tree.request(project, "metadata/undoProperty", { objectId, snapshot: current.snapshot, direction });
      current = editingSchema(result.editing);
      assert.deepEqual(await readFile(file), direction === "undo" ? expected : changed);
    }
  } finally {
    tree?.dispose();
    await connection.dispose();
    await rm(root, { recursive: true, force: true });
  }
}
