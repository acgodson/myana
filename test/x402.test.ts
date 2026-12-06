import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guard } from '../src/pay/x402.ts';

test('pays only HBAR on Hedera Testnet, under the cap, to the ENS payee', () => {
  const ok = { scheme: 'exact', network: 'hedera:testnet', amount: '5000000', asset: '0.0.0', payTo: '0.0.11729841', extra: { feePayer: '0.0.7162784' } };
  const rules = { capHbar: 0.25, payTo: '0.0.11729841' };
  assert.deepEqual(guard([ok], rules), { ok });
  for (const bad of [{ network: 'hedera:mainnet' }, { asset: '0.0.456858' }, { amount: '50000000' }, { payTo: '0.0.666' }]) {
    assert.ok('refused' in guard([{ ...ok, ...bad }], rules));
  }
});
