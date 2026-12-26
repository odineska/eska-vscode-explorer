import { createHash } from "node:crypto";
import { ExplorerError, isRecord, isWirePath, MAX_RESPONSE, type WirePath } from "./protocol.js";

export type CreationKind = "attribute" | "table-part" | "resource" | "dimension";
export type Caption = Record<"ru-RU" | "en-US", string>;
export interface CreationOption<T> { value: T; caption: Caption }
export interface NumberQualifiers { digits: number; fractionDigits: number; nonNegative: boolean }
export type CreateType = { kind: "string"; length: number; fixed: boolean }
  | ({ kind: "number" } & NumberQualifiers)
  | { kind: "boolean" } | { kind: "uuid" } | { kind: "valueStorage" } | { kind: "date"; fractions: "date" | "time" | "dateTime" }
  | { kind: "reference"; object: string };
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
export interface CreationSchema {
  owner: string; snapshot: string; writable: boolean; kinds: CreationKind[];
  kindOptions: CreationOption<CreationKind>[];
  capabilities: {
    limits: { nameUtf16Max: number; stringLengthMin?: number; stringLengthMax?: number; stringFixedLengthMin?: number; stringFixedLengthMax?: number; numberDigitsMin?: number; numberDigitsMax?: number };
    primitiveTypes: { key: unknown; default: CreateType; caption: Caption; singleOnly?: boolean }[];
    sameFamilyReferenceCombinations?: SameFamilyReferenceCombination[];
    fieldCaptions: Record<string, Caption>;
    dateFractions: CreationOption<"date" | "time" | "dateTime">[];
    allowedLength: CreationOption<boolean>[]; allowedSign: CreationOption<boolean>[];
    numberQualifiers?: NumberQualifiers[];
  };
  references: { object: string; kind: string; name: string; caption: Caption; key?: { name?: string } }[];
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
    case "reference": return text(value.object);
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

/** Only offered primitives have ranges in a compact schema. Never invent missing limits. */
export function creationRange(limits: Record<string, unknown>, key: "stringLength" | "stringFixedLength" | "numberDigits") {
  const min = limits[key + "Min"], max = limits[key + "Max"];
  if (!integer(min) || !integer(max) || !max || min > max) invalid();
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
      && text(reference.kind) && text(reference.name) && caption(reference.caption))
    || !Array.isArray(value.languages) || !value.languages.every(language => isRecord(language) && text(language.object) && text(language.code) && text(language.name))) invalid();
  const groups = caps.sameFamilyReferenceCombinations;
  if (groups !== undefined && (!Array.isArray(groups) || groups.length > 64
    || !groups.every(group => isRecord(group) && text(group.kind) && integer(group.minMembers)
      && integer(group.maxMembers) && group.minMembers >= 2 && group.maxMembers >= group.minMembers
      && group.maxMembers <= 64 && caption(group.caption))
    || new Set(groups.map(group => group.kind)).size !== groups.length)) invalid();
  const schema = value as unknown as CreationSchema;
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
