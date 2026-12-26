import { test } from "node:test";
import assert from "node:assert/strict";
import { MetadataTree, nodeKey } from "../out/tree.js";

/** Model the empty form summaries and real child lists returned by metadata/children. */
function fixture({ emptyModuleCollections = true, metadataKind = "common-form" } = {}) {
  const object = objectId => ({ kind: "object", objectId });
  const rootId = object("root"), formId = object("common-form:Probe"), siblingId = object("catalog:Sibling");
  const modulesId = { kind: "collection", owner: formId.objectId, collection: { kind: "modules" } };
  const attributesId = { kind: "collection", owner: siblingId.objectId, collection: { kind: "metadata", metadataKind: "attribute" } };
  const attributeId = object("catalog:Sibling.attribute:Old");
  const moduleId = { kind: "module", owner: formId.objectId, role: "module" };
  const node = (id, parent, state, fields = {}) => ({ id, parent, state, label: { kind: "name", text: nodeKey(id) },
    expandedByDefault: false, rootSection: false, ...fields });
  const root = node(rootId, null, "non_empty", { metadataKind: "configuration" });
  const form = node(formId, rootId, "empty", { metadataKind, objectCreation: true });
  const sibling = node(siblingId, rootId, "non_empty", { metadataKind: "catalog" });
  const modules = node(modulesId, formId, "empty", { objectCreation: true });
  const attributes = node(attributesId, siblingId, "non_empty");
  const attribute = node(attributeId, attributesId, "empty", { metadataKind: "attribute" });
  const module = node(moduleId, modulesId, "empty");
  const branches = new Map([[nodeKey(rootId), [form, sibling]], [nodeKey(formId), emptyModuleCollections ? [modules] : []],
    [nodeKey(modulesId), []], [nodeKey(siblingId), [attributes]], [nodeKey(attributesId), [attribute]]]);
  const info = { projectId: "p", root: rootId, rootPath: { encoding: "utf-8", value: "/fixture" },
    scope: { kind: "standalone" }, type: "configuration", generation: "0", eventSequence: "0" };
  let notify, sequence = 0;
  const calls = [];
  const tree = new MetadataTree({
    state: { kind: "ready", emptyModuleCollections },
    onNotification(listener) { notify = listener; return { dispose() {} }; },
    async request(sessionId, method, params) {
      calls.push({ method, node: params.node && nodeKey(params.node) });
      const envelope = () => ({ sessionId, projectId: "p", generation: String(sequence), eventSequence: String(sequence) });
      if (method === "metadata/refresh") {
        sequence++;
        notify("metadata/changed", { ...envelope(), affected: [params.node.objectId], supportUnchanged: true,
          requiresRefresh: false, requiresReopen: false });
        return envelope();
      }
      if (method === "metadata/root") return { ...envelope(), node: structuredClone(root) };
      assert.equal(method, "metadata/children", "refresh must not fetch schemas, sources or rebuild the project");
      assert.equal(params.hideEmptyRootSections, false);
      assert.ok(branches.has(nodeKey(params.node)), "only the expanded branch is requested");
      return { ...envelope(), nodes: structuredClone(branches.get(nodeKey(params.node))) };
    },
  }, { sessionId: "s", projects: [info] }, () => {}, () => assert.fail("unexpected recovery"));
  return { tree, calls, branches, form, sibling, modules, attributes, module };
}

for (const metadataKind of ["form", "common-form"]) test(`${metadataKind} refresh retains its empty Modules collection and unrelated caches`, async t => {
  const { tree, calls } = fixture({ metadataKind });
  t.after(() => tree.dispose());
  const [top] = await tree.roots();
  const [form, sibling] = await tree.children(top);
  const [modules] = await tree.children(form);
  const siblingChildren = await tree.children(sibling);
  const siblingNode = siblingChildren[0];
  assert.equal(form.node.state, "non_empty", "the loaded child list includes the empty Modules row");
  assert.equal(modules.node.state, "empty");
  const count = calls.length;

  await tree.refresh(form.project, form);
  assert.equal(tree.projects[0].root, top);
  assert.equal(sibling.children, siblingChildren, "an unrelated branch keeps its loaded child list");
  assert.deepEqual(await tree.children(top), [form, sibling], "refresh retains owner and sibling identities");
  assert.equal(form.node.state, "empty", "the parent repeats the backend's empty object summary");
  assert.equal(form.children, undefined, "an object summary cannot prove its structural collections are absent");
  const first = tree.children(form);
  assert.equal(tree.children(form), first, "the refreshed branch still deduplicates concurrent expansions");
  const reloaded = await first;
  assert.deepEqual(reloaded, [modules], "the empty Modules row retains its identity after refresh");
  assert.equal(await tree.children(form), reloaded);
  assert.equal(await tree.children(sibling), siblingChildren);
  assert.equal(siblingChildren[0], siblingNode);
  assert.deepEqual(calls.slice(count), [
    { method: "metadata/refresh", node: nodeKey(form.node.id) },
    { method: "metadata/children", node: nodeKey(top.node.id) },
    { method: "metadata/children", node: nodeKey(form.node.id) },
  ], "one local refresh and one read per invalidated expanded branch are sufficient");
});

