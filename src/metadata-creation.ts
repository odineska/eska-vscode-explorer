import type * as vscode from "vscode";
import { readFile, stat } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { ExplorerError, isRecord, MAX_RESPONSE, projectEnabled, type WirePath } from "./protocol.js";
import { withProjectTreeProgress } from "./view-progress.js";
import { typeChoiceGroup } from "./property-type-group.js";
import { ApplyReview, type ReviewList } from "./apply-review.js";
import { existingSource, hasDirtySource } from "./source.js";
import { message, type MessageKey } from "./messages.js";
import type { MetadataTree, TreeEntry } from "./tree.js";
import type { objectCreationLocation } from "./metadata-objects.js";
import { accumulationRegister, attributePrimitiveOffer, creationRange, creationSchema, creationPlan, creationPreview, enumReference, singleReferenceOffer, characteristicValueReference,
  type Caption, type CreateRequest, type CreateType, type CreationSchema, type CreationPlan, type CreationOption, type CreationKind,
  type NumberQualifiers, type ReferenceCombination, type ReferenceStringCombination, type ReferenceNumberCombination } from "./metadata-creation-protocol.js";

type CreationLocation = ReturnType<typeof objectCreationLocation>;

export function accumulationField(location: CreationLocation): "resource" | "dimension" | "attribute" | undefined {
  if (location?.kind === "collection" && accumulationRegister(location.owner)
    && (location.metadataKind === "resource" || location.metadataKind === "dimension" || location.metadataKind === "attribute")) return location.metadataKind;
}

/** Capability-based routing also supports servers predating defined-type flags. */
export function typedCreationKind(capabilities: { metadataCreation?: boolean; registerFieldDiscovery?: boolean; definedResourceCreation?: boolean; definedDimensionCreation?: boolean; definedRegisterAttributeCreation?: boolean },
  location: CreationLocation): "attribute" | "resource" | "dimension" | undefined {
  if (!capabilities.metadataCreation || !location) return;
  const field = accumulationField(location);
  if (field) return capabilities.registerFieldDiscovery === true ? field : undefined;
  if (capabilities.definedResourceCreation && location.kind === "collection" && location.metadataKind === "resource"
    && /^information-register:[^/]+$/.test(location.owner)) return "resource";
  if (capabilities.definedDimensionCreation && location.kind === "collection" && location.metadataKind === "dimension"
    && /^information-register:[^/]+$/.test(location.owner)) return "dimension";
  const attributes = location.kind === "collection" && location.metadataKind === "attribute";
  if (attributes && capabilities.definedRegisterAttributeCreation && /^information-register:[^/]+$/.test(location.owner)) return "attribute";
  if (attributes && /^(?:catalog|document):[^/]+$/.test(location.owner)) return "attribute";
  if ((attributes || location.kind === "direct") && /^(?:catalog|document):[^/]+\/tabular-section:[^/]+$/.test(location.owner))
    return "attribute";
}

/** Trust the offered schema: direct types use the same wizard; legacy named-only profiles retain the fallback. */
export function creationRoute(schema: CreationSchema, kind: CreationKind): "typed" | "choose" | "regular" | "unsupported" {
  if (kind === "attribute" && accumulationRegister(schema.owner))
    return attributePrimitiveOffer(schema) || singleReferenceOffer(schema, kind, enumReference) ? "typed" : "unsupported";
  if ((kind === "resource" || kind === "dimension") && accumulationRegister(schema.owner)) {
    return schema.writable && schema.kinds.includes(kind) && schema.kindOptions.some(option => option.value === kind)
      && (schema.capabilities.primitiveTypes.length || schema.references.length) ? "typed" : "unsupported";
  }
  if (!schema.writable || !schema.kinds.includes(kind)) return "regular";
  if (!/^information-register:[^/]+$/.test(schema.owner) || schema.capabilities.primitiveTypes.length > 0
    || schema.references.some(choice => choice.kind !== "DefinedType")) return "typed";
  return schema.references.some(choice => choice.kind === "DefinedType") ? "choose" : "regular";
}

/** Keep the default resource request for older information register servers. */
export function creationSchemaParams(owner: string, kind?: CreationKind) {
  if ((kind === "resource" || kind === "dimension" || kind === "attribute") && accumulationRegister(owner)) return { owner, kind };
  return /^information-register:[^/]+$/.test(owner) && (kind === "attribute" || kind === "dimension") ? { owner, kind } : { owner };
}

export function unsupportedCreation(owner: string, kind?: CreationKind): MessageKey {
  if (!accumulationRegister(owner)) return "creationUnsupported";
  if (kind === "attribute") return "creationAttributeUnavailable";
  return kind === "dimension" ? "creationDimensionUnavailable" : "creationResourceUnavailable";
}

