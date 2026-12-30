import test from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN_LEVELS, allows, cleanLevel } from './levels';

test('the three levels, lowest first', () => {
  assert.deepEqual([...ADMIN_LEVELS], ['viewer', 'editor', 'owner']);
});

test('a level is one of the three, spelt exactly', () => {
  assert.equal(cleanLevel('viewer'), 'viewer');
  assert.equal(cleanLevel('editor'), 'editor');
  assert.equal(cleanLevel('owner'), 'owner');

  for (const value of [null, undefined, '', 'admin', 'Owner', ' owner', 'superuser', 'true', 1, true, {}, ['owner']]) {
    assert.equal(cleanLevel(value), null, `${JSON.stringify(value)} is not a level`);
  }
});

test('each level includes the ones before it', () => {
  assert.equal(allows('viewer', 'viewer'), true);
  assert.equal(allows('viewer', 'editor'), false);
  assert.equal(allows('viewer', 'owner'), false);

  assert.equal(allows('editor', 'viewer'), true);
  assert.equal(allows('editor', 'editor'), true);
  assert.equal(allows('editor', 'owner'), false);

  assert.equal(allows('owner', 'viewer'), true);
  assert.equal(allows('owner', 'editor'), true);
  assert.equal(allows('owner', 'owner'), true);
});

test('no level, or one that is not a level, allows nothing', () => {
  for (const level of [null, undefined, '', 'admin', 'OWNER']) {
    for (const needed of ADMIN_LEVELS) {
      assert.equal(allows(level, needed), false);
    }
  }
});

test('something that names no level is refused to everyone, the owner included', () => {
  for (const needed of [undefined, null, '', 'anyone', 'admin']) {
    for (const level of ADMIN_LEVELS) {
      assert.equal(allows(level, needed), false);
    }
  }
});
