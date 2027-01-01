import test from 'node:test';import assert from 'node:assert/strict';
import {fieldSearchTerms,fieldMatches,selectSourceFields,visibleFieldSelection,moveFieldFocus,selectJoinedCatalog,createFieldDrag,matchesFieldDrag} from '../out/query/field-selection.js';
const refs=['Документы.Счёт','Документы.ЦенаЗакупки','Документы.ЦенаПродажи','Справочник.ЦенаПродажи'];
test('search is case insensitive, multiword and never abbreviates the field identity',()=>{const t=fieldSearchTerms('  ЦЕНА продаж  ');assert.deepEqual(t,['цена','продаж']);assert.deepEqual(refs.filter(x=>fieldMatches(x.toLocaleLowerCase(),t)),refs.slice(2));});
test('shift range and ctrl toggle preserve catalogue order and full aliases',()=>{assert.deepEqual(selectSourceFields([refs[0]],refs[0],refs[2],refs,true,false),refs.slice(0,3));assert.deepEqual(selectSourceFields([refs[2]],refs[2],refs[0],refs,false,true),[refs[0],refs[2]]);assert.deepEqual(selectSourceFields(refs,refs[0],refs[1],refs,false,true),[refs[0],refs[2],refs[3]]);});
test('filter removes hidden selection, keyboard focus bounds and empty list',()=>{assert.deepEqual(visibleFieldSelection([refs[0],refs[2],refs[2]],refs.slice(2)),[refs[2]]);assert.equal(moveFieldFocus(refs,refs[0],-1),refs[0]);assert.equal(moveFieldFocus(refs,refs[2],1),refs[3]);assert.equal(moveFieldFocus([],refs[0],1),undefined);});

test('future join fields are bound to exact table, full alias and owning dialog',()=>{
  const table='Catalog.Покупатели', qualifier='СправочникПокупатели', request={table,qualifier};
  const page={found:true,fields:[{russian:qualifier+'.Ссылка',english:qualifier+'.Ref'}]};
  const joined={...request,page}, value={kind:'join',table,alias:qualifier};
  assert.equal(selectJoinedCatalog(value,request,joined,[]),page);
  assert.equal(selectJoinedCatalog({...value,alias:'НовыйПолныйПсевдоним'},request,joined,[]),undefined);
  assert.equal(selectJoinedCatalog({...value,table:'Catalog.Другие'},request,joined,[]),undefined);
  assert.equal(selectJoinedCatalog(value,undefined,joined,[]),undefined);
  assert.equal(selectJoinedCatalog({...value,alias:''},request,joined,[]),undefined);
  const bound={table,alias:qualifier,loaded:true,fields:page.fields,found:true};
  assert.deepEqual(selectJoinedCatalog(value,undefined,undefined,[bound])?.fields,page.fields);
  assert.equal(selectJoinedCatalog(value,undefined,undefined,[{...bound,loaded:false}]),undefined);
});

test('a field drag carries full distinct names and can only be accepted by its own revision and statement',()=>{
  const drag=createFieldDrag('5',2,[refs[0],refs[2],refs[0]]);assert.deepEqual(drag.fields,[refs[0],refs[2]]);
  assert.ok(matchesFieldDrag(drag,'5',2,drag.payload));assert.ok(!matchesFieldDrag(drag,'6',2,drag.payload));assert.ok(!matchesFieldDrag(drag,'5',3,drag.payload));assert.ok(!matchesFieldDrag(drag,'5',2,'foreign'));assert.ok(!matchesFieldDrag(undefined,'5',2,drag.payload));
  assert.equal(createFieldDrag('5',2,[]),undefined);assert.equal(createFieldDrag('5',2,Array.from({length:513},(_,i)=>'ПолныйПсевдоним.Поле'+i)),undefined);
});