function singleType(owner: string, kind: CreationKind | undefined): boolean {
  return /^information-register:[^/]+$/.test(owner) || kind === "resource" || kind === "dimension"
    || kind === "attribute" && accumulationRegister(owner);
}

function groupKinds(group: ReferenceCombination): string[] {
  return "kinds" in group ? group.kinds : [group.kind];
}

function groupReferences(schema: CreationSchema, group: ReferenceCombination) {
  const kinds = groupKinds(group);
  return schema.references.filter(reference => kinds.includes(reference.kind) && !reference.singleOnly);
}

function validCombination(group: ReferenceCombination, kinds: string[]): boolean {
  const required = groupKinds(group);
  return kinds.length >= group.minMembers && kinds.length <= group.maxMembers
    && kinds.every(kind => required.includes(kind)) && required.every(kind => kinds.includes(kind));
}

function combinations(schema: CreationSchema): ReferenceCombination[] {
  const caps = schema.capabilities;
  return [...(caps.sameFamilyReferenceCombinations ?? []), ...(caps.mixedReferenceCombinations ?? [])];
}

function referencePrimitiveTargets(schema: CreationSchema, pair: { kinds: string[] }) {
  return schema.references.filter(ref => !ref.singleOnly && pair.kinds.includes(ref.kind));
}

function validReferenceString(schema: CreationSchema, types: CreateType[]): boolean {
  const pair = schema.capabilities.referenceStringCombination;
  if (!pair || types.length !== 2) return false;
  const reference = types.find(type => type.kind === "reference");
  const string = types.find(type => type.kind === "string");
  return !!reference && !!string && !string.fixed && string.length >= pair.minLength
    && string.length <= pair.maxLength
    && referencePrimitiveTargets(schema, pair).some(ref => ref.object === reference.object);
}

function validReferenceNumber(schema: CreationSchema, types: CreateType[]): boolean {
  const pair = schema.capabilities.referenceNumberCombination;
  if (!pair || types.length !== 2) return false;
  const reference = types.find(type => type.kind === "reference");
  const number = types.find(type => type.kind === "number");
  return !!reference && !!number && number.digits >= pair.minDigits && number.digits <= pair.maxDigits
    && number.fractionDigits <= number.digits && pair.allowedSigns.includes(number.nonNegative)
    && referencePrimitiveTargets(schema, pair).some(ref => ref.object === reference.object);
}

/** Match the wizard's offered choices without substituting new defaults for the draft. */
function draftIssue(schema: CreationSchema, request: CreateRequest): MessageKey | undefined {
  const { capabilities: caps, references } = schema, { limits } = caps, { kind, types } = request;
  if (kind === "attribute" && accumulationRegister(schema.owner)) {
    if (types.length !== 1 || creationRoute(schema, kind) !== "typed") return "creationAttributeUnavailable";
    if (caps.primitiveTypes.length && !caps.primitiveTypes.some(choice => isDeepStrictEqual(types[0], choice.default))) return "creationDraftType";
  }
  if (!schema.kinds.includes(kind) || !schema.kindOptions.some(option => option.value === kind)) return unsupportedCreation(schema.owner, kind);
  if (!schema.writable) return "propertyLocked";
  if (request.name.length > limits.nameUtf16Max) return "creationNameLength";
  if (request.synonyms.some(s => !schema.languages.some(language => language.code === s.language))) return "creationDraftLanguage";
  const referenceString = validReferenceString(schema, types);
  const referenceNumber = validReferenceNumber(schema, types);
  if (types.length > 1 && singleType(request.owner, kind) && !referenceString && !referenceNumber) {
    const kinds = types.map(type => type.kind === "reference"
      ? references.find(ref => ref.object === type.object && !ref.singleOnly)?.kind ?? "" : "");
    if (new Set(types.map(type => type.kind === "reference" ? type.object : "")).size !== types.length
      || !combinations(schema).some(group => validCombination(group, kinds))) return "creationDraftType";
  }
  // Check every reference before offering a retry so a missing target still takes precedence.
  let singleOnly = false;
  for (const type of types) {
    if (type.kind === "reference" || type.kind === "characteristicValue") {
      const reference = references.find(ref => ref.object === type.object && characteristicValueReference(ref) === (type.kind === "characteristicValue"));
      if (!reference) return "creationDraftReference";
      singleOnly ||= reference.singleOnly === true;
      continue;
    }
    if (referenceString && type.kind === "string" || referenceNumber && type.kind === "number") continue;
    if (!caps.primitiveTypes.some(item => item.default.kind === type.kind && (!item.singleOnly || types.length === 1)))
      return "creationDraftType";
    if (type.kind === "date" && !caps.dateFractions.some(item => item.value === type.fractions)) return "creationDraftDate";
    if (type.kind === "string") {
      const { min, max } = creationRange(limits, type.fixed ? "stringFixedLength" : "stringLength");
      if (!caps.allowedLength.some(item => item.value === type.fixed) || type.length < min || type.length > max) return "creationDraftType";
    }
    if (type.kind === "number") {
      const { min, max } = creationRange(limits, "numberDigits");
      if (type.digits < min || type.digits > max || !caps.allowedSign.some(item => item.value === type.nonNegative)
        || caps.numberQualifiers && !caps.numberQualifiers.some(q => q.digits === type.digits
          && q.fractionDigits === type.fractionDigits && q.nonNegative === type.nonNegative)) return "creationDraftType";
    }
  }
  if (singleOnly && types.length > 1) return "creationSingleTypeOnly";
}

