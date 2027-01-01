import {test} from 'node:test';
import assert from 'node:assert/strict';
import {constructorScopeLabel,constructorRootStatement} from '../out/query/scope-label.js';
test('query presentation labels distinguish package operators, nested alias and union branch',()=>{
  const l={statement:'Оператор',nested:'Вложенный запрос',branch:'Ветка'};
  const model={statements:[
    {index:0,scope:0,branch:0,package:{position:0},sources:[{alias:'ВложеннаяВыборка',nestedScope:1}]},
    {index:1,scope:1,branch:0,nested:true},{index:2,scope:1,branch:1,nested:true},
    {index:3,scope:2,branch:0,package:{position:1}},
  ],scopes:[{index:0,parent:null,branches:[0]},{index:1,parent:0,branches:[1,2]},{index:2,parent:null,branches:[3]}]};
  assert.equal(constructorScopeLabel(model,0,l),'Оператор 1');
  assert.equal(constructorScopeLabel(model,2,l),'ВложеннаяВыборка · Ветка 2');
  assert.equal(constructorScopeLabel(model,3,l),'Оператор 2');
  assert.equal(constructorRootStatement(model,2).index,0);
  assert.equal(constructorRootStatement(model,3).index,3);
  assert.equal(constructorScopeLabel({statements:[{index:0}]},0,l),'Оператор 1');
});