test("form Modules keeps its row while removed sources and empty metadata groups are pruned", async t => {
  const { tree, calls, branches, form, modules, attributes, module } = fixture();
  t.after(() => tree.dispose());
  form.state = "non_empty";
  modules.state = "non_empty";
  modules.objectCreation = false;
  branches.set(nodeKey(modules.id), [module]);
  const [top] = await tree.roots();
  const [owner, sibling] = await tree.children(top);
  const [group] = await tree.children(owner);
  const [source] = await tree.children(group);
  const [attributeGroup] = await tree.children(sibling);
  const [attribute] = await tree.children(attributeGroup);

  form.state = "empty";
  modules.state = "empty";
  modules.objectCreation = true;
  branches.set(nodeKey(modules.id), []);
  await tree.refresh(owner.project, owner);
  await tree.children(top);
  assert.ok((await tree.children(owner))[0] === group, "a removed module leaves its creation collection in place");
  assert.equal(owner.project.nodes.has(nodeKey(source.node.id)), false, "the empty collection immediately releases removed sources");
  await assert.rejects(tree.children(source), { code: "obsolete" });
  const beforeEmptyRead = calls.length;
  assert.deepEqual(await tree.children(group), []);
  assert.equal(calls.length, beforeEmptyRead, "the confirmed empty Modules collection needs no request");

  attributes.state = "empty";
  branches.set(nodeKey(attributes.id), []);
  await tree.refresh(sibling.project, sibling);
  await tree.children(top);
  assert.equal((await tree.children(sibling))[0], attributeGroup);
  assert.equal(sibling.project.nodes.has(nodeKey(attribute.node.id)), false, "empty metadata groups still prune immediately");
  await assert.rejects(tree.children(attribute), { code: "obsolete" });
  const beforeAttributesRead = calls.length;
  assert.deepEqual(await tree.children(attributeGroup), []);
  assert.equal(calls.length, beforeAttributesRead);

  branches.set(nodeKey(form.id), []);
  await tree.refresh(owner.project, owner);
  await tree.children(top);
  assert.equal(owner.children, undefined, "real invalidation discards the previously loaded form branch");
  assert.deepEqual(await tree.children(owner), [], "the authoritative empty list removes a structural row too");
  assert.equal(owner.project.nodes.has(nodeKey(group.node.id)), false);
  await assert.rejects(tree.children(group), { code: "obsolete" });
});

test("legacy empty form branches keep their empty cache without additional requests", async t => {
  const { tree, calls } = fixture({ emptyModuleCollections: false });
  t.after(() => tree.dispose());
  const [top] = await tree.roots();
  const [form] = await tree.children(top);
  assert.deepEqual(await tree.children(form), []);
  await tree.refresh(form.project, form);
  await tree.children(top);
  const count = calls.length;
  const reloaded = await tree.children(form);
  assert.deepEqual(reloaded, [], "an older backend never gains a synthetic Modules row");
  assert.equal(await tree.children(form), reloaded);
  assert.equal(calls.length, count, "a backend without empty module collections keeps its existing request pattern");
});

for (const emptyModuleCollections of [false, true]) test(`empty creatable leaf prunes old descendants without extra requests: collections=${emptyModuleCollections}`, async t => {
  const { tree, calls, sibling, branches } = fixture({ emptyModuleCollections });
  t.after(() => tree.dispose());
  sibling.objectCreation = true;
  const [top] = await tree.roots();
  const [, owner] = await tree.children(top);
  const [group] = await tree.children(owner);
  const [attribute] = await tree.children(group);
  sibling.state = "empty";
  branches.set(nodeKey(sibling.id), []);
  await tree.refresh(owner.project, owner);
  await tree.children(top);
  assert.equal(owner.project.nodes.has(nodeKey(group.node.id)), false, "an empty ordinary object releases its child groups");
  assert.equal(owner.project.nodes.has(nodeKey(attribute.node.id)), false, "pruning releases the whole removed subtree");
  await assert.rejects(tree.children(group), { code: "obsolete" });
  await assert.rejects(tree.children(attribute), { code: "obsolete" });
  const count = calls.length;
  assert.deepEqual(await tree.children(owner), []);
  assert.equal(calls.length, count, "objectCreation alone never requests another empty leaf expansion");
});