/** A sourceChanged from the tree after dispatch can also mean a lost acknowledgement. */
function draftNotice(error: unknown, committing: boolean, owner: string, kind: CreationKind): MessageKey | undefined {
  if (!(error instanceof ExplorerError)) return;
  if (!committing && error.code === "sourceChanged") return "creationDraftConflict";
  if (!committing && error.domain === "creation_dirty_source") return "creationDraftDirty";
  if (error.domain === "unknown_object" && error.details?.objectId === owner) return "creationDraftOwner";
  if (error.code !== "requestFailed") return;
  if (error.domain === "property_conflict" || error.domain === "stale_generation") return "creationDraftConflict";
  if (error.domain === "creation_unsupported_owner") return unsupportedCreation(owner, kind);
  if (error.domain === "creation_invalid" && error.details?.field === "types")
    return error.details.reason === "unknown_reference" ? "creationDraftReference" : "creationDraftType";
}

const SCHEME = "eska-metadata-creation";
type Language = "ru-RU" | "en-US";
type Prompt = { token: vscode.CancellationToken; check(): void; language: Language };

function numberCaption(caps: CreationSchema["capabilities"], value: NumberQualifiers, language: Language): string {
  const sign = caps.allowedSign.find(option => option.value === value.nonNegative);
  if (!sign) throw new ExplorerError("protocolInvalid");
  const labels = caps.fieldCaptions;
  return `${labels.digits![language]} ${value.digits}, ${labels.fractionDigits![language]} ${value.fractionDigits}, ${labels.nonNegative![language]}: ${sign.caption[language]}`;
}

function dateCaption(caps: CreationSchema["capabilities"], type: Extract<CreateType, { kind: "date" }>, language: Language): string {
  const fractions = caps.dateFractions.find(option => option.value === type.fractions);
  if (!fractions) throw new ExplorerError("protocolInvalid");
  return `${caps.fieldCaptions.fractions![language]}: ${fractions.caption[language]}`;
}

/** The native wizard owns temporary views only; Rust owns validation, identities and source writes. */
export class MetadataCreation implements vscode.Disposable {
  private readonly documents = new Map<string, string>();
  private readonly review: ApplyReview;
  private readonly provider: vscode.Disposable;
  private active: vscode.CancellationTokenSource | undefined;
  private serial = 0;
  private disposed = false;

  constructor(private readonly api: typeof vscode, private readonly readOnly: (document: vscode.TextDocument) => boolean) {
    this.review = new ApplyReview(api);
    this.provider = api.workspace.registerTextDocumentContentProvider(SCHEME, {
      provideTextDocumentContent: uri => {
        const text = this.documents.get(uri.toString());
        if (text === undefined) throw new ExplorerError("sourceMissing");
        return text;
      },
    });
  }

  /** A replaced backend cancels pending inputs before they can publish into a different project. */
  stale(): void { this.active?.cancel(); this.review.dispose(); }
  dispose(): void { this.disposed = true; this.stale(); this.provider.dispose(); this.documents.clear(); }

