import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mirrorTxId } from '../src/hedera/mirror.ts';

test('turns an SDK transaction id into the mirror node form', () => {
  assert.equal(mirrorTxId('0.0.4691135@1796566229.689173413'), '0.0.4691135-1796566229-689173413');
});
