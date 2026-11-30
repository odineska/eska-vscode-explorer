import * as vscode from "vscode";
import { ExplorerError, isRecord } from "../protocol.js";
import type { FormModel } from "./protocol.js";

export interface ClipboardFragment {
  xml: string;
  data: string[];
  commands: string[];
  handlers: string[];
  externalElements: string[];
}

export function clipboardFragment(value: unknown): ClipboardFragment {
  const strings = (list: unknown): list is string[] => Array.isArray(list) && list.length <= 1024
      && list.every(item => typeof item === "string" && item.length <= 1024);
  if (!isRecord(value) || typeof value.xml !== "string" || Buffer.byteLength(value.xml) > 384 * 1024
      || !strings(value.data) || !strings(value.commands) || !strings(value.handlers) || !strings(value.externalElements))
    throw new ExplorerError("protocolInvalid");
  const { xml, data, commands, handlers, externalElements } = value;
  return { xml, data, commands, handlers, externalElements };
}

export async function choosePasteBindings(fragment: ClipboardFragment, model: FormModel, strings: Record<string, string>) {
  if (fragment.externalElements.length) {
    await vscode.window.showWarningMessage(strings.clipboardExternal!, { modal: true, detail: fragment.externalElements.join("\n") });
    return;
  }
  const bindings = {
    data: Object.create(null) as Record<string, string>,
    commands: Object.create(null) as Record<string, string>,
    handlers: Object.create(null) as Record<string, string>,
  };
  const dataFields = [...model.attributes.map(attribute => attribute.name), ...model.dataFields?.map(field => field.path.join(".")) ?? []];
  for (const { kind, sources, available, prompt } of [
    { kind: "data", sources: fragment.data, available: dataFields, prompt: strings.clipboardChooseData! },
    { kind: "commands", sources: fragment.commands, available: model.commands.map(command => command.name), prompt: strings.clipboardChooseCommand! },
  ] as const) {
    const choices = [...new Set(available)].filter((name): name is string => name !== null).sort();
    for (const name of sources) {
      const match = choices.find(choice => choice.toLowerCase() === name.toLowerCase());
      if (match) { bindings[kind][name] = match; continue; }
      if (!choices.length) {
        await vscode.window.showWarningMessage(strings.clipboardMissing!.replace("{0}", name));
        return;
      }
      const target = await vscode.window.showQuickPick(choices, { title: prompt.replace("{0}", name), ignoreFocusOut: true });
      if (target === undefined) return;
      bindings[kind][name] = target;
    }
  }
  for (const name of fragment.handlers) {
    const target = await vscode.window.showInputBox({ title: strings.clipboardChooseHandler!.replace("{0}", name), value: name, ignoreFocusOut: true });
    if (!target?.trim()) return;
    bindings.handlers[name] = target.trim();
  }
  return {
    data: Object.fromEntries(Object.entries(bindings.data)),
    commands: Object.fromEntries(Object.entries(bindings.commands)),
    handlers: Object.fromEntries(Object.entries(bindings.handlers)),
  };
}

export function reviewPasteBindings(bindings: NonNullable<Awaited<ReturnType<typeof choosePasteBindings>>>, strings: Record<string, string>): Promise<boolean> {
  const picker = vscode.window.createQuickPick();
  const apply = { label: strings.clipboardApply! };
  const fields = Object.values(bindings).flatMap(mapping => Object.entries(mapping).map(([from, to]) => ({
    label: from, description: `→ ${to}`, alwaysShow: true,
  })));
  picker.title = strings.clipboardReview!;
  picker.ignoreFocusOut = true;
  picker.items = [
    apply,
    { kind: vscode.QuickPickItemKind.Separator, label: fields.length ? strings.clipboardBindings! : strings.clipboardNoBindings! },
    ...fields,
  ];
  picker.activeItems = [apply];
  return new Promise(resolve => {
    let accepted = false;
    picker.onDidAccept(() => {
      if (picker.selectedItems[0] !== apply) return;
      accepted = true;
      picker.hide();
    });
    picker.onDidHide(() => { picker.dispose(); resolve(accepted); });
    picker.show();
  });
}
