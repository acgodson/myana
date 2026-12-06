import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAINS, countIndependent, parseDataUri, parseRegistration, pick, publicUrl, toOffer, type IndexedAgent } from '../src/sources/erc8004.ts';

const json = { name: 'Bob', description: 'explains ethereum transactions' };
const agent = (extra: Partial<IndexedAgent> = {}): IndexedAgent => ({
  agentId: 7, owner: '0x1', name: 'Bob', description: 'explains ethereum transactions', services: [], skills: [],
  clients: 0, feedback: 0, fetchedAt: '2026-01-01T00:00:00Z', ...extra,
});

test('reads data: URIs, including the ones that lie about their encoding', () => {
  const b64 = 'data:application/json;base64,' + Buffer.from(JSON.stringify(json)).toString('base64');
  assert.deepEqual(parseDataUri(b64), json);
  assert.deepEqual(parseDataUri('data:application/json;base64,' + JSON.stringify(json)), json, 'says base64 but is raw JSON');
  assert.deepEqual(parseDataUri('data:application/json,' + encodeURIComponent(JSON.stringify(json))), json);
  assert.deepEqual(parseDataUri('data:application/json,' + JSON.stringify(json)), json);
  assert.equal(parseDataUri('data:text/plain,just a name'), null);
  assert.equal(parseDataUri('data:application/json;base64,H4sIAAAAAAAAA6tWyk'), null, 'gzip is skipped');
  assert.equal(parseDataUri('https://example.com/a.json'), null);
});

test('registration needs a name and a description', () => {
  assert.equal(parseRegistration({ name: 'x' }), null);
  assert.equal(parseRegistration({ description: 'y' }), null);
  assert.equal(parseRegistration('a string'), null);
});

test('services and the older endpoints list map to the same thing', () => {
  const services = [{ name: 'MCP', endpoint: 'https://bob.example/mcp', version: '2025-06-18' }, { name: 'a2a', endpoint: 'https://bob.example/.well-known/agent-card.json' }];
  const a = parseRegistration({ ...json, services })!;
  const b = parseRegistration({ ...json, endpoints: services })!;
  assert.deepEqual(a, b);
  const o = toOffer(CHAINS['erc8004-sepolia'], agent(a));
  assert.deepEqual(o.endpoints, { mcp: 'https://bob.example/mcp', a2a: 'https://bob.example/.well-known/agent-card.json' });
  assert.deepEqual(o.protocols.sort(), ['a2a', 'mcp']);
  assert.equal(o.id, 'erc8004:11155111:7');
  assert.equal(o.source, 'erc8004-sepolia');
  assert.equal(o.identity, 'eip155:11155111:0x8004A818BFB912233c491871b3d84c89A494BD9e:7');
});

test('declared skills become claimed skills', () => {
  const reg = parseRegistration({ ...json, skills: [{ name: 'decode', description: 'decode calldata' }, 'gas'] })!;
  const o = toOffer(CHAINS['erc8004-hedera'], agent(reg));
  assert.deepEqual(o.skills.map(s => [s.grade, s.text]), [
    ['claimed', 'Bob: explains ethereum transactions'], ['claimed', 'decode: decode calldata'], ['claimed', 'gas'],
  ]);
});

test('drops endpoints nobody else can reach', () => {
  for (const u of ['http://localhost:3000/mcp', 'http://127.0.0.1/mcp', 'http://agent.local/mcp', 'ws://bob.example', 'not a url'])
    assert.equal(publicUrl(u), undefined, u);
  const o = toOffer(CHAINS['erc8004-base'], agent({ services: [{ name: 'MCP', endpoint: 'http://localhost:3000/mcp' }, { name: 'ENS', endpoint: 'bob.eth' }] }));
  assert.deepEqual(o.endpoints, {});
  assert.deepEqual(o.protocols, []);
});

test('feedback counts as attested only from three or more independent givers', () => {
  const three = toOffer(CHAINS['erc8004-sepolia'], agent({ clients: 23, independentClients: 3, feedback: 343 }));
  const att = three.skills.find(s => s.grade === 'attested')!;
  assert.equal(att.text, 'explains ethereum transactions');
  assert.equal(att.ref, '3 independent of 23 feedback givers on the ERC-8004 reputation registry');
  const sybil = toOffer(CHAINS['erc8004-sepolia'], agent({ clients: 100, independentClients: 0, feedback: 100 }));
  assert.ok(!sybil.skills.some(s => s.grade === 'attested'), '100 fresh wallets are not a vouch');
  const old = toOffer(CHAINS['erc8004-sepolia'], agent({ clients: 100, feedback: 100 }));
  assert.ok(!old.skills.some(s => s.grade === 'attested'), 'an index without the count attests nothing');
});

test('independent givers exclude the owner and fresh wallets', () => {
  const nonces = new Map([['0xaa', 12], ['0xbb', 5], ['0xcc', 4], ['0x1', 900]]);
  assert.equal(countIndependent('0x1', ['0xAA', '0xbb', '0xcc', '0x1', '0xdd'], nonces), 2, 'owner, 4 txs and a failed lookup do not count');
  assert.equal(countIndependent('0x1', [], nonces), 0);
});

test('search only returns keyword matches, reachable ones first, one copy of each', () => {
  const agents = [
    agent({ agentId: 1, name: 'Weather', description: 'forecasts rain' }),
    agent({ agentId: 2 }),
    agent({ agentId: 3 }),  // same name and description as 2: spam copy
    agent({ agentId: 4, name: 'Tx MCP', services: [{ name: 'mcp', endpoint: 'https://tx.example/mcp' }] }),
    agent({ agentId: 5, name: 'Off', active: false }),
  ];
  assert.deepEqual(pick(agents, 'explain an ethereum transaction', 10).map(a => a.agentId), [4, 2]);
});
