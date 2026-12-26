import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const { contributes } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const scope = { view: "eska.explorer.projects", isWorkspaceTrusted: true, "eska.explorer.metadataObjects": true };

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
    for (const viewItem of ["eskaForm", "eskaFormParent", "eskaFormRoleRights", "eskaFormParentRoleRights",
      "eskaMetadata", "eskaMetadataRoleRights", "eskaCommonModuleFile", "eskaModuleObjectFile"]) {
      assert.equal(matchesWhen(entry.when, { ...scope, viewItem }), true, viewItem);
    }
  });

  test(`${action} does not expose form source rows or unrelated tree nodes`, () => {
    for (const viewItem of ["eskaFormSourceFile", "eskaFormModuleFile", "eskaFormParentFile", "eskaFormRoleRightsFile",
      "eskaFormCreatable", "eskaFormRoleRightsParent", "eskaFormRoleRightsOther", "othereskaFormRoleRights",
      "eskaRoot", "eskaMetadataGroup", "eskaModulesGroup", "eskaGroup", "eskaStandardAttribute", "eskaInactiveProject"]) {
      assert.equal(matchesWhen(entry.when, { ...scope, viewItem }), false, viewItem);
    }
  });

  test(`${action} retains workspace trust, capability and view guards`, () => {
    assert.equal(contributes.commands.find(item => item.command === command)?.enablement,
      "isWorkspaceTrusted && eska.explorer.metadataObjects");
    for (const viewItem of ["eskaForm", "eskaFormParent", "eskaFormRoleRights", "eskaFormParentRoleRights"]) {
      for (const blocked of [{ isWorkspaceTrusted: false }, { "eska.explorer.metadataObjects": false },
        { view: "other.projects" }]) {
        assert.equal(matchesWhen(entry.when, { ...scope, viewItem, ...blocked }), false, JSON.stringify({ viewItem, ...blocked }));
      }
    }
  });
}
