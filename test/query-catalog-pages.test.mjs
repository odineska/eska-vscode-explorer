import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeCatalogPage } from '../out/query/catalog-pages.js';
const snapshot='a'.repeat(64), temp={name:'ВременныеТовары',scope:0,statement:0};
function page(tables,temporaryTables,contextFingerprint=snapshot){
  return {tables:tables.map(name=>({name,category:'Catalog',russian:'Справочник.'+name,english:'Catalog.'+name,alias:name})),fields:[],parameters:[],nextOffset:null,found:true,limitedContext:false,contextFingerprint,...(temporaryTables===undefined?{}:{temporaryTables})};
}
test('same-search next physical page retains the first page temporary scope',()=>{
  const first=page(['A'],[temp]),next=page(['B'],undefined),combined=mergeCatalogPage(first,next,200,undefined,"");
  assert.deepEqual(combined.tables.map(value=>value.name),['A','B']);assert.deepEqual(combined.temporaryTables,[temp]);assert.equal(next.temporaryTables,undefined);
});
test('new search or changed context cannot inherit prior scoped tables',()=>{
  const first=page(['A'],[temp]),next=page(['B'],undefined);
  assert.strictEqual(mergeCatalogPage(first,next,0,"",""),next);
  assert.strictEqual(mergeCatalogPage(first,next,200,"Previous","Other"),next);
  const changed=page(['B'],undefined,'b'.repeat(64));assert.strictEqual(mergeCatalogPage(first,changed,200,"",""),changed);
  assert.strictEqual(mergeCatalogPage(undefined,next,200,"",""),next);
});
