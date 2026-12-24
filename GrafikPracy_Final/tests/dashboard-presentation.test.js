import test from 'node:test';
import assert from 'node:assert/strict';
import {getActiveShiftEmptyState} from '../dashboardPresentation.js';

test('shows a clear empty state when no shift is active',()=>{
  assert.deepEqual(getActiveShiftEmptyState(null),{
    title:'Brak aktywnej zmiany',
    description:'W tej chwili żadna zaplanowana zmiana nie jest aktywna.'
  });
});

test('does not show an empty state while a shift is active',()=>{
  assert.equal(getActiveShiftEmptyState({person:'P'}),null);
});
