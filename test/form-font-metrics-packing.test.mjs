import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { packFontMetrics,expandFontFace,resolveFontFace } from '../webview/forms/font-metrics-packing.mjs';
const canonical=JSON.parse(await readFile(new URL('../resources/forms/fonts/advances.json',import.meta.url)));

test('all 12 native font faces pack and expand without changing any class, glyph or kerning pair',()=>{
  const packed=packFontMetrics(canonical);
  const {faces:originalFaces,...metadata}=canonical;
  const {faces:packedFaces,...packedMetadata}=packed;
  assert.deepEqual(packedMetadata,metadata);
  assert.equal(Object.keys(packedFaces).length,12);
  assert.ok(Buffer.byteLength(JSON.stringify(packed))<Buffer.byteLength(JSON.stringify(canonical))-70_000);
  for(const [name,face] of Object.entries(originalFaces)){
    const encoded=packedFaces[name];const decoded=expandFontFace(encoded);
    assert.deepEqual({...decoded,characters:{...decoded.characters},kerningPairs:{...decoded.kerningPairs}},face,name);
    assert.equal(expandFontFace(face),face);
  }
});

test('codepoint groups preserve supplementary characters and reject malformed maps',()=>{
  const face={characters:{'😀':0,'А':1,'𐀀':0},kerningPairs:{'😀А':0,'𐀀😀':1},classes:[[1,{}],[2,{}]],kerningClasses:[[1,{}],[2,{}]]};
  const packed=packFontMetrics({faces:{test:face}}).faces.test;
  const decoded=expandFontFace(packed);
  assert.deepEqual({...decoded.characters},face.characters);assert.deepEqual({...decoded.kerningPairs},face.kerningPairs);
  assert.throws(()=>packFontMetrics({faces:{test:{...face,characters:{A:2}}}}),/Invalid font metric/);
  assert.throws(()=>expandFontFace({...packed,kerningPairs:['А','']}),/Incomplete packed/);
});

test('only the requested packed face expands and replaces its packed storage',()=>{
  const faces=packFontMetrics(canonical).faces;const [first,second]=Object.keys(faces);const before=faces[first],other=faces[second];
  assert.ok(Array.isArray(before.characters));const decoded=resolveFontFace(faces,first);assert.notEqual(before,decoded);assert.equal(faces[first],decoded);assert.equal(resolveFontFace(faces,first),decoded);assert.equal(faces[second],other);assert.ok(Array.isArray(other.characters));
  const raw=canonical.faces[first];assert.equal(resolveFontFace(canonical.faces,first),raw);assert.equal(canonical.faces[first],raw);
});
