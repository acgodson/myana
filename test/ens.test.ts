import { test } from 'node:test';
import assert from 'node:assert/strict';
import { declaredNames, merge } from '../src/ens/catalogue.ts';
import { IDENTITY_REGISTRY, KEYS, erc7930, hasAgentRecords, registrationKey, toOffer, twoWayCheck, type Origin, type Resolved } from '../src/ens/records.ts';
import { pick } from '../src/sources/ens.ts';

const sepoliaOrigin: Origin = { chainId: 11155111, agentId: 11680, network: 'Ethereum Sepolia' };
const resolved = (texts: Record<string, string>, name = 'explain-tx.invoka.eth'): Resolved => ({ name, address: '0x3bcb88c92F45035b401F592534f766E7aEdD3535', texts });

test('ERC-7930 addresses for the ERC-8004 identity registry match the published values', () => {
  assert.equal(erc7930(11155111, IDENTITY_REGISTRY), '0x0001000003aa36a7148004a818bfb912233c491871b3d84c89a494bd9e');
  assert.equal(erc7930(296, IDENTITY_REGISTRY), '0x00010000020128148004a818bfb912233c491871b3d84c89a494bd9e');
  assert.equal(registrationKey(11155111, 11680), 'agent-registration[0x0001000003aa36a7148004a818bfb912233c491871b3d84c89a494bd9e][11680]');
});

test('records become an offer with endpoints and one claimed skill', () => {
  const o = toOffer(resolved({
    [KEYS.context]: 'Explains one EVM transaction in plain English',
    [KEYS.mcp]: 'https://invoka.example/mcp',
    [KEYS.a2a]: 'http://localhost:3000/card.json',
    [KEYS.web]: 'https://invoka.example',
    [KEYS.description]: 'ignored when agent-context is set',
  }))!;
  assert.equal(o.id, 'ens:explain-tx.invoka.eth');
  assert.equal(o.source, 'ens');
  assert.equal(o.identity, 'explain-tx.invoka.eth');
  assert.equal(o.network, 'Ethereum Sepolia');
  assert.deepEqual(o.endpoints, { mcp: 'https://invoka.example/mcp' }, 'localhost is not reachable by anyone else');
  assert.deepEqual(o.protocols, ['mcp']);
  assert.equal(o.url, 'https://invoka.example');
  assert.deepEqual(o.skills, [{ text: 'explain-tx.invoka.eth: Explains one EVM transaction in plain English', grade: 'claimed' }]);
  assert.equal(o.identityCheck, undefined);
});

test('a name without agent records is skipped', () => {
  assert.equal(toOffer(resolved({ [KEYS.description]: 'Parent name for some agents' })), null);
  assert.equal(toOffer(resolved({})), null);
  assert.equal(hasAgentRecords(resolved({ [KEYS.web]: 'https://x.example' })), true);
  // description is used for the skill when there is no agent-context
  const o = toOffer(resolved({ [KEYS.description]: 'Odds desk', [KEYS.mcp]: 'https://x.example/mcp' }))!;
  assert.equal(o.description, 'Odds desk');
});

test('two-way check passes only when the name points back at the entry that declared it', () => {
  const key = registrationKey(11155111, 11680);
  const both = resolved({ [KEYS.context]: 'x', [key]: '1' });
  const check = twoWayCheck(both, [sepoliaOrigin]);
  assert.equal(check?.kind, 'ens-registry');
  assert.match(check!.detail, /ERC-8004 entry #11680 on Ethereum Sepolia point at each other/);
  assert.equal(toOffer(both, [sepoliaOrigin])!.identityCheck?.detail, check!.detail);
  // Points at another entry, or at none: no check.
  assert.equal(twoWayCheck(resolved({ [registrationKey(11155111, 1)]: '1' }), [sepoliaOrigin]), null);
  assert.equal(twoWayCheck(both, []), null, 'a name only in the catalogue file has no registry entry to check against');
  // Same agent id on another chain is a different entry.
  assert.equal(twoWayCheck(both, [{ chainId: 296, agentId: 11680, network: 'Hedera Testnet' }]), null);
});

test('catalogue merges the file and declared names, one entry per name', () => {
  const ix = {
    chainId: 11155111,
    agents: [
      { agentId: 1, services: [{ name: 'ENS', endpoint: 'Bob.eth' }, { name: 'MCP', endpoint: 'https://bob/mcp' }] },
      { agentId: 2, services: [{ name: 'ens', endpoint: 'bob.eth' }] },
      { agentId: 3, services: [{ name: 'ENS', endpoint: 'test1.eth.updated' }, { name: 'ENS', endpoint: 'x.ai.entity.id' }] },
      { agentId: 4, active: false, services: [{ name: 'ENS', endpoint: 'gone.eth' }] },
    ],
  } as any;
  const declared = declaredNames(ix, 'Ethereum Sepolia');
  assert.deepEqual(declared.map(d => d.name), ['Bob.eth', 'bob.eth']);
  const merged = merge([{ name: 'bob.eth', note: 'listed' }, { name: 'dca.myana-agents.eth' }], [...declared, ...declared]);
  assert.equal(merged.length, 2);
  const bob = merged.find(e => e.name === 'bob.eth')!;
  assert.equal(bob.inFile, true);
  assert.equal(bob.note, 'listed');
  assert.deepEqual(bob.origins.map(o => o.agentId), [1, 2], 'each declaring agent once');
  assert.deepEqual(merged.find(e => e.name === 'dca.myana-agents.eth')!.origins, []);
});

test('only offers matching the task are kept, reachable ones first, up to the limit', () => {
  const a = toOffer(resolved({ [KEYS.context]: 'explains ethereum transactions' }, 'a.eth'))!;
  const b = toOffer(resolved({ [KEYS.context]: 'explains ethereum transactions', [KEYS.mcp]: 'https://b.example/mcp' }, 'b.eth'))!;
  const c = toOffer(resolved({ [KEYS.context]: 'bakes bread' }, 'c.eth'))!;
  assert.deepEqual(pick([a, b, c], 'explain an ethereum transaction', 10).map(o => o.name), ['b.eth', 'a.eth']);
  assert.equal(pick([a, b, c], 'explain an ethereum transaction', 1).length, 1);
});
