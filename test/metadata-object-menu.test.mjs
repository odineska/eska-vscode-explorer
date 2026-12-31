import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const { contributes } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const scope = { view: "eska.explorer.projects", isWorkspaceTrusted: true, "eska.explorer.metadataObjects": true };
const formContexts = ["eskaForm", "eskaFormParent", "eskaFormRoleRights", "eskaFormParentRoleRights"];
const invalidForms = ["eskaFormModuleFile", "eskaFormParentFile", "eskaFormRoleRightsFile", "eskaFormCreatable",
  "eskaFormParentRoleRightsFile", "eskaFormRoleRightsParent", "eskaFormRoleRightsOther", "othereskaFormRoleRights", "eskaInactiveProject"];

for (const [action, group] of [["properties", "navigation@1"], ["openXml", "navigation@2"],
  ["openFormXml", "navigation@3"], ["refreshNode", "inline@3"]]) {
  test(`${action} accepts form branches with or without role rights and keeps source rows distinct`, () => {
    const entries = contributes.menus["view/item/context"].filter(item => item.command === `eska.explorer.${action}`);
    assert.equal(entries.length, 1);
    const [{ when, group: actualGroup }] = entries;
    assert.equal(actualGroup, group);
    const guard = /^view == eska\.explorer\.projects && \((.+)\)$/.exec(when);
    assert.ok(guard, when);
    const predicates = guard[1].split(" || ").map(term => {
      const pattern = /^viewItem =~ \/(.+)\/$/.exec(term);
      if (pattern) return new RegExp(pattern[1]);
      const exact = /^viewItem == (\w+)$/.exec(term);
      assert.ok(exact, term);
      return new RegExp(`^${exact[1]}$`);
    });
    const visible = value => predicates.some(pattern => pattern.test(value));
    for (const value of formContexts) assert.ok(visible(value), value);
    for (const value of invalidForms) {
      assert.equal(visible(value), false, value);
    }
    for (const value of ["eskaMetadataGroup", "eskaMetadataGroupBlankSpreadsheetCollection", "eskaModulesGroup", "eskaGroup"]) {
      assert.equal(visible(value), action === "refreshNode", value);
    }
    assert.equal(visible("eskaFormSourceFile"), action === "openFormXml");
    assert.equal(visible("eskaFilesXmlFile"), action === "openXml" || action === "refreshNode");
    assert.equal(visible("eskaStandardAttribute"), action === "properties");
    assert.equal(visible("eskaMetadataRoleRights"), action !== "openFormXml");
  });
}

function matchesWhen(when, context) {
  const parts = /^view == (\S+) && \((.+)\) && isWorkspaceTrusted && eska\.explorer\.metadataObjects$/.exec(when);
  assert.ok(parts, `Unexpected object menu guards: ${when}`);
  const predicates = parts[2].split(" || ").map(term => {
    const match = /^viewItem =~ \/(.+)\/$/.exec(term);
    assert.ok(match, `Unexpected object menu predicate: ${term}`);
    return new RegExp(match[1]);
  });
  return context.view === parts[1] && context.isWorkspaceTrusted === true
    && context["eska.explorer.metadataObjects"] === true && predicates.some(pattern => pattern.test(context.viewItem));
}

for (const [action, group] of [["copyObject", "authoring@2"], ["deleteObject", "authoring@3"]]) {
  const command = `eska.explorer.${action}`;
  const entries = contributes.menus["view/item/context"].filter(item => item.command === command);
  assert.equal(entries.length, 1, command);
  const [entry] = entries;

  test(`${action} remains visible for form objects with role rights`, () => {
    assert.equal(entry.group, group);
    // Common forms carry RoleRights; managed forms retain the existing form contexts.
    for (const viewItem of [...formContexts,
      "eskaMetadata", "eskaMetadataRoleRights", "eskaCommonModuleFile", "eskaModuleObjectFile"]) {
      assert.equal(matchesWhen(entry.when, { ...scope, viewItem }), true, viewItem);
    }
  });

  test(`${action} does not expose form source rows or unrelated tree nodes`, () => {
    for (const viewItem of [...invalidForms, "eskaFormSourceFile", "eskaRoot", "eskaMetadataGroup",
      "eskaModulesGroup", "eskaGroup", "eskaStandardAttribute"]) {
      assert.equal(matchesWhen(entry.when, { ...scope, viewItem }), false, viewItem);
    }
  });

  test(`${action} retains workspace trust, capability and view guards`, () => {
    assert.equal(contributes.commands.find(item => item.command === command)?.enablement,
      "isWorkspaceTrusted && eska.explorer.metadataObjects");
    for (const viewItem of formContexts) {
      for (const blocked of [{ isWorkspaceTrusted: false }, { "eska.explorer.metadataObjects": false },
        { view: "other.projects" }]) {
        assert.equal(matchesWhen(entry.when, { ...scope, viewItem, ...blocked }), false, JSON.stringify({ viewItem, ...blocked }));
      }
    }
  });
}
