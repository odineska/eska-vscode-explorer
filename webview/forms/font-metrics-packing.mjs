/** Group font dictionary keys by the already-interned native metric class.
 * No metric is rounded, sampled or removed; the large key→class JS objects
 * become strings decoded only for a face actually used by the renderer.
 */
function packDictionary(dictionary, classCount, keyWidth) {
  const groups=Array.from({length:classCount},()=>[]);
  for(const [key,index] of Object.entries(dictionary)) {
    if(!Number.isInteger(index)||index<0||index>=classCount||[...key].length!==keyWidth)throw new Error('Invalid font metric dictionary');
    groups[index].push(key);
  }
  return groups.map(group=>group.join(''));
}

/** Build-time lossless transform; the checked-in native metrics stay canonical. */
export function packFontMetrics(metrics) {
  const faces=Object.fromEntries(Object.entries(metrics.faces).map(([name,face])=>[name,{
    ...face,
    characters:packDictionary(face.characters,face.classes.length,1),
    kerningPairs:packDictionary(face.kerningPairs,face.kerningClasses.length,2),
  }]));
  return {...metrics,faces};
}

function expandDictionary(groups,keyWidth) {
  const result=Object.create(null);
  for(let index=0;index<groups.length;index++){
    let key='',length=0;
    for(const point of groups[index]){
      key+=point;
      if(++length===keyWidth){
        if(Object.hasOwn(result,key))throw new Error('Duplicate packed font metric key');
        result[key]=index;key='';length=0;
      }
    }
    if(length)throw new Error('Incomplete packed font metric key');
  }
  return result;
}

/** Accept canonical metrics in direct tooling, packed metrics in browser assets. */
export function expandFontFace(face){
  if(!Array.isArray(face.characters)&&!Array.isArray(face.kerningPairs))return face;
  if(!Array.isArray(face.characters)||!Array.isArray(face.kerningPairs)||face.characters.length!==face.classes.length||face.kerningPairs.length!==face.kerningClasses.length)throw new Error('Invalid packed font metrics');
  return {...face,characters:expandDictionary(face.characters,1),kerningPairs:expandDictionary(face.kerningPairs,2)};
}

/** Cache only the decoded face and release its packed strings; no second cache. */
export function resolveFontFace(faces,key){
  const source=faces[key];if(!source)return;
  const expanded=expandFontFace(source);if(expanded!==source)faces[key]=expanded;
  return expanded;
}
