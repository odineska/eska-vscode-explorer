import test from 'node:test';
import assert from 'node:assert/strict';
import { showSliceLastFilterHint } from '../out/query/virtual-parameters.js';
const period={key:'period',required:false},condition={key:'condition',required:false}, detail={found:true,parameters:[period,condition]};
test('show the distinction only on the confirmed condition of the newest information-register slice',()=>{
  assert.ok(showSliceLastFilterHint('РегистрСведений.История.СрезПоследних',detail,condition));
  assert.ok(showSliceLastFilterHint('InformationRegister.History.SliceLast',detail,condition));
  assert.ok(!showSliceLastFilterHint('InformationRegister.History.SliceLast',detail,period));
  assert.ok(!showSliceLastFilterHint('InformationRegister.History.SliceFirst',detail,condition));
  assert.ok(!showSliceLastFilterHint('Catalog.History.SliceLast',detail,condition));
  assert.ok(!showSliceLastFilterHint('InformationRegister.SliceLast',detail,condition));
  assert.ok(!showSliceLastFilterHint('InformationRegister.History.SliceLast',{found:false,parameters:[period,condition]},condition));
  assert.ok(!showSliceLastFilterHint('InformationRegister.History.SliceLast',{found:true,parameters:[condition]},condition));
});