  async run(tree: MetadataTree, entry: TreeEntry, current: () => MetadataTree | undefined, language: Language, initialKind?: CreationKind, offered?: CreationSchema): Promise<string | undefined> {
    if (this.disposed || !this.api.workspace.isTrusted || entry.node.id.kind !== "object") return;
    if (this.active) { void this.api.window.showInformationMessage(message(language, "creationBusy")); return; }
    const owner = entry.node.id.objectId, project = entry.project;
    const identity = () => JSON.stringify([tree.session.sessionId, project.info.projectId, project.info.root,
      project.info.scope, project.info.rootPath, project.info.sourcePath]);
    const original = identity();
    const scope = new this.api.CancellationTokenSource(), controller = new AbortController();
    this.active = scope;
    scope.token.onCancellationRequested(() => controller.abort());
    const prompt: Prompt = { token: scope.token, language, check: () => {
      if (this.disposed || scope.token.isCancellationRequested || tree !== current() || !tree.projects.includes(project)
        || !projectEnabled(project.info) || project.info.requiresReopen || identity() !== original) throw new ExplorerError("cancelled");
      if (!this.api.workspace.isTrusted) throw new ExplorerError("untrusted");
    } };
    const rpc = (method: string, params: Record<string, unknown>) => withProjectTreeProgress(this.api.window, () => {
      prompt.check();
      return tree.request(project, method, params, controller.signal);
    });
    const load = async (kind?: CreationKind) =>
      creationSchema(await rpc("metadata/creationSchema", creationSchemaParams(owner, kind)), owner);
    const cancel = message(language, "projectActionCancel");
    let committing = false;
    try {
      let schema = offered ?? await load(initialKind);
      prompt.check();
      if (schema.owner !== owner) throw new ExplorerError("protocolInvalid");
      // Only explicit discovery from the field collection can open an accumulation attribute.
      if (!initialKind && accumulationRegister(owner) && schema.kinds.includes("attribute")) {
        void this.api.window.showErrorMessage(message(language, "creationAttributeUnavailable"));
        return;
      }
      if (initialKind && creationRoute(schema, initialKind) === "unsupported") {
        void this.api.window.showErrorMessage(message(language, unsupportedCreation(owner, initialKind)));
        return;
      }
      if (initialKind && !schema.kinds.includes(initialKind)) throw new ExplorerError("protocolInvalid");
      if (!schema.writable) throw new ExplorerError("requestFailed", "property_read_only");
      const draft = await this.gather(initialKind ? { ...schema, kinds: [initialKind] } : schema, prompt);
      if (draft.kind === "attribute" && accumulationRegister(owner) && draftIssue(schema, draft))
        throw new ExplorerError("protocolInvalid");
      let review = this.describe(entry, schema, draft, language);
      const showDraft = (issue: MessageKey) => {
        const notice = message(language, issue, String(schema.capabilities.limits.nameUtf16Max));
        const action = issue === "creationDraftConflict" || issue === "creationDraftDirty" ? message(language, "creationRecheck") : null;
        return this.review.show(review.title, notice + "\n\n" + review.draftDetail, action, cancel, undefined, undefined, review.list);
      };
      for (let recheck = false; ; recheck = true) {
        committing = false;
        try {
          prompt.check();
          if (recheck) {
            schema = await load(draft.kind);
            prompt.check();
            const issue = draftIssue(schema, draft);
            if (issue === "creationSingleTypeOnly") {
              draft.types = await this.types({ ...schema, kinds: [draft.kind] }, prompt, true);
            } else if (issue) { await showDraft(issue); return; }
            review = this.describe(entry, schema, draft, language);
          }
          const request = { ...draft, snapshot: schema.snapshot };
          const plan = creationPlan(await rpc("metadata/previewCreate", { request }));
          prompt.check();
          if (!isDeepStrictEqual(plan.prepared.request, request)) throw new ExplorerError("protocolInvalid");
          const preview = await this.checkedPreview(project.info.sourcePath, plan);
          prompt.check();
          const detail = recheck ? message(language, "creationDraftReady") + "\n\n" + review.detail : review.detail;
          if (!await this.confirm(review.title, detail, preview, language, review.list)) return;
          prompt.check();
          const result = await withProjectTreeProgress(this.api.window, async () => {
            prompt.check();
            await this.checkedPreview(project.info.sourcePath, plan);
            prompt.check();
            committing = true;
            return tree.request(project, "metadata/create", { prepared: plan.prepared }, controller.signal);
          });
          if (!isRecord(result) || result.changed !== true || result.objectId !== plan.objectId
            || result.uuid !== plan.prepared.identity.uuid || result.snapshot !== plan.prepared.expectedOutputSnapshot) throw new ExplorerError("protocolInvalid");
          prompt.check();
          void this.api.window.showInformationMessage(message(language, "creationCreated", request.name));
          return plan.objectId;
        } catch (error) {
          const notice = draftNotice(error, committing, owner, draft.kind);
          if (!notice) throw error;
          prompt.check();
          if (!await showDraft(notice)) return;
        }
      }
    } catch (error) {
      if (error instanceof ExplorerError && ["cancelled", "obsolete"].includes(error.code)) return;
      if (!this.disposed && !scope.token.isCancellationRequested && tree === current())
        void this.api.window.showErrorMessage(message(language, this.failure(error, committing, owner, initialKind)));
      return;
    } finally {
      if (this.active === scope) this.active = undefined;
      scope.dispose();
    }
  }

