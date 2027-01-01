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
