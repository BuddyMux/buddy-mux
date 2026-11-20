import test from 'node:test';
import assert from 'node:assert/strict';
import { definitionChanged } from '../src/model.ts';

test('已观察到定义修改或删除时提示冲突，无变化与字段顺序差异不误报', () => {
  assert.equal(definitionChanged({ id: 'r1', enabled: true, name: '原名' }, { name: '原名', enabled: true, id: 'r1' }), false);
  assert.equal(definitionChanged({ id: 'r1', enabled: true }, { id: 'r1', enabled: false }), true);
  assert.equal(definitionChanged({ id: 'r1', enabled: true }, null), true);
  assert.equal(definitionChanged({ capabilities: { tools: false, inputModalities: ['text'] } }, { capabilities: { inputModalities: ['text'], tools: false } }), false);
});
