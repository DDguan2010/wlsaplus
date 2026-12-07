'use strict';

const yaml = require('js-yaml');
const net = require('node:net');
const { validateHeaderName, validateHeaderValue } = require('node:http');
const { VPN_SOURCES } = require('./vpn-sources.cjs');

const MAX_BYTES = 4 * 1024 * 1024;
// Preserve numeric-looking passwords and short IDs, including leading zeroes.
const schema = yaml.FAILSAFE_SCHEMA.extend({ implicit: [yaml.types.merge] });

function scalar(value) {
  if (typeof value !== 'string' || !value.length || value.length > 8192 || /[\x00-\x1f\x7f]/u.test(value)) throw new Error('Invalid node field.');
  return value;
}

function number(value, min, max) {
  if (!/^\d+$/u.test(scalar(value))) throw new Error('Invalid number.');
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error('Invalid number.');
  return n;
}

function enabled(value) {
  if (value === undefined || value === 'false') return false;
  if (value === 'true') return true;
  throw new Error('Invalid flag.');
}

function strings(values) {
  if (!Array.isArray(values) || values.length > 64) throw new Error('Invalid list.');
  return values.map(scalar);
}

function tlsOptions(p) {
  const tls = { enabled: true, server_name: scalar(p.servername || p.sni || p.server) };
  if (enabled(p['skip-cert-verify'])) tls.insecure = true;
  if (p.alpn) tls.alpn = strings(p.alpn);
  if (p['client-fingerprint']) tls.utls = { enabled: true, fingerprint: scalar(p['client-fingerprint']) };
  if (p['reality-opts']) {
    const opts = p['reality-opts'];
    tls.reality = { enabled: true, public_key: scalar(opts['public-key']), short_id: opts['short-id'] ? scalar(opts['short-id']) : '' };
    tls.utls ??= { enabled: true, fingerprint: 'chrome' };
  }
  return tls;
}

function transport(p) {
  switch (p.network || 'tcp') {
    case 'tcp': return undefined;
    case 'ws': {
      const opts = p['ws-opts'] || {};
      const headers = Object.create(null);
      if (Object.keys(opts.headers || {}).length > 32) throw new Error('Too many headers.');
      for (const [key, value] of Object.entries(opts.headers || {})) {
        validateHeaderName(key);
        validateHeaderValue(key, scalar(value));
        headers[key] = value;
      }
      if (!Object.keys(headers).some(key => key.toLowerCase() === 'host')) headers.Host = scalar(p.servername || p.sni || p.server);
      const ws = { type: 'ws', path: scalar(opts.path || '/'), headers };
      if (opts['max-early-data']) ws.max_early_data = number(opts['max-early-data'], 0, 65535);
      if (opts['early-data-header-name']) ws.early_data_header_name = scalar(opts['early-data-header-name']);
      return ws;
    }
    case 'grpc': return { type: 'grpc', service_name: p['grpc-opts']?.['grpc-service-name'] ? scalar(p['grpc-opts']['grpc-service-name']) : '' };
    default: throw new Error('Unsupported transport.');
  }
}

