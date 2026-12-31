import { createHash } from "node:crypto";
import { ExplorerError, isRecord, isWirePath, MAX_RESPONSE, type WirePath } from "./protocol.js";

export type CreationKind = "attribute" | "table-part" | "resource" | "dimension";
export type Caption = Record<"ru-RU" | "en-US", string>;
export interface CreationOption<T> { value: T; caption: Caption }
export interface NumberQualifiers { digits: number; fractionDigits: number; nonNegative: boolean }
export type CreateType = { kind: "string"; length: number; fixed: boolean }
  | ({ kind: "number" } & NumberQualifiers)
  | { kind: "boolean" } | { kind: "uuid" } | { kind: "valueStorage" } | { kind: "date"; fractions: "date" | "time" | "dateTime" }
  | { kind: "reference"; object: string } | { kind: "characteristicValue"; object: string };
export interface CreateRequest {
  owner: string; snapshot: string; kind: CreationKind; name: string;
  synonyms: { language: string; content: string }[]; comment: string; types: CreateType[];
}
export interface PreparedCreate {
  request: CreateRequest;
  identity: { uuid: string; table?: { typeId: string; valueId: string }; row?: { typeId: string; valueId: string } };
  expectedOutputSnapshot: string;
  definedTypeSnapshot?: string;
}
export interface SameFamilyReferenceCombination {
  kind: string; minMembers: number; maxMembers: number; caption: Caption;
}
export interface MixedReferenceCombination {
  kinds: string[]; minMembers: number; maxMembers: number; caption: Caption;
}
export type ReferenceCombination = SameFamilyReferenceCombination | MixedReferenceCombination;
export interface ReferenceNumberCombination {
  kinds: string[]; minDigits: number; maxDigits: number; allowedSigns: boolean[]; default: NumberQualifiers; caption: Caption;
}
export interface ReferenceStringCombination {
  kinds: string[]; minLength: number; maxLength: number; defaultLength: number; caption: Caption;
}
interface CreationReference {
  object: string; kind: string; name: string; caption: Caption; key?: { name?: string; namespace?: string };
  singleOnly?: boolean;
}
export interface CreationSchema {
  owner: string; snapshot: string; writable: boolean; kinds: CreationKind[];
  kindOptions: CreationOption<CreationKind>[];
  capabilities: {
    limits: { nameUtf16Max: number; stringLengthMin?: number; stringLengthMax?: number; stringFixedLengthMin?: number; stringFixedLengthMax?: number; numberDigitsMin?: number; numberDigitsMax?: number };
    primitiveTypes: { key: unknown; default: CreateType; caption: Caption; singleOnly?: boolean }[];
    sameFamilyReferenceCombinations?: SameFamilyReferenceCombination[];
    mixedReferenceCombinations?: MixedReferenceCombination[];
    referenceStringCombination?: ReferenceStringCombination;
    referenceNumberCombination?: ReferenceNumberCombination;
    fieldCaptions: Record<string, Caption>;
    dateFractions: CreationOption<"date" | "time" | "dateTime">[];
    allowedLength: CreationOption<boolean>[]; allowedSign: CreationOption<boolean>[];
    numberQualifiers?: NumberQualifiers[];
  };
  references: CreationReference[];
  requestSchemas?: { add?: unknown };
  languages: { object: string; code: string; name: string }[];
}
export interface CreationPlan {
  schemaVersion: 1; valid: true; changed: true; objectId: string; source: WirePath;
  snapshot: string; prepared: PreparedCreate;
  changes: { range: { start: number; end: number }; replacement: string }[];
}

function invalid(): never { throw new ExplorerError("protocolInvalid"); }
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const kind = (value: unknown): value is CreationKind => value === "attribute" || value === "table-part" || value === "resource" || value === "dimension";
const caption = (value: unknown): value is Caption => isRecord(value) && text(value["ru-RU"]) && text(value["en-US"]);
const dateFractions = (value: unknown): boolean => typeof value === "string" && ["date", "time", "dateTime"].includes(value);
const boolean = (value: unknown): boolean => typeof value === "boolean";
const numberQualifiers = (value: unknown): value is NumberQualifiers => isRecord(value)
  && integer(value.digits) && integer(value.fractionDigits) && boolean(value.nonNegative);

