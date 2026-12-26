const assert = require('node:assert/strict');
const path = require('node:path');
const vscode = require('vscode');
const { until } = require('./webview-host.cjs');

const captions = () => vscode.env.language.startsWith('ru') ? require('../package.nls.ru.json') : require('../package.nls.json');

// Click the selected Explorer row, including when several owners have identically named groups.
// Observe the registered handler's promise so a cancelled review cannot race the next command.
exports.treeAction = async (app, client, entry, operation, screenshot) => {
  const label = app.getTreeItem(entry).label;
  const expected = typeof label === 'string' ? label : label.label;
  const action = captions()[operation + 'Object'];
  await vscode.commands.executeCommand('eska.explorer.projects.focus');
  await app.revealInView(app.tree, entry, { select: true, focus: true });
  let point, prior;
  await until(async () => {
    if (app.view.selection[0]?.key !== entry.key) return false;
    point = await client.evaluate(`(() => {
      for (const el of document.querySelectorAll('.customview-tree .monaco-list-row.selected .label-name')) {
        if (el.textContent.trim() !== ${JSON.stringify(expected)} || !el.getClientRects().length) continue;
        const r = el.getBoundingClientRect(), x = r.left + 8, y = r.top + r.height / 2;
        if (el.closest('.monaco-list-row').contains(document.elementFromPoint(x, y))) return [x, y];
        el.scrollIntoView({ block: 'nearest' });
      }
    })()`);
    const stable = point && JSON.stringify(point) === prior;
    prior = JSON.stringify(point);
    return stable;
  }, 'visible selected tree row ' + expected);
  await client.movePointer(...point);
  await client.click(...point, 'right');
  let rows;
  await until(async () => {
    rows = await client.evaluate(`[...document.querySelectorAll('.monaco-menu .action-label')]
      .filter(el => el.getClientRects().length).map(el => {
        const r = el.getBoundingClientRect();
        return { text: el.innerText.trim(), x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })`);
    return rows.length;
  }, 'visible context menu');
  const labels = rows.map(row => row.text);
  const item = rows.find(row => row.text === action);
  // VS Code suppresses pointer activation immediately after opening a context menu.
  await new Promise(resolve => setTimeout(resolve, 240));
  if (screenshot && process.env.ESKA_SCREENSHOT_DIR) {
    await client.screenshot(path.join(process.env.ESKA_SCREENSHOT_DIR, screenshot + '.png'));
  }
  assert.ok(item, action + ' missing from ' + JSON.stringify(labels));
  const original = app.authorObject;
  let pending, args;
  app.authorObject = function (...values) {
    args = values;
    return pending = original.apply(this, values);
  };
  try {
    await client.click(item.x, item.y);
    await until(() => pending !== undefined, 'dispatch ' + action);
    assert.equal(args[0], operation);
    assert.equal(args[1]?.key, entry.key);
    return { pending, labels };
  } finally { app.authorObject = original; }
};
