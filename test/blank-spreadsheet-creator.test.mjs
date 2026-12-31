import { test } from "node:test";
import assert from "node:assert/strict";
import { blankSpreadsheetParent, spreadsheetDimensions } from "../out/blank-spreadsheet-creator.js";
import { changesSourceAuthorization, isStructuralMetadataRequest, isUnrepeatableMetadataRequest } from "../out/metadata-request-policy.js";

test("blank spreadsheet dimensions accept familiar row × column syntax and reject unsafe sizes", () => {
  for (const text of ["74 × 33", "74x33", "74х33", " 74 X 33 "]) assert.deepEqual(spreadsheetDimensions(text), { rows:74, columns:33 });
  assert.deepEqual(spreadsheetDimensions("100000 × 4096"), { rows:100000, columns:4096 });
  for (const text of ["", "0x5", "1x0", "100001x10", "10x4097", "12.5x3", " 9-10 "]) assert.equal(spreadsheetDimensions(text), undefined);
});

test("blank spreadsheet parent targets only registered configuration roots and own top-level owner kinds", () => {
  const entry = (type, objectId, parent) => ({ project:{info:{type}}, node:{id:{kind:"object",objectId},parent} });
  assert.equal(blankSpreadsheetParent(entry("configuration","configuration:Demo",null)), null);
  for(const id of ["document:Sale","report:Print","data-processor:Service"]) assert.equal(blankSpreadsheetParent(entry("configuration",id,{})), id);
  for(const id of ["catalog:Goods","document:Sale/template:Sheet","common-template:Sheet"]) assert.equal(blankSpreadsheetParent(entry("configuration",id,{})), undefined);
  assert.equal(blankSpreadsheetParent(entry("extension","document:Sale",{})), undefined);
  assert.equal(blankSpreadsheetParent(entry("processing","data-processor:External",null)), undefined);
  const collection = (owner,metadataKind) => ({project:{info:{type:"configuration",root:{objectId:"configuration:Demo"}}},node:{id:{kind:"collection",owner,collection:{kind:"metadata",metadataKind}},parent:{}}});
  assert.equal(blankSpreadsheetParent(collection("configuration:Demo","common-template")),null);
  assert.equal(blankSpreadsheetParent(collection("document:Sale","template")),"document:Sale");
  assert.equal(blankSpreadsheetParent(collection("catalog:Goods","template")),undefined);
  assert.equal(blankSpreadsheetParent(collection("configuration:Other","common-template")),undefined);
});

test("spreadsheet creation and formatting apply are never retried and invalidate source authorization", () => {
  for(const method of ["metadata/spreadsheetCreateApply","metadata/spreadsheetFormatApply"]) {
    assert.equal(isUnrepeatableMetadataRequest(method), true);
    assert.equal(isStructuralMetadataRequest(method), true);
    assert.equal(changesSourceAuthorization(method), true);
  }
  assert.equal(changesSourceAuthorization("metadata/spreadsheetCreatePreview"), false);
});
