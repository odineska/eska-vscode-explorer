const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const vscode = require('vscode');
const execute = promisify(execFile);
async function until(action, label) {
  const deadline = Date.now() + 30000;
  let last;
  while (Date.now() < deadline) {
    try {
      let timer;
      try {
        const value = await Promise.race([action(), new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('provider deadline')), Math.max(1, deadline - Date.now()));
        })]);
        if (value) return value;
      } finally { clearTimeout(timer); }
    } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`${label}: ${last?.stack ?? 'condition not met'}`);
}
exports.run = async function () {
  const fixture = JSON.parse(process.env.ESKA_HOST_FIXTURE);
  const file = fixture.languageSource.file;
  const git = (...args) => execute('git', ['-C', fixture.root, ...args], { timeout: 30000 });
  // Every Git mutation belongs exclusively to the runner's disposable project.
  await git('init', '-b', 'branch-a');
  await git('config', 'user.name', 'ESKA native test');
  await git('config', 'user.email', 'native-test@example.invalid');
  const branchA = '// branch A\nФункция Проверка(Значение) Экспорт\n    Возврат Значение;\nКонецФункции\n\nРезультат = Проверка(1);\n';
  const branchB = '// branch B\n// declaration moved\n// across branch boundary\nФункция Проверка(Значение) Экспорт\n    Возврат Значение;\nКонецФункции\n\nРезультат = Проверка(1);\nФункция Сломано(\n';
  const caller = fixture.module;
  const callerText = 'Процедура Использовать()\n    Значение = Обмен.Проверка(1);\nКонецПроцедуры\n';
  await fs.writeFile(caller, callerText);
  await fs.writeFile(file, branchA);
  await git('add', 'src', 'eska.toml');
  await git('commit', '-m', 'Branch A fixture');
  await git('switch', '-c', 'branch-b');
  await fs.writeFile(file, branchB);
  await fs.writeFile(caller, callerText + 'Функция Сломано(\n');
  await git('add', 'src');
  await git('commit', '-m', 'Branch B fixture');
  await git('switch', 'branch-a');
  const extension = vscode.extensions.all.find(value => value.packageJSON.name === 'eska-explorer');
  const explorer = await extension.activate();
  await until(() => explorer.connection.state.kind === 'ready', 'metadata ready');
  const document = await vscode.workspace.openTextDocument(vscode.Uri.file(caller));
  await vscode.window.showTextDocument(document, { preview: false });
  await until(() => explorer.tooling.states.analyzer.phase === 'ready', 'language ready');
  const parseErrors = () => vscode.languages.getDiagnostics(document.uri).filter(value =>
    (typeof value.code === 'object' ? value.code.value : value.code) === 'ParseError');
  async function verify(declarationLine, broken) {
    await until(() => document.getText() === callerText + (broken ? 'Функция Сломано(\n' : ''), 'open caller updated from Git');
    assert.equal(document.isClosed, false);
    const callLine = 1;
    await until(async () => {
      const definitions = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', document.uri, new vscode.Position(callLine, 25));
      return definitions?.some(value => (value.uri ?? value.targetUri).fsPath === file
        && (value.range ?? value.targetSelectionRange).start.line === declarationLine);
    }, `definition follows branch declaration at ${declarationLine}`);
    // Closed dependency definitions must refresh without reopening the caller.
    await until(() => broken ? parseErrors().length > 0 : parseErrors().length === 0, `branch parse diagnostics broken=${broken}`);
    assert.equal(vscode.workspace.textDocuments.find(value => value.uri.toString() === document.uri.toString()), document, 'same document stays open');
  }
  await verify(1, false);
  // Controlled failure: terminate only this test host's owned upstream process.
  // This reproduces Git refresh after a lost language session, not an ordinary switch.
  const child = explorer.language.session.owner.child, failedPid = child.pid;
  const terminated = new Promise(resolve => child.once('exit', resolve));
  assert.equal(child.kill('SIGTERM'), true);
  await until(() => child.exitCode !== null || child.signalCode !== null, 'owned analyzer exited');
  await terminated;
  await until(() => explorer.language.session === undefined, 'failed language session released');
  await git('switch', 'branch-b');
  const readyPid = () => explorer.tooling.states.analyzer.phase === 'ready' && explorer.language.session?.owner?.child.pid;
  await until(() => readyPid() && readyPid() !== failedPid,
    'Git refresh automatically restores the lost language session');
  const restoredPid = explorer.language.session.owner.child.pid;
  await verify(3, true);
  await git('switch', 'branch-a');
  await until(() => readyPid() && readyPid() !== restoredPid, 'return checkout starts a fresh analyzer');
  await verify(1, false);
  await fs.writeFile(path.join(fixture.root, 'host-result.json'), JSON.stringify({ passed: true, suite: 'language-branch', vscode: vscode.version, controlledFailure: true, failedPid, restoredPid, switches: 2, continuousDocument: true, diagnostics: true, definition: true }));
};
