import { test } from "bun:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { Connection } from "../src/connection";
import { creationRoute, creationSchemaParams, typedCreationKind } from "../src/metadata-creation";
import { creationPlan, creationPreview, creationSchema } from "../src/metadata-creation-protocol";
import { editingSchema } from "../src/property-editing";
import { isRecord } from "../src/protocol";
import { revealNode } from "../src/search";
import { MetadataTree } from "../src/tree";

// Opt in with a verified Designer v1/v2 pair. Ordinary CI may use an earlier released backend.
const fixture = process.env.ESKA_TEST_ACCUMULATION_DATE;
const backendTest = fixture ? test : test.skip;
const owner = "accumulation-register:F_AccumTurnovers";
const register = "AccumulationRegisters/F_AccumTurnovers.xml";
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

for (const locale of ["ru-RU", "en-US"] as const) backendTest(`real accumulation Date plan, reveal and comment history: ${locale}`, async () => {
  const { ESKA_TEST_BINARY: executable, ESKA_TEST_ROOT: temp } = process.env;
  assert.ok(fixture && executable && temp);
  const root = await mkdtemp(join(temp, "explorer-accumulation-date-"));
  const connection = new Connection("test", () => {}, () => {});
  let tree: MetadataTree | undefined;
  try {
    await cp(join(fixture, "v1"), root, { recursive: true, dereference: true });
    const file = join(root, "src", register);
    const before = await readFile(file), native = await readFile(join(fixture, "v2", "src", register));
    assert.equal(hash(before), "329eeb4ea62f3acaa60894f2091efc3dee6165852ab8d31d59e3a9645ace1185");
    assert.equal(hash(native), "4494613e431c0e8220b76337b0fc070f2316afb5feb716c030eeb8d717e01932");
    await connection.connect({ executable, path: root, locale, name: "accumulation-date" });
    const state = connection.state;
    assert.ok(state.kind === "ready", JSON.stringify(state));
    const kind = typedCreationKind(state, { kind: "collection", owner, metadataKind: "attribute" });
    assert.ok(kind === "attribute");
    tree = new MetadataTree(connection, state.session, () => {}, () => {});
    const [project] = tree.projects;
    assert.ok(project);
    const schema = creationSchema(await tree.request(project, "metadata/creationSchema", creationSchemaParams(owner, kind)), owner);
    assert.equal(creationRoute(schema, kind), "typed");
    const types = schema.capabilities.primitiveTypes.map(choice => choice.default);
    assert.deepEqual(types, [{ kind: "date", fractions: "date" }]);
    assert.equal(schema.capabilities.dateFractions[0]?.caption[locale], locale === "ru-RU" ? "Дата" : "Date");
    const request = { owner, snapshot: schema.snapshot, kind, name: "ProbeDate", types, synonyms: [], comment: "" };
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
    const expected = Buffer.from(native.toString().replace("0ddcc120-7334-4ba0-be66-01ac024ac850", uuid));
    assert.equal(plan.prepared.expectedOutputSnapshot, hash(expected));
    assert.equal(creationPreview(before, plan).after, expected.toString().replace(/^\uFEFF/, ""));
    assert.deepEqual(await readFile(file), before);
    const created = await tree.request(project, "metadata/create", { prepared: plan.prepared });
    const objectId = owner + "/attribute:ProbeDate";
    assert.equal(created.objectId, objectId);
    assert.equal(created.uuid, uuid);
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
    assert.match(changed.toString(), /<Name>ProbeDate<\/Name>\s*<Synonym\/>\s*<Comment>UndoProbe<\/Comment>/);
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
}, 60_000);
