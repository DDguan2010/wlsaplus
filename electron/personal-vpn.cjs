'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { downloadSubscription, parseSubscription } = require('./clash-subscription.cjs');

class PersonalVpn {
  constructor(file, encryption, download = downloadSubscription) {
    this.file = file;
    this.encryption = encryption;
    this.download = download;
  }

  async read() {
    let bytes;
    try { bytes = await fs.readFile(this.file); } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    try { return JSON.parse(this.encryption.decryptString(bytes)); } catch {
      throw new Error('Could not unlock the saved subscription. Import the link again.');
    }
  }

  async save(data) {
    if (!this.encryption.isEncryptionAvailable()) throw new Error('System credential encryption is unavailable.');
    const encrypted = this.encryption.encryptString(JSON.stringify(data));
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temporary = this.file + '.tmp';
    try {
      await fs.writeFile(temporary, encrypted, { mode: 0o600 });
      await fs.rename(temporary, this.file);
    } finally { await fs.rm(temporary, { force: true }); }
    return this.summary(data);
  }

  summary(data) {
    return { nodes: data?.nodes.map(node => node.name) ?? [], selected: data?.selected ?? '', skipped: data?.skipped ?? 0 };
  }

  async import(link) {
    // An explicit new link can also replace a profile that the OS can no longer decrypt.
    const previous = link ? await this.read().catch(() => null) : await this.read();
    const url = link || previous?.url;
    if (!url) throw new Error('Enter a valid HTTPS subscription link.');
    const { nodes, skipped } = parseSubscription(await this.download(url));
    let selected = nodes[0].name;
    if (previous?.url === url) selected = nodes.some(n => n.name === previous.selected) ? previous.selected : '';
    return this.save({ url, nodes, selected, skipped });
  }

  async select(name) {
    const data = await this.read();
    if (!data?.nodes.some(node => node.name === name)) throw new Error('Select an available subscription node.');
    return this.save({ ...data, selected: name });
  }

  async selectedNode() {
    const data = await this.read();
    const node = data?.nodes.find(node => node.name === data.selected);
    if (!node) throw new Error('Select an available subscription node.');
    return node;
  }
}

module.exports = { PersonalVpn };