  private describe(entry: TreeEntry, schema: CreationSchema, request: CreateRequest, language: Language) {
    const ownerLabel = entry.node.label.kind === "name" ? entry.node.label.text : entry.node.label.translations[language];
    const kind = schema.kindOptions.find(option => option.value === request.kind)?.caption[language];
    const title = kind ? `${kind}: ${request.name}` : request.name;
    const labels = schema.capabilities.fieldCaptions;
    const referenceLabels = request.types.length > 16 ? new Map<string, string>() : undefined;
    if (referenceLabels) for (const reference of schema.references) {
      if (!referenceLabels.has(reference.object)) referenceLabels.set(reference.object, reference.caption[language]);
    }
    const types = request.types.map(type => {
      const name = type.kind === "reference" || type.kind === "characteristicValue"
        ? (referenceLabels ? referenceLabels.get(type.object) : schema.references.find(item => item.object === type.object && characteristicValueReference(item) === (type.kind === "characteristicValue"))?.caption[language])
        : schema.capabilities.primitiveTypes.find(item => item.default.kind === type.kind)?.caption[language];
      if (!name) throw new ExplorerError("protocolInvalid");
      if (type.kind === "number") return `${name} (${numberCaption(schema.capabilities, type, language)})`;
      if (type.kind === "date") return `${name} (${dateCaption(schema.capabilities, type, language)})`;
      if (type.kind !== "string") return name;
      const mode = schema.capabilities.allowedLength.find(option => option.value === type.fixed);
      if (!mode) throw new ExplorerError("protocolInvalid");
      return `${name} (${mode.caption[language]}, ${labels.length![language]} ${type.length})`;
    });
    const owner = message(language, "creationOwner", ownerLabel);
    const list = types.length > 16 ? { label: message(language, "creationSelectedTypes", String(types.length)), items: types } : undefined;
    const fields = [
      types.length && !list && `${labels.type![language]}: ${types.join(", ")}`,
      ...request.synonyms.map(value => `${labels.synonym![language]} (${value.language}): ${value.content}`),
      request.comment && `${labels.comment![language]}: ${request.comment}`,
    ].filter(Boolean);
    return {
      title,
      list,
      detail: [owner, message(language, "creationReviewNotice"), ...fields].join("\n"),
      draftDetail: [owner, ...fields].join("\n"),
    };
  }

  private async confirm(title: string, detail: string, preview: { before: string; after: string }, language: Language, list?: ReviewList): Promise<boolean> {
    const key = ++this.serial, opening: Thenable<unknown>[] = [];
    const before = this.api.Uri.from({ scheme: SCHEME, path: `/${key}/before.xml` });
    const after = this.api.Uri.from({ scheme: SCHEME, path: `/${key}/after.xml` });
    this.documents.set(before.toString(), preview.before); this.documents.set(after.toString(), preview.after);
    try {
      return await this.review.show(title, detail, message(language, "creationApply"), message(language, "projectActionCancel"), undefined, {
        title: message(language, "creationReviewTitle"), label: message(language, "creationCompareXml"),
        open: () => { opening.push(this.api.commands.executeCommand("vscode.diff", before, after, title, { preview: true }).then(undefined, () => undefined)); },
      }, list);
    } finally {
      await Promise.all(opening);
      await this.closeReview([before, after]);
    }
  }

  private async gather(schema: CreationSchema, prompt: Prompt): Promise<CreateRequest> {
    const caps = schema.capabilities, label = (key: string): string => this.caption(caps.fieldCaptions[key]!, prompt.language);
    const selected = schema.kinds.length === 1 ? schema.kinds[0]!
      : await this.option(schema.kindOptions.filter(option => schema.kinds.includes(option.value)), message(prompt.language, "creationKind"), prompt);
    const name = await this.input(label("name"), "", prompt, value => !value.trim() || value.length > caps.limits.nameUtf16Max
      ? message(prompt.language, "creationNameLength", String(caps.limits.nameUtf16Max)) : undefined);
    const types = selected !== "table-part" ? await this.types(schema, prompt) : [];
    const synonyms: { language: string; content: string }[] = [];
    if (schema.languages.length) {
      const preferred = schema.languages.find(value => value.code === prompt.language.split("-")[0]) ?? schema.languages[0]!;
      const content = await this.input(schema.languages.length === 1 ? label("synonym") : `${label("synonym")} (${preferred.code})`, "", prompt);
      if (content) synonyms.push({ language: preferred.code, content });
    }
    const comment = await this.input(label("comment"), "", prompt);
    return { owner: schema.owner, snapshot: schema.snapshot, kind: selected, name, synonyms, comment, types };
  }