function toOutbound(p) {
  const server = scalar(p.server);
  const port = number(p.port, 1, 65535);
  if (!net.isIP(server) && !/^[a-z0-9.-]+$/iu.test(server)) throw new Error('Invalid server name.');
  if (p['dialer-proxy'] || p['client-certificate'] || p['client-key'] || p.fingerprint || p['ip-version'] === 'ipv6-only') throw new Error('Unsupported node options.');
  const out = { server, server_port: port };
  switch (p.type) {
    case 'ss': {
      Object.assign(out, { type: 'shadowsocks', method: scalar(p.cipher), password: scalar(p.password) });
      if (p.plugin === 'obfs') {
        const opts = p['plugin-opts'] || {};
        if (!['http', 'tls'].includes(opts.mode)) throw new Error('Unsupported obfuscation mode.');
        const host = scalar(opts.host || server);
        if (/[;\\]/u.test(host)) throw new Error('Invalid plugin host.');
        out.plugin = 'obfs-local';
        out.plugin_opts = 'obfs=' + opts.mode + ';obfs-host=' + host;
      } else if (p.plugin === 'v2ray-plugin') {
        const opts = p['plugin-opts'] || {};
        if (opts.mode && opts.mode !== 'websocket') throw new Error('Unsupported plugin mode.');
        if (Object.keys(opts).some(k => !['mode', 'host', 'path', 'tls', 'mux'].includes(k))) throw new Error('Unsupported plugin option.');
        const parts = ['mode=websocket'];
        if (!opts.host) parts.push('host=' + server);
        for (const key of ['host', 'path']) {
          if (!opts[key]) continue;
          if (/[;\\]/u.test(scalar(opts[key]))) throw new Error('Invalid plugin option.');
          parts.push(key + '=' + opts[key]);
        }
        if (enabled(opts.tls)) parts.push('tls');
        if (opts.mux === 'false') parts.push('mux=0');
        out.plugin = 'v2ray-plugin';
        out.plugin_opts = parts.join(';');
      } else if (p.plugin) throw new Error('Unsupported plugin.');
      if (p['udp-over-tcp'] && enabled(p['udp-over-tcp'])) out.udp_over_tcp = true;
      return out;
    }
    case 'vmess':
    case 'vless':
    case 'trojan': {
      out.type = p.type;
      if (p.type === 'trojan') out.password = scalar(p.password);
      else {
        out.uuid = scalar(p.uuid);
        if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(out.uuid)) throw new Error('Invalid UUID.');
      }
      if (p.type === 'vmess') {
        out.security = scalar(p.cipher || 'auto');
        out.alter_id = number(p.alterId || '0', 0, 65535);
      }
      if (p.type === 'vless' && p.flow) out.flow = scalar(p.flow);
      if (p['packet-encoding'] && p.type !== 'trojan') out.packet_encoding = scalar(p['packet-encoding']);
      if (p.type === 'trojan' || enabled(p.tls) || p['reality-opts']) out.tls = tlsOptions(p);
      const tr = transport(p);
      if (tr) out.transport = tr;
      return out;
    }
    case 'hysteria2':
    case 'hy2': {
      if (p.ports || p['hop-interval']) throw new Error('Port hopping is unsupported.');
      Object.assign(out, { type: 'hysteria2', password: scalar(p.password), tls: tlsOptions(p) });
      if (p.obfs) out.obfs = { type: scalar(p.obfs), password: scalar(p['obfs-password']) };
      return out;
    }
    default: throw new Error('Unsupported node type.');
  }
}

function parseSubscription(body) {
  let doc;
  try { doc = yaml.load(body, { schema, maxDepth: 40, maxTotalMergeKeys: 20000 }); } catch { /* Do not expose the YAML with credentials in parse errors. */ }
  if (!Array.isArray(doc?.proxies) || !doc.proxies.length) throw new Error('The link must return Clash YAML with a proxies list.');
  if (doc.proxies.length > 4096) throw new Error('The subscription contains too many nodes.');
  const nodes = [];
  const names = new Set();
  let totalSize = 0;
  for (const p of doc.proxies) {
    try {
      const name = scalar(p.name).trim();
      if (!name || name.length > 256 || names.has(name)) continue;
      const outbound = toOutbound(p);
      names.add(name);
      nodes.push({ name, outbound });
      totalSize += Buffer.byteLength(JSON.stringify(outbound));
    } catch { /* Other compatible nodes remain usable. */ }
    if (totalSize > MAX_BYTES * 2) throw new Error('The subscription contains too many nodes.');
  }
  if (!nodes.length) throw new Error('This subscription has no supported nodes.');
  return { nodes, skipped: doc.proxies.length - nodes.length };
}

function subscriptionUrl(input, base) {
  try {
    if (typeof input !== 'string' || !input.trim() || input.length > 8192) throw new Error();
    const url = new URL(input.trim(), base);
    if (url.protocol === 'https:' && !url.username && !url.password) return url;
  } catch { /* Use a message that cannot disclose the URL. */ }
  throw new Error('Enter a valid HTTPS subscription link.');
}

async function downloadSubscription(input, fetcher = fetch) {
  let url = subscriptionUrl(input);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    for (let hop = 0; hop < 6; hop++) {
      if (url.hostname === new URL(VPN_SOURCES.relay.endpoint).hostname) throw new Error();
      const response = await fetcher(url, { signal: controller.signal, redirect: 'manual', cache: 'no-store', headers: { 'User-Agent': 'clash-verge/WLSAPlus', Accept: 'application/yaml, text/yaml, text/plain, */*' } });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        url = subscriptionUrl(response.headers.get('location'), url);
        continue;
      }
      if (!response.ok || !response.body) throw new Error();
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > MAX_BYTES) throw new Error();
        chunks.push(chunk);
      }
      return Buffer.concat(chunks).toString('utf8');
    }
  } catch { /* Fetch errors may include the URL or response body. */ }
  finally { clearTimeout(timeout); controller.abort(); }
  throw new Error('Could not download the subscription. Check the link and try again.');
}

module.exports = { parseSubscription, downloadSubscription };