/** Optional capabilities leave existing backend connections fully usable. */
export function creationCapability(hello: unknown): boolean {
  if (!isRecord(hello) || !isRecord(hello.capabilities)) return false;
  const value = hello.capabilities.metadataCreation;
  if (value === undefined) return false;
  if (!isRecord(hello.apiVersion) || hello.apiVersion.major !== 1 || !integer(hello.apiVersion.minor) || hello.apiVersion.minor < 48
    || !isRecord(value) || value.schemaVersion !== 1 || typeof value.enabled !== "boolean" || value.preparedPlans !== true) invalid();
  return value.enabled;
}

/** The adapter checks wire shapes; admissible owners, names and type domains belong to Rust. */
export function createType(value: unknown): value is CreateType {
  if (!isRecord(value)) return false;
  switch (value.kind) {
    case "string": return integer(value.length) && boolean(value.fixed);
    case "number": return numberQualifiers(value);
    case "boolean": case "uuid": case "valueStorage": return true;
    case "date": return dateFractions(value.fractions);
    case "reference": case "characteristicValue": return text(value.object);
    default: return false;
  }
}

function options(value: unknown, valid: (input: unknown) => boolean, required = true): boolean {
  return Array.isArray(value) && (!required || value.length > 0) && value.length < 128
    && value.every(option => isRecord(option) && valid(option.value) && caption(option.caption));
}

export function accumulationRegister(owner: string): boolean {
  return /^accumulation-register:[^/]+$/.test(owner);
}

function requiredProperties(schema: unknown, ...keys: string[]) {
  if (!isRecord(schema) || schema.type !== "object" || !isRecord(schema.properties)) return;
  const required = schema.required;
  if (Array.isArray(required) && keys.every(key => required.includes(key))) return schema.properties;
}

/** Only the EnumRef wire representation is supported here. The picker sends the original ID. */
export function enumReference(ref: CreationReference): boolean {
  return ref.kind === "Enum" && ref.object === `enum:${ref.name}`
    && ref.key?.name === `EnumRef.${ref.name}` && ref.key.namespace === "http://v8.1c.ru/8.1/data/enterprise/current-config";
}

/** Characteristic is the chart's value domain; its wire type cannot alias a reference. */
export function characteristicValueReference(ref: CreationReference): boolean {
  return ref.kind === "ChartOfCharacteristicTypes" && ref.object === `chart-of-characteristic-types:${ref.name}`
    && ref.key?.name === `Characteristic.${ref.name}`
    && ref.key.namespace === "http://v8.1c.ru/8.1/data/enterprise/current-config" && ref.singleOnly === true;
}

/** Bind a single type to this explicit field, owner and snapshot before inspecting its shape. */
function singleTypeItem(schema: CreationSchema, kind: CreationKind): unknown {
  if (!schema.writable || schema.kinds.length !== 1 || schema.kinds[0] !== kind
    || schema.kindOptions.length !== 1 || schema.kindOptions[0]?.value !== kind
    || schema.capabilities.sameFamilyReferenceCombinations?.length
    || schema.capabilities.mixedReferenceCombinations?.length
    || schema.capabilities.referenceStringCombination
    || schema.capabilities.referenceNumberCombination) return;

  const add = requiredProperties(schema.requestSchemas?.add, "schemaVersion", "request");
  if (!add || !isRecord(add.schemaVersion) || add.schemaVersion.const !== 1) return;
  const request = requiredProperties(add.request, "owner", "snapshot", "kind", "types");
  if (!request || !isRecord(request.owner) || request.owner.const !== schema.owner
    || !isRecord(request.snapshot) || request.snapshot.const !== schema.snapshot
    || !isRecord(request.kind) || request.kind.const !== kind) return;
  const types = request.types;
  if (isRecord(types) && types.type === "array" && types.minItems === 1 && types.maxItems === 1) return types.items;
}

