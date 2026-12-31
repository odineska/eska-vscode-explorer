import type * as vscode from "vscode";
import { ApplyReview } from "./apply-review.js";
import { objectPlan } from "./metadata-object-protocol.js";
import { objectReview, verifyObjectSources } from "./metadata-object-review.js";
import type { CommittedObject } from "./metadata-objects.js";
import { ExplorerError, isRecord } from "./protocol.js";
import type { MetadataTree, TreeEntry } from "./tree.js";

export function blankSpreadsheetParent(entry: TreeEntry): string | null | undefined {
  if (entry.project.info.type !== "configuration") return undefined;
  const node = entry.node.id;
  const owned = (id: string) => /^(document|report|data-processor):[^/]+$/.test(id) ? id : undefined;
  if (node.kind === "collection" && node.collection.kind === "metadata") {
    if (node.collection.metadataKind === "common-template" && node.owner === entry.project.info.root.objectId) return null;
    if (node.collection.metadataKind === "template") return owned(node.owner);
    return undefined;
  }
  if (node.kind !== "object") return undefined;
  return !entry.node.parent ? null : owned(node.objectId);
}

export function spreadsheetDimensions(value: string): { rows: number; columns: number } | undefined {
  const parts = /^\s*(\d{1,6})\s*[xх×]\s*(\d{1,4})\s*$/iu.exec(value);
  if (!parts) return undefined;
  const rows = Number(parts[1]), columns = Number(parts[2]);
  return rows <= 100_000 && rows >= 1 && columns >= 1 && columns <= 4096 ? { rows, columns } : undefined;
}

/** Creation from a semantic blank, never a file import. The reviewed Rust plan owns all source bytes. */
export class BlankSpreadsheetCreator implements vscode.Disposable {
  private readonly review: ApplyReview;
  private active = false;
  private epoch = 0;
  constructor(private readonly api: typeof vscode, private readonly readOnly: (uri: vscode.Uri) => boolean) {
    this.review = new ApplyReview(api);
  }
  stale(): void { this.epoch++; this.review.dispose(); }
  dispose(): void { this.stale(); }

  async run(tree: MetadataTree, entry: TreeEntry, isCurrent: () => boolean, lang: "ru-RU" | "en-US"): Promise<CommittedObject | undefined> {
    const parent = blankSpreadsheetParent(entry);
    if (this.active || parent === undefined || !this.api.workspace.isTrusted) return;
    this.active = true;
    const epoch = this.epoch;
    const t = (ru: string, en: string) => lang === "ru-RU" ? ru : en;
    const current = () => {
      if (epoch !== this.epoch || !isCurrent() || !this.api.workspace.isTrusted) throw new ExplorerError("obsolete");
    };
    let committing = false;
    try {
      const name = await this.api.window.showInputBox({
        title: t("Создать пустой табличный макет", "Create blank spreadsheet template"),
        prompt: t("Имя нового макета", "Name of the new template"),
        value: t("ПечатнаяФорма", "PrintLayout"), ignoreFocusOut: true,
      });
      if (name === undefined || !name.trim()) return;
      current();
      const size = await this.api.window.showInputBox({
        title: t("Размер макета", "Spreadsheet size"), value: "40 × 20",
        prompt: t("Строки × колонки", "Rows × columns"), ignoreFocusOut: true,
        validateInput: value => spreadsheetDimensions(value) ? undefined
          : t("Укажите 1–100000 строк и 1–4096 колонок", "Enter 1–100000 rows and 1–4096 columns"),
      });
      if (size === undefined) return;
      const dimensions = spreadsheetDimensions(size);
      if (!dimensions) return;
      current();
      const spec = { name: name.trim(), parent, ...dimensions, language: "ru" };
      const raw = await this.api.window.withProgress({ location: this.api.ProgressLocation.Notification,
        title: t("Проверка нового макета", "Checking new template"), cancellable: false },
      () => tree.request(entry.project, "metadata/spreadsheetCreatePreview", { spec }));
      current();
      const plan = objectPlan(raw);
      const request = plan.prepared.request, actual = raw.spec;
      if (!plan.changed || !plan.objectId || request.operation !== "create" || request.name !== spec.name
        || request.parent !== parent || request.kind !== (parent === null ? "CommonTemplate" : "Template")
        || !isRecord(actual) || Object.entries(spec).some(([key, value]) => actual[key] !== value))
        throw new ExplorerError("protocolInvalid");
      const title = t("Создать табличный макет", "Create spreadsheet template");
      const detail = `${spec.name} · ${spec.rows} × ${spec.columns}\n\n${objectReview(plan, lang)}`;
      if (!await this.review.show(title, detail, t("Создать", "Create"), t("Отмена", "Cancel"))) return;
      current();
      const result = await this.api.window.withProgress({ location: this.api.ProgressLocation.Notification,
        title: t("Создание макета", "Creating template"), cancellable: false }, async () => {
        await verifyObjectSources(this.api, entry.project.info.sourcePath, plan, this.readOnly, current);
        current(); committing = true;
        return tree.request(entry.project, "metadata/spreadsheetCreateApply", { spec, prepared: plan.prepared });
      });
      if (result.schemaVersion !== 1 || result.changed !== true || result.objectId !== plan.objectId
        || result.snapshot !== plan.prepared.expectedOutputSnapshot) throw new ExplorerError("protocolInvalid");
      return { node: { kind: "object", objectId: plan.objectId }, files: plan.files };
    } catch (problem) {
      if (problem instanceof ExplorerError && ["obsolete", "cancelled"].includes(problem.code) && !committing) return;
      const domain = problem instanceof ExplorerError ? problem.domain : undefined;
      const notice = domain === "creation_collision" ? t("Макет с таким именем уже существует.", "A template with this name already exists.")
        : domain === "creation_invalid_name" ? t("Недопустимое имя макета.", "Invalid template name.")
        : domain === "creation_dirty_source" ? t("Сохраните открытые исходники перед созданием макета.", "Save open source files before creating the template.")
        : domain === "property_read_only" ? t("Создание макета недоступно: исходники только для чтения.", "Cannot create template: source is read-only.")
        : committing ? t("Не удалось подтвердить запись. Проверьте дерево метаданных перед повтором.", "Could not confirm the write. Check the metadata tree before retrying.")
        : t("Не удалось создать макет. Проверьте имя, владельца и версию XML 2.20.", "Could not create the template. Check its name, owner and XML 2.20 profile.");
      void this.api.window.showErrorMessage(notice);
      return;
    } finally { this.active = false; }
  }
}
