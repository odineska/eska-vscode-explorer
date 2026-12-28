import { test } from "bun:test";
import assert from "node:assert/strict";
import { accumulationField, creationSchemaParams, typedCreationKind, unsupportedCreation } from "../src/metadata-creation";

const owner = "accumulation-register:Movements";
const attributes = { kind: "collection", metadataKind: "attribute", owner } as const;
const discovery = { metadataCreation: true, registerFieldDiscovery: true };

test("accumulation attributes reserve Add even when typed discovery is unavailable", () => {
  assert.equal(accumulationField(attributes), "attribute");
  assert.equal(typedCreationKind(discovery, attributes), "attribute");
  assert.deepEqual(creationSchemaParams(owner, "attribute"), { owner, kind: "attribute" });
  assert.equal(unsupportedCreation(owner, "attribute"), "creationAttributeUnavailable");
  for (const state of [
    {}, { metadataCreation: true }, { registerFieldDiscovery: true },
    { ...discovery, metadataCreation: false },
    { metadataCreation: true, definedRegisterAttributeCreation: true },
    { metadataCreation: true, definedRegisterAttributeCreation: true, registerFieldDiscovery: false },
  ]) assert.equal(typedCreationKind(state, attributes), undefined);
  assert.equal(typedCreationKind(discovery, { kind: "direct", owner }), undefined);
  assert.deepEqual(creationSchemaParams(owner), { owner });
  for (const other of [owner + "/attribute:Previous", "accumulation-register:", "accounting-register:Other"]) {
    assert.equal(typedCreationKind(discovery, { ...attributes, owner: other }), undefined);
  }
});

test("discovery does not enable information register fields or change legacy selectors", () => {
  const owner = "information-register:Rates";
  for (const metadataKind of ["resource", "dimension", "attribute"] as const) {
    const location = { ...attributes, owner, metadataKind };
    assert.equal(accumulationField(location), undefined);
    assert.equal(typedCreationKind(discovery, location), undefined);
    if (metadataKind !== "resource") assert.deepEqual(creationSchemaParams(owner, metadataKind), { owner, kind: metadataKind });
  }
});
