import { test } from "bun:test";
import assert from "node:assert/strict";
import { mountCollectionBody } from "../webview/properties/collection.js";

function disclosure(open: boolean) {
  const details = Object.assign(new EventTarget(), {
    open, isConnected: true, children: [] as HTMLElement[],
    append(node: HTMLElement) { this.children.push(node); },
  });
  let builds = 0;
  const body = {} as HTMLElement;
  mountCollectionBody(details as unknown as HTMLDetailsElement, () => { builds++; return body; });
  const toggle = (open: boolean) => { details.open = open; details.dispatchEvent(new Event("toggle")); };
  return { details, body, toggle, builds: () => builds };
}

test("closed collection builds no body until first expansion, then retains it", () => {
  const state = disclosure(false);
  assert.equal(state.builds(), 0);
  state.toggle(false);
  assert.equal(state.builds(), 0);
  state.toggle(true);
  assert.deepEqual(state.details.children, [state.body]);
  state.toggle(false);
  state.toggle(true);
  assert.equal(state.builds(), 1);
});

test("preexpanded search and saved state build immediately; detached toggles are ignored", () => {
  const open = disclosure(true);
  assert.equal(open.builds(), 1);
  const stale = disclosure(false);
  stale.details.isConnected = false;
  stale.toggle(true);
  assert.equal(stale.builds(), 0);
});
