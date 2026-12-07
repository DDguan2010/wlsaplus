'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseSubscription, downloadSubscription } = require('./clash-subscription.cjs');
const { PersonalVpn } = require('./personal-vpn.cjs');
const { buildTunnelConfig } = require('./vpn-config.cjs');
const { subscriptionUrl } = require('./vpn-sources.cjs');

const fixture = `
base: &base { server: localhost, port: 443 }
proxies:
  - { <<: *base, name: Tokyo, type: ss, cipher: aes-128-gcm, password: 00123 }
  - { <<: *base, name: Paris, type: trojan, password: hello, network: ws, ws-opts: {path: /stream}, sni: example.org }
  - { <<: *base, name: London, type: vless, uuid: 11111111-1111-4111-8111-111111111111, tls: true, network: grpc, grpc-opts: {grpc-service-name: service} }
  - { <<: *base, name: Berlin, type: vmess, uuid: 11111111-1111-4111-8111-111111111111, cipher: auto, alterId: 0 }
  - { <<: *base, name: Seoul, type: hysteria2, password: hello }
  - { <<: *base, name: Osaka, type: ss, cipher: aes-128-gcm, password: hello, plugin: obfs, plugin-opts: {mode: tls, host: example.org} }
  - { <<: *base, name: unsupported, type: ss, cipher: aes-128-gcm, password: hello, plugin: unknown }
proxy-groups: [{ name: Choose, type: select, proxies: [Paris, Tokyo] }]
`;

test('Clash imports concrete nodes, preserves credentials and SNI, and skips unsupported entries', () => {
  const { nodes, skipped } = parseSubscription(fixture);
  assert.equal(skipped, 1);
  assert.equal(nodes.length, 6);
  assert.equal(nodes[0].outbound.password, '00123');
  assert.equal(nodes[1].outbound.tls.server_name, 'example.org');
  assert.equal(nodes[1].outbound.transport.headers.Host, 'example.org');
  assert.equal(nodes[2].outbound.transport.service_name, 'service');
  assert.throws(() => subscriptionUrl('personal'));
  assert.throws(() => parseSubscription('proxies: []'), /Clash YAML/);
  assert.throws(() => parseSubscription('proxies: [{type: unknown}]'), /no supported nodes/);
});

test('downloader follows HTTPS redirects and rejects bad links, downgrade and oversized responses', async () => {
  const seen = [];
  const fetcher = async url => {
    seen.push(url.href);
    return seen.length === 1 ? new Response(null, { status: 302, headers: { Location: '/clash' } }) : new Response(fixture);
  };
  assert.equal(await downloadSubscription('https://provider.invalid/sub', fetcher), fixture);
  assert.deepEqual(seen, ['https://provider.invalid/sub', 'https://provider.invalid/clash']);
  await assert.rejects(downloadSubscription('file:///tmp/test', assert.fail), /HTTPS/);
  await assert.rejects(downloadSubscription('https://provider.invalid', () => new Response(null, { status: 302, headers: { Location: 'http://example.invalid' } })), /Could not download/);
  await assert.rejects(downloadSubscription('https://provider.invalid', () => new Response(Buffer.alloc(4 * 1024 * 1024 + 1))), /Could not download/);
});

test('saved selection survives a restart and failed import; refreshing a removed node requires a new choice', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wlsa-personal-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let body = fixture;
  const url = 'https://example.invalid/private-token';
  const encryption = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(Buffer.from(s).toString('base64')), decryptString: b => Buffer.from(b.toString(), 'base64').toString() };
  const open = () => new PersonalVpn(path.join(dir, 'profile'), encryption, async link => { assert.equal(link, url); return body; });
  const client = open();
  const info = await client.import(url);
  assert.deepEqual(Object.keys(info).sort(), ['nodes', 'selected', 'skipped']);
  assert.equal(info.selected, 'Tokyo');
  await client.select('Paris');
  assert.equal((await open().selectedNode()).name, 'Paris');
  assert.equal((await open().import()).selected, 'Paris');
  body = 'not a subscription';
  await assert.rejects(client.import(), /Clash YAML/);
  assert.equal((await client.selectedNode()).name, 'Paris');
  body = fixture.replace('name: Paris', 'name: Madrid');
  assert.equal((await client.import()).selected, '');
  await assert.rejects(client.selectedNode(), /Select an available/);
  await client.select('Madrid');
  assert.equal((await open().selectedNode()).name, 'Madrid');
});

test('packaged sing-box accepts personal full-device configs', async t => {
  const core = path.join(__dirname, '..', 'build', 'vpn-core', process.platform === 'win32' ? 'sing-box.exe' : 'sing-box');
  try { await fs.access(core); } catch { return t.skip('VPN core unavailable'); }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wlsa-tunnel-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const { outbound } of parseSubscription(fixture).nodes) {
    const config = buildTunnelConfig({ ...outbound, tag: 'personal-node', server: '127.0.0.1' }, 'full-tunnel', 17890);
    assert.equal(config.dns.servers[0].detour, 'personal-node');
    assert.equal(config.route.final, 'personal-node');
    const file = path.join(dir, 'conf.json');
    await fs.writeFile(file, JSON.stringify(config));
    const result = spawnSync(core, ['check', '-c', file], { encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
  }
});