/** Each row must be a complete, closed alternative for the one type the picker submits. */
export function attributePrimitiveOffer(schema: CreationSchema): boolean {
  const { primitiveTypes, dateFractions, numberQualifiers, allowedSign } = schema.capabilities;
  if (schema.references.length || !primitiveTypes.length) return false;
  const item = singleTypeItem(schema, "attribute");
  if (!isRecord(item)) return false;
  // A oneOf wrapper cannot also constrain the submitted object independently.
  if (item.oneOf !== undefined && Object.keys(item).length !== 1) return false;
  const alternatives: unknown = item.oneOf === undefined ? [item] : item.oneOf;
  const kinds = new Set(primitiveTypes.map(choice => choice.default.kind));
  if (!Array.isArray(alternatives) || alternatives.length !== primitiveTypes.length || kinds.size !== primitiveTypes.length
    || dateFractions.length !== (kinds.has("date") ? 1 : 0)) return false;

  return primitiveTypes.every(({ key, default: type }) => {
    if (!isRecord(key) || key.namespace !== "http://www.w3.org/2001/XMLSchema") return false;
    const keys = Object.keys(type);
    if (type.kind === "boolean") {
      if (key.name !== "boolean" || keys.length !== 1) return false;
    } else if (type.kind === "number") {
      // creationSchema already matched the first profile to the default. The row must be the only profile.
      if (key.name !== "decimal" || keys.length !== 4 || numberQualifiers?.length !== 1 || allowedSign.length !== 1) return false;
    } else if (type.kind !== "date" || key.name !== "dateTime" || type.fractions !== "date"
      || dateFractions[0]?.value !== type.fractions || keys.length !== 2) return false;

    return alternatives.some(variant => {
      if (!isRecord(variant) || variant.oneOf !== undefined || variant.additionalProperties !== false
        || !Array.isArray(variant.required) || variant.required.length !== keys.length) return false;
      const fields = requiredProperties(variant, ...keys);
      return !!fields && Object.keys(fields).length === keys.length
        && Object.entries(type).every(([name, value]) => isRecord(fields[name]) && fields[name].const === value);
    });
  });
}

/** Match the explicit add contract to the choices a single-reference picker can submit. */
export function singleReferenceOffer(schema: CreationSchema, kind: CreationKind, supported: (ref: CreationReference) => boolean): boolean {
  const { capabilities, references } = schema;
  if (capabilities.primitiveTypes.length || !references.length) return false;
  const item = requiredProperties(singleTypeItem(schema, kind), "kind", "object");
  if (!item || !isRecord(item.kind) || item.kind.const !== "reference" || !isRecord(item.object)
    || !Array.isArray(item.object.enum) || item.object.enum.length !== references.length) return false;

  // The enum constrains IDs, while the picker follows the display order of references.
  const ids = new Set<unknown>(item.object.enum);
  return references.every(ref => supported(ref) && ids.delete(ref.object));
}

/** Only offered primitives have ranges in a compact schema. Never invent missing limits. */
export function creationRange(limits: Record<string, unknown>, key: "stringLength" | "stringFixedLength" | "numberDigits") {
  const min = limits[key + "Min"], max = limits[key + "Max"];
  // An exact unlimited variable string is represented as 0..0. Fixed
  // strings and numeric precision still require a positive upper bound.
  if (!integer(min) || !integer(max) || (key !== "stringLength" && !max) || min > max) invalid();
  return { min, max };
}