  private async types(schema: CreationSchema, prompt: Prompt, retry = false): Promise<CreateType[]> {
    const caps = schema.capabilities;
    type Item = vscode.QuickPickItem & ({ value: CreateType; singleOnly?: boolean } | { group: ReferenceCombination } | { stringPair: ReferenceStringCombination } | { numberPair: ReferenceNumberCombination });
    type Row = Item | { kind: vscode.QuickPickItemKind.Separator; label: string };
    const accumulation = accumulationRegister(schema.owner);
    const attribute = accumulation && schema.kinds[0] === "attribute";
    const grouped = attribute || accumulation && schema.kinds[0] === "dimension";
    const items: Row[] = caps.primitiveTypes.map(value => ({
      label: this.caption(value.caption, prompt.language), value: value.default,
      ...(value.singleOnly ? { singleOnly: true } : {}),
      ...(attribute && value.default.kind === "date" ? { description: dateCaption(caps, value.default, prompt.language) } : {}),
      ...(attribute && value.default.kind === "number" ? { description: numberCaption(caps, value.default, prompt.language) } : {}),
    }));
    for (const group of combinations(schema)) {
      const refs = groupReferences(schema, group);
      const count = refs.length;
      if (count >= group.minMembers && groupKinds(group).every(kind => refs.some(ref => ref.kind === kind))) items.push({
        label: message(prompt.language, "creationCompositeReference", this.caption(group.caption, prompt.language)),
        description: `(${count})`, group,
      });
    }
    const pair = caps.referenceStringCombination;
    if (pair) {
      const count = referencePrimitiveTargets(schema, pair).length;
      if (count) items.push({ label: message(prompt.language, "creationCompositeReference", this.caption(pair.caption, prompt.language)),
        description: `(${count})`, stringPair: pair });
    }
    const numberPair = caps.referenceNumberCombination;
    if (numberPair) {
      const count = referencePrimitiveTargets(schema, numberPair).length;
      if (count) items.push({ label: message(prompt.language, "creationCompositeReference", this.caption(numberPair.caption, prompt.language)),
        description: `(${count})`, numberPair });
    }
    let previous: string | undefined;
    for (const ref of schema.references) {
      const family = grouped && typeof ref.key?.name === "string"
        ? typeChoiceGroup(ref.kind, ref.key.name, prompt.language) : undefined;
      if (family && family.id !== previous) items.push({ kind: this.api.QuickPickItemKind.Separator, label: family.label });
      previous = family?.id;
      items.push(this.referenceItem(ref, prompt));
    }
    const single = singleType(schema.owner, schema.kinds[0]);
    let picked: Item[];
    for (;; retry = true) {
      if (retry) void this.api.window.showWarningMessage(message(prompt.language, "creationSingleTypeOnly"));
      const pick: Row | Row[] | undefined = await this.api.window.showQuickPick<Row>(items, {
        title: this.caption(caps.fieldCaptions.type!, prompt.language),
        placeHolder: single ? "" : message(prompt.language, "creationTypes"),
        canPickMany: !single, ignoreFocusOut: true, matchOnDescription: true,
      }, prompt.token);
      prompt.check();
      picked = (Array.isArray(pick) ? pick : pick ? [pick] : []).filter((row): row is Item => "value" in row || "group" in row || "stringPair" in row || "numberPair" in row);
      if (!picked.length) throw new ExplorerError("cancelled");
      // Each accepted attribute row includes all its fixed qualifiers.
      if (attribute) {
        const [item] = picked;
        if (picked.length !== 1 || !item || !("value" in item)) throw new ExplorerError("protocolInvalid");
        return [{ ...item.value }];
      }
      if (picked.length === 1 || !picked.some(item => "value" in item && item.singleOnly)) break;
    }
    const result: CreateType[] = [];
    for (const selected of picked) {
      if ("group" in selected) return this.compositeReferences(schema, selected.group, prompt);
      if ("stringPair" in selected) return this.referenceString(schema, selected.stringPair, prompt);
      if ("numberPair" in selected) return this.referenceNumber(schema, selected.numberPair, prompt);
      const type = { ...selected.value };
      const label = (key: string): string => `${selected.label}: ${this.caption(caps.fieldCaptions[key]!, prompt.language)}`;
      if (type.kind === "string") {
        const onlyMode = caps.allowedLength.length === 1 ? caps.allowedLength[0] : undefined;
        type.fixed = onlyMode?.value ?? await this.option(caps.allowedLength, label("fixed"), prompt, type.fixed);
        const title = onlyMode ? `${label("length")} (${onlyMode.caption[prompt.language]})` : label("length");
        const { min, max } = creationRange(caps.limits, type.fixed ? "stringFixedLength" : "stringLength");
        type.length = await this.number(title, type.fixed ? Math.max(type.length, min) : type.length, min, max, prompt);
      } else if (type.kind === "number" && caps.numberQualifiers) {
        // Exact choices are indivisible. The server puts its default first.
        const choices = caps.numberQualifiers.map(value => ({ label: numberCaption(caps, value, prompt.language), value }));
        const choice = choices.length === 1 ? choices[0] : await this.api.window.showQuickPick(choices,
          { title: selected.label, ignoreFocusOut: true }, prompt.token);
        prompt.check();
        if (!choice) throw new ExplorerError("cancelled");
        const { digits, fractionDigits, nonNegative } = choice.value;
        result.push({ kind: "number", digits, fractionDigits, nonNegative });
        continue;
      } else if (type.kind === "number") {
        const { min, max } = creationRange(caps.limits, "numberDigits");
        type.digits = await this.number(label("digits"), type.digits, min, max, prompt);
        type.fractionDigits = await this.number(label("fractionDigits"), Math.min(type.fractionDigits, type.digits), 0, type.digits, prompt);
        type.nonNegative = await this.option(caps.allowedSign, label("nonNegative"), prompt, type.nonNegative);
      } else if (type.kind === "date") type.fractions = await this.option(caps.dateFractions, label("fractions"), prompt, type.fractions);
      result.push(type);
    }
    return result;
  }

