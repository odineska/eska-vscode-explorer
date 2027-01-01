import type { CatalogField, CatalogPage, CatalogParameter } from "./constructors.js";

/** Presentation-only helpers; exact full field names come from the Rust model. */
export function fieldSearchTerms(value:string):string[]{
  return value.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
}
export function fieldMatches(foldedName:string,terms:readonly string[]):boolean{
  return terms.every(term=>foldedName.includes(term));
}
/** Retain only visible, distinct fields in their original catalogue order. */
export function visibleFieldSelection(values:readonly string[],visible:readonly string[]):string[]{
  const selected=new Set(values);return [...new Set(visible)].filter(value=>selected.has(value));
}
export function selectSourceFields(current:readonly string[],anchor:string|undefined,target:string,visible:readonly string[],extend:boolean,toggle:boolean):string[]{
  const to=visible.indexOf(target);if(to<0)return visibleFieldSelection(current,visible);
  const from=extend&&anchor!==undefined?visible.indexOf(anchor):-1;
  if(from>=0)return [...new Set(visible.slice(Math.min(from,to),Math.max(from,to)+1))];
  if(toggle){const set=new Set(current);if(set.has(target))set.delete(target);else set.add(target);return visibleFieldSelection([...set],visible);}
  return [target];
}
export function moveFieldFocus(visible:readonly string[],current:string,direction:-1|1):string|undefined{
  if(!visible.length)return;const at=visible.indexOf(current);return visible[Math.min(visible.length-1,Math.max(0,at<0?(direction>0?0:visible.length-1):at+direction))];
}

export interface JoinFieldRequest { table: string; qualifier: string }
export interface JoinedCatalog extends JoinFieldRequest { page: CatalogPage }
interface BoundJoinFields { table: string; alias: string; loaded: boolean; fields: CatalogField[]; signature?: CatalogParameter[]; found: boolean }

/** A qualified field is accepted only from the current modal request or an exact backend binding. */
export function selectJoinedCatalog(
  value: { kind: string; table?: string; alias?: string } | undefined,
  lookup: JoinFieldRequest | undefined,
  joined: JoinedCatalog | undefined,
  sources: readonly BoundJoinFields[],
): Pick<CatalogPage, "fields" | "parameters" | "found"> | undefined {
  if (!value || !["join", "virtualJoin"].includes(value.kind) || !value.table || !value.alias) return undefined;
  if (lookup?.table === value.table && lookup.qualifier === value.alias
    && joined?.table === value.table && joined.qualifier === value.alias) return joined.page;
  const source = sources.find(source => source.loaded && source.table === value.table && source.alias === value.alias);
  return source ? { fields: source.fields, ...(source.signature === undefined ? {} : { parameters: source.signature }), found: source.found } : undefined;
}

/** Only a live drag from this constructor can transfer backend-supplied field identities. */
export interface SourceFieldDrag {
  revision: string;
  statement: number;
  fields: readonly string[];
  payload: string;
}
export function createFieldDrag(revision: string, statement: number, values: readonly string[]): SourceFieldDrag | undefined {
  const fields = [...new Set(values)];
  if (!fields.length || fields.length > 512) return undefined;
  return { revision, statement, fields, payload: JSON.stringify({ revision, statement, fields }) };
}
export function matchesFieldDrag(drag: SourceFieldDrag | undefined, revision: string, statement: number, payload?: string): drag is SourceFieldDrag {
  return !!drag && drag.revision === revision && drag.statement === statement && (payload === undefined || payload === drag.payload);
}