export function creationSchema(value: unknown, owner: string): CreationSchema {
  if (!isRecord(value) || value.schemaVersion !== 1 || value.owner !== owner || !hash(value.snapshot)
    || typeof value.writable !== "boolean" || !Array.isArray(value.kinds) || !value.kinds.every(kind)
    || !options(value.kindOptions, kind) || !isRecord(value.capabilities)) invalid();
  const caps = value.capabilities;
  const { limits, primitiveTypes, fieldCaptions } = caps;
  if (!isRecord(limits) || !integer(limits.nameUtf16Max) || !limits.nameUtf16Max || !isRecord(fieldCaptions)
    || !Array.isArray(primitiveTypes) || primitiveTypes.length > 64
    || !primitiveTypes.every(choice => isRecord(choice) && createType(choice.default) && caption(choice.caption) && (choice.singleOnly === undefined || boolean(choice.singleOnly)))) invalid();
  // The compact register schema omits settings for types it does not offer.
  const compact = accumulationRegister(owner);
  const needs = (type: CreateType["kind"]) => !compact || primitiveTypes.some(choice => choice.default.kind === type);
  const fields = (...names: string[]) => names.every(name => caption(fieldCaptions[name]));
  if (needs("string")) {
    creationRange(limits, "stringLength");
    creationRange(limits, "stringFixedLength");
    if (!fields("length", "fixed")) invalid();
  }
  if (needs("number")) {
    creationRange(limits, "numberDigits");
    if (!fields("digits", "fractionDigits", "nonNegative") || compact && caps.numberQualifiers === undefined) invalid();
  }
  if (!fields("name", "synonym", "comment", "type")
    || needs("date") && !fields("fractions")
    || !options(caps.dateFractions, dateFractions, needs("date")) || !options(caps.allowedLength, boolean, needs("string"))
    || !options(caps.allowedSign, boolean, needs("number"))
    || !Array.isArray(value.references) || !value.references.every(reference => isRecord(reference) && text(reference.object)
      && text(reference.kind) && text(reference.name) && caption(reference.caption)
      && (reference.singleOnly === undefined || boolean(reference.singleOnly))
      && (!isRecord(reference.key) || typeof reference.key.name !== "string" || !reference.key.name.startsWith("Characteristic.")
        || characteristicValueReference(reference as unknown as CreationReference)))
    || !Array.isArray(value.languages) || !value.languages.every(language => isRecord(language) && text(language.object) && text(language.code) && text(language.name))) invalid();
  const groups = caps.sameFamilyReferenceCombinations;
  const offeredKinds = value.kinds;
  if (groups !== undefined && (!Array.isArray(groups) || groups.length > 64
    || !groups.every(group => isRecord(group) && text(group.kind) && integer(group.minMembers)
      && integer(group.maxMembers) && group.minMembers >= 2 && group.maxMembers >= group.minMembers
      && group.maxMembers <= (group.kind === "Document" && owner.startsWith("information-register:") && offeredKinds.includes("dimension") ? 143 : 64) && caption(group.caption))
    || new Set(groups.map(group => group.kind)).size !== groups.length)) invalid();
  const mixed = caps.mixedReferenceCombinations;
  if (mixed !== undefined && (!Array.isArray(mixed) || mixed.length > 64
    || !mixed.every(group => isRecord(group) && Array.isArray(group.kinds)
      && group.kinds.length >= 2 && group.kinds.length <= 64 && group.kinds.every(text)
      && new Set(group.kinds).size === group.kinds.length && integer(group.minMembers)
      && integer(group.maxMembers) && group.minMembers >= group.kinds.length
      && group.maxMembers >= group.minMembers && group.maxMembers <= 64 && caption(group.caption))
    || new Set(mixed.map(group => JSON.stringify([...group.kinds].sort()))).size !== mixed.length)) invalid();
  const pair = caps.referenceStringCombination;
  if (pair !== undefined && (!isRecord(pair) || !Array.isArray(pair.kinds) || !pair.kinds.length
    || pair.kinds.length > 64 || !pair.kinds.every(text) || new Set(pair.kinds).size !== pair.kinds.length
    || !integer(pair.minLength) || !integer(pair.maxLength) || !integer(pair.defaultLength)
    || pair.minLength < 1 || pair.maxLength < pair.minLength || pair.defaultLength < pair.minLength
    || pair.defaultLength > pair.maxLength || !caption(pair.caption))) invalid();
  const numberPair = caps.referenceNumberCombination;
  if (numberPair !== undefined && (!isRecord(numberPair) || !Array.isArray(numberPair.kinds) || !numberPair.kinds.length
    || numberPair.kinds.length > 64 || !numberPair.kinds.every(text) || new Set(numberPair.kinds).size !== numberPair.kinds.length
    || !integer(numberPair.minDigits) || !integer(numberPair.maxDigits) || numberPair.minDigits < 1
    || numberPair.maxDigits < numberPair.minDigits || !Array.isArray(numberPair.allowedSigns)
    || !numberPair.allowedSigns.length || !numberPair.allowedSigns.every(boolean)
    || new Set(numberPair.allowedSigns).size !== numberPair.allowedSigns.length
    || !numberQualifiers(numberPair.default) || numberPair.default.digits < numberPair.minDigits
    || numberPair.default.digits > numberPair.maxDigits || numberPair.default.fractionDigits > numberPair.default.digits
    || !numberPair.allowedSigns.includes(numberPair.default.nonNegative) || !caption(numberPair.caption))) invalid();
  const schema = value as unknown as CreationSchema;
  if (schema.capabilities.referenceStringCombination
    && (!schema.capabilities.primitiveTypes.some(item => item.default.kind === "string")
      || !schema.capabilities.allowedLength.some(item => item.value === false)
      || !caption(schema.capabilities.fieldCaptions.length))) invalid();
  const numeric = schema.capabilities.referenceNumberCombination;
  if (numeric && (!schema.capabilities.primitiveTypes.some(item => item.default.kind === "number")
    || !numeric.allowedSigns.every(sign => schema.capabilities.allowedSign.some(item => item.value === sign))
    || !caption(schema.capabilities.fieldCaptions.digits) || !caption(schema.capabilities.fieldCaptions.fractionDigits)
    || !caption(schema.capabilities.fieldCaptions.nonNegative))) invalid();
  const { numberQualifiers: profiles, allowedSign } = schema.capabilities;
  if (profiles !== undefined) {
    const numbers = schema.capabilities.primitiveTypes.filter(item => item.default.kind === "number");
    const initial = numbers[0]?.default;
    if (!Array.isArray(profiles) || !profiles.length || numbers.length !== 1 || initial?.kind !== "number") invalid();
    const { min, max } = creationRange(limits, "numberDigits");
    const key = (q: NumberQualifiers) => `${q.digits}/${q.fractionDigits}/${q.nonNegative}`;
    const seen = new Set<string>();
    for (const profile of profiles) {
      if (!numberQualifiers(profile) || profile.digits < min || profile.digits > max
        || profile.fractionDigits > profile.digits || !allowedSign.some(sign => sign.value === profile.nonNegative)
        || seen.has(key(profile))) invalid();
      seen.add(key(profile));
    }
    if (key(profiles[0]!) !== key(initial)) invalid();
  }
  for (const { default: type } of schema.capabilities.primitiveTypes) {
    if (type.kind === "date" && !schema.capabilities.dateFractions.some(option => option.value === type.fractions)) invalid();
  }
  return schema;
}