  private referenceItem(value: CreationSchema["references"][number], prompt: Prompt) {
    const label = this.caption(value.caption, prompt.language);
    return { label, ...(value.singleOnly ? { singleOnly: true } : {}),
      ...(value.kind === "DefinedType" || label.endsWith(value.name) ? {} : { description: value.name }),
      value: { kind: characteristicValueReference(value) ? "characteristicValue" : "reference", object: value.object } as CreateType };
  }

  private async pickPrimitiveReference(schema: CreationSchema, pair: { kinds: string[] }, title: string, prompt: Prompt): Promise<CreateType> {
    const items = referencePrimitiveTargets(schema, pair).map(ref => this.referenceItem(ref, prompt));
    const picked = await this.api.window.showQuickPick(items, { title, ignoreFocusOut: true, matchOnDescription: true }, prompt.token);
    prompt.check();
    if (!picked) throw new ExplorerError("cancelled");
    return picked.value;
  }

  private async referenceString(schema: CreationSchema, pair: ReferenceStringCombination, prompt: Prompt): Promise<CreateType[]> {
    const title = message(prompt.language, "creationCompositeReference", this.caption(pair.caption, prompt.language));
    const reference = await this.pickPrimitiveReference(schema, pair, title, prompt);
    const length = await this.number(`${title}: ${this.caption(schema.capabilities.fieldCaptions.length!, prompt.language)}`,
      pair.defaultLength, pair.minLength, pair.maxLength, prompt);
    return [reference, { kind: "string", length, fixed: false }];
  }

  private async referenceNumber(schema: CreationSchema, pair: ReferenceNumberCombination, prompt: Prompt): Promise<CreateType[]> {
    const title = message(prompt.language, "creationCompositeReference", this.caption(pair.caption, prompt.language));
    const reference = await this.pickPrimitiveReference(schema, pair, title, prompt);
    const label = (key: string) => `${title}: ${this.caption(schema.capabilities.fieldCaptions[key]!, prompt.language)}`;
    const digits = await this.number(label("digits"), pair.default.digits, pair.minDigits, pair.maxDigits, prompt);
    const fractionDigits = await this.number(label("fractionDigits"), Math.min(pair.default.fractionDigits, digits), 0, digits, prompt);
    const signs = schema.capabilities.allowedSign.filter(option => pair.allowedSigns.includes(option.value));
    const nonNegative = signs.length === 1 ? signs[0]!.value
      : await this.option(signs, label("nonNegative"), prompt, pair.default.nonNegative);
    return [reference, { kind: "number", digits, fractionDigits, nonNegative }];
  }

