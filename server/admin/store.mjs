import { normalizeFeatureFlags } from '../../src/featureFlagDefinitions.js';
import '../env.mjs';
import { mkdir, readFile, writeFile, rename, rm, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export class AdminStore {
  constructor(directory) {
    this.directory = resolve(directory);
    this.queue = Promise.resolve();
  }
  async read() {
    try {
      const state = JSON.parse(await readFile(join(this.directory, 'state.json'), 'utf8'));
      return { ...state, flags: normalizeFeatureFlags(state.flags) };
    }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return { flags: normalizeFeatureFlags(), staged: [], active: {}, pushes: [] };
    }
  }
  // Serialize writers; one atomic manifest replacement commits the whole push.
  mutate(callback) {
    const operation = this.queue.then(async () => {
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      const state = await this.read();
      const result = await callback(state);
      const temporary = join(this.directory, `${randomUUID()}.tmp`);
      try {
        await writeFile(temporary, JSON.stringify(state, null, 2), { mode: 0o600 });
        await rename(temporary, join(this.directory, 'state.json'));
      } finally { await rm(temporary, { force: true }); }
      return result;
    });
    this.queue = operation.catch(() => {});
    return operation;
  }
  async getFeatureFlag(key) { return (await this.read()).flags[key] === true; }
  setFlags(flags) { return this.mutate(state => Object.assign(state.flags, flags)); }
  stage({ kind, key, value, content }) {
    return this.mutate(async state => {
      const item = { id: randomUUID(), kind, key, stagedAt: new Date().toISOString() };
      if (kind === 'file') {
        await mkdir(join(this.directory, 'staging'), { recursive: true, mode: 0o700 });
        await writeFile(join(this.directory, 'staging', item.id), content, { mode: 0o600 });
        item.size = content.length;
      } else { item.value = value; }
      state.staged.push(item);
      return item;
    });
  }
  push(ids) {
    return this.mutate(async state => {
      const items = ids.map(id => state.staged.find(item => item.id === id));
      if (items.some(item => !item)) throw Object.assign(new Error('A staged item no longer exists. Refresh and try again.'), { status: 409 });
      const keys = items.map(item => `${item.kind}:${item.key}`);
      if (new Set(keys).size !== keys.length) throw Object.assign(new Error('Push only one draft per key at a time.'), { status: 409 });
      const pushedAt = new Date().toISOString();
      await mkdir(join(this.directory, 'production'), { recursive: true, mode: 0o700 });
      for (const item of items) {
        if (item.kind === 'file') await copyFile(join(this.directory, 'staging', item.id), join(this.directory, 'production', item.id));
        state.active[`${item.kind}:${item.key}`] = { ...item, status: 'active', pushedAt };
      }
      state.staged = state.staged.filter(item => !ids.includes(item.id));
      const push = { id: randomUUID(), pushedAt, items: items.map(({ id, kind, key }) => ({ id, kind, key })) };
      state.pushes.push(push);
      return push;
    });
  }
}
export const adminStore = new AdminStore(process.env.ADMIN_DATA_DIR || resolve('admin-data'));
export const getFeatureFlag = key => adminStore.getFeatureFlag(key);
export async function getProductionConfig(key) { return (await adminStore.read()).active[`config:${key}`]?.value; }
export async function getProductionFile(key) {
  const item = (await adminStore.read()).active[`file:${key}`];
  return item ? readFile(join(adminStore.directory, 'production', item.id)) : undefined;
}