function request(value: unknown): value is CreateRequest {
  return isRecord(value) && text(value.owner) && hash(value.snapshot) && kind(value.kind) && text(value.name)
    && typeof value.comment === "string" && Array.isArray(value.types) && value.types.length < 1024 && value.types.every(createType)
    && Array.isArray(value.synonyms) && value.synonyms.length <= 128 && value.synonyms.every(synonym => isRecord(synonym)
      && text(synonym.language) && typeof synonym.content === "string");
}

export function creationPlan(value: unknown): CreationPlan {
  if (!isRecord(value) || value.schemaVersion !== 1 || value.valid !== true || value.changed !== true || !text(value.objectId)
    || !isWirePath(value.source) || !hash(value.snapshot) || !isRecord(value.prepared) || !request(value.prepared.request)
    || value.prepared.request.snapshot !== value.snapshot || !hash(value.prepared.expectedOutputSnapshot) || !isRecord(value.prepared.identity)
    || !text(value.prepared.identity.uuid) || !Array.isArray(value.changes) || value.changes.length === 0 || value.changes.length > 4096) invalid();
  let end = 0, bytes = 0;
  for (const change of value.changes) {
    if (!isRecord(change) || !isRecord(change.range) || !integer(change.range.start) || !integer(change.range.end)
      || change.range.start < end || change.range.end < change.range.start || typeof change.replacement !== "string") invalid();
    end = change.range.end; bytes += Buffer.byteLength(change.replacement);
    if (bytes > MAX_RESPONSE) throw new ExplorerError("resourceLimit");
  }
  return value as unknown as CreationPlan;
}

/** Render the backend's exact byte replacements; no XML serializer or domain rule exists in this client. */
export function creationPreview(bytes: Buffer, plan: CreationPlan): { before: string; after: string } {
  if (bytes.length > MAX_RESPONSE || createHash("sha256").update(bytes).digest("hex") !== plan.snapshot) throw new ExplorerError("sourceChanged");
  const chunks: Buffer[] = []; let start = 0, length = bytes.length;
  for (const change of plan.changes) {
    if (change.range.end > bytes.length) invalid();
    const inserted = Buffer.from(change.replacement);
    length += inserted.length - (change.range.end - change.range.start);
    if (length > MAX_RESPONSE) throw new ExplorerError("resourceLimit");
    chunks.push(bytes.subarray(start, change.range.start), inserted); start = change.range.end;
  }
  chunks.push(bytes.subarray(start));
  const updated = Buffer.concat(chunks);
  if (createHash("sha256").update(updated).digest("hex") !== plan.prepared.expectedOutputSnapshot) invalid();
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    return { before: decoder.decode(bytes).replace(/^\uFEFF/, ""), after: decoder.decode(updated).replace(/^\uFEFF/, "") };
  } catch { return invalid(); }
}