  private async compositeReferences(schema: CreationSchema, group: ReferenceCombination, prompt: Prompt): Promise<CreateType[]> {
    const title = message(prompt.language, "creationCompositeReference", this.caption(group.caption, prompt.language));
    const range = message(prompt.language, "creationCompositeRange", String(group.minMembers), String(group.maxMembers));
    const mixed = "kinds" in group;
    const hint = mixed ? message(prompt.language, "creationMixedReferenceRange", range) : range;
    const items = groupReferences(schema, group)
      .map(reference => ({ ...(mixed ? this.referenceItem(reference, prompt) : { label: reference.name,
        value: { kind: "reference", object: reference.object } as CreateType }),
        family: reference.kind, picked: false }));
    for (;;) {
      const picked = await this.api.window.showQuickPick(items, { title, placeHolder: hint,
        canPickMany: true, ignoreFocusOut: true, matchOnDescription: true }, prompt.token);
      prompt.check();
      if (!picked) throw new ExplorerError("cancelled");
      if (validCombination(group, picked.map(item => item.family))) return picked.map(item => item.value);
      const selected = new Set(picked.map(item => item.value));
      for (const item of items) item.picked = selected.has(item.value);
      void this.api.window.showWarningMessage(hint);
    }
  }

  private caption(value: Caption, language: Language): string { return value[language]; }

  private async option<T>(options: CreationOption<T>[], title: string, prompt: Prompt, initial?: T): Promise<T> {
    const values = [...options].sort((a, b) => Number(b.value === initial) - Number(a.value === initial)).map(value => ({ label: this.caption(value.caption, prompt.language), value: value.value, picked: value.value === initial }));
    const selected = await this.api.window.showQuickPick(values, { title, ignoreFocusOut: true }, prompt.token);
    prompt.check();
    if (!selected) throw new ExplorerError("cancelled");
    return selected.value;
  }

  private async input(title: string, value: string, prompt: Prompt, validateInput?: (value: string) => string | undefined): Promise<string> {
    const result = await this.api.window.showInputBox({ title, value, ignoreFocusOut: true, ...(validateInput ? { validateInput } : {}) }, prompt.token);
    prompt.check();
    if (result === undefined) throw new ExplorerError("cancelled");
    return result;
  }

  private async number(title: string, value: number, min: number, max: number, prompt: Prompt): Promise<number> {
    const result = await this.input(title, String(value), prompt, text => !/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))
      || Number(text) < min || Number(text) > max ? message(prompt.language, "creationNumberRange", String(min), String(max)) : undefined);
    return Number(result);
  }

  /** Unsaved buffers and native readonly rules are rechecked immediately before the write. */
  private async checkedPreview(root: WirePath, plan: CreationPlan): Promise<{ before: string; after: string }> {
    const path = await existingSource(root, plan.source);
    if ((await stat(path)).size > MAX_RESPONSE) throw new ExplorerError("resourceLimit");
    const preview = creationPreview(await readFile(path), plan);
    const document = await this.api.workspace.openTextDocument(this.api.Uri.file(path));
    // VS Code normalizes mixed line endings in clean buffers; the byte snapshot above owns disk identity.
    if (document.isDirty || await hasDirtySource([path], this.api.workspace.textDocuments))
      throw new ExplorerError("requestFailed", "creation_dirty_source");
    if (this.readOnly(document)) throw new ExplorerError("requestFailed", "property_read_only");
    return preview;
  }

  private async closeReview(uris: vscode.Uri[]): Promise<void> {
    const owned = new Set(uris.map(uri => uri.toString()));
    const tabs = this.api.window.tabGroups.all.flatMap(group => group.tabs).filter(tab => tab.input instanceof this.api.TabInputTextDiff
      && owned.has(tab.input.original.toString()) && owned.has(tab.input.modified.toString()));
    try { if (tabs.length && !await this.api.window.tabGroups.close(tabs, true)) return; }
    catch { return; } // Keep snapshots readable if VS Code could not close the owned tab.
    for (const uri of owned) this.documents.delete(uri);
  }

  private failure(error: unknown, committing: boolean, owner: string, kind?: CreationKind): MessageKey {
    if (!(error instanceof ExplorerError)) return committing ? "creationWriteUnknown" : "requestFailed";
    switch (error.domain) {
      case "creation_collision": return "creationCollision";
      case "creation_unsupported_owner": return unsupportedCreation(owner, kind);
      case "creation_invalid_name": return "creationInvalidName";
      case "creation_invalid": case "property_invalid": return "propertyInvalid";
      case "creation_committed_refresh_required": return "creationCommitted";
      case "property_conflict": case "stale_generation": return "creationSourceChanged";
      case "property_read_only": return "propertyLocked";
      case "property_edit_busy": return "propertyBusy";
      case "property_recovery_required": return "propertyRecovery";
      default: return committing ? "creationWriteUnknown" : error.code === "sourceChanged" ? "creationSourceChanged" : error.code;
    }
  }
}
