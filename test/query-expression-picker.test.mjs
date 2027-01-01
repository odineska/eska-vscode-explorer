import test from 'node:test';
import assert from 'node:assert/strict';
import { insertAtSelection } from '../resources/query/expression.mjs';

function control(value,start,end){
  return {value,selectionStart:start,selectionEnd:end,events:[],focused:false,
    setRangeText(text,from,to,mode){assert.equal(mode,'end');this.value=this.value.slice(0,from)+text+this.value.slice(to);this.selectionStart=this.selectionEnd=from+text.length;},
    dispatchEvent(event){this.events.push([event.type,event.bubbles]);},focus(){this.focused=true;}};
}
test('picker inserts an exact full qualified name at the selected UTF-16 range',()=>{
  const target=control('😀 + 1',5,6);insertAtSelection(target,'ДокументЗаявкаНаОплату.СуммаДокумента');
  assert.equal(target.value,'😀 + ДокументЗаявкаНаОплату.СуммаДокумента');assert.deepEqual(target.events,[['input',true]]);assert.ok(target.focused);
});
test('only explicit replace mode replaces the entire operand',()=>{
  const target=control('Товары.Код + 1',3,4);
  insertAtSelection(target,'Покупатели.Артикул',true);
  assert.equal(target.value,'Покупатели.Артикул');assert.deepEqual(target.events,[['input',true]]);assert.ok(target.focused);
});
