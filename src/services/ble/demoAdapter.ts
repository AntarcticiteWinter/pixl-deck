import { CMD, VfsCommandError, validateRemotePath } from './protocol';
import type { AdapterHooks, DeviceAdapter, DeviceInfo, DriveInfo, MetaUpdate, MetaUpdateResult, RemoteEntry, RemoteMeta } from './types';

interface DemoFileNode {
  type: 'file';
  name: string;
  data: Uint8Array;
  meta: RemoteMeta;
  mtime: number;
}

interface DemoDirNode {
  type: 'dir';
  name: string;
  meta: RemoteMeta;
  mtime: number;
}

type DemoNode = DemoFileNode | DemoDirNode;

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const EMPTY_META = (): RemoteMeta => ({ flags: 0, notes: '', head: null, tail: null });

function normalizePath(path: string): string {
  const match = /^([A-Za-z]):(.*)$/.exec(path.trim());
  if (!match) throw new VfsCommandError(CMD.DIR_READ, 1);
  const drive = match[1].toUpperCase();
  let rest = match[2].replace(/\\/g, '/').replace(/\/+/g, '/');
  if (!rest.startsWith('/')) rest = `/${rest}`;
  if (rest.length > 1 && rest.endsWith('/')) rest = rest.slice(0, -1);
  return `${drive}:${rest}`;
}

function parentOf(path: string): string | null {
  const norm = normalizePath(path);
  if (/^[A-Z]:\/$/.test(norm)) return null;
  if (/^[A-Z]:\/[^/]+$/.test(norm)) return `${norm.slice(0, 1)}:/`;
  const idx = norm.lastIndexOf('/');
  return norm.slice(0, idx);
}

function baseName(path: string): string {
  const norm = normalizePath(path);
  if (/^[A-Z]:\/$/.test(norm)) return norm.slice(0, 2);
  return norm.slice(norm.lastIndexOf('/') + 1);
}

/**
 * In-browser simulated Pixl.js device. Implements the same VFS semantics as the firmware
 * (drive labels, Fixed directory, 0x16 listing, 0x12/0x13/0x14/0x15 open/close/read/write,
 * 0x1A metadata) so the whole UI and safety state machine work without hardware.
 */
export class DemoAdapter implements DeviceAdapter {
  readonly kind = 'demo' as const;
  hooks: AdapterHooks = {};
  private connectedFlag = false;
  private session = 0;
  private nodes = new Map<string, DemoNode>();

  constructor() {
    this.seed();
  }

  get connected(): boolean {
    return this.connectedFlag;
  }

  get maxChunkSize(): number {
    return 242;
  }

  private key(path: string): string {
    return normalizePath(path);
  }

  private seed(): void {
    const now = Date.now();
    this.nodes.clear();
    this.nodes.set('E:/', { type: 'dir', name: 'E:', meta: EMPTY_META(), mtime: now });
    this.nodes.set('I:/', { type: 'dir', name: 'I:', meta: EMPTY_META(), mtime: now });
    this.nodes.set('E:/Fixed', { type: 'dir', name: 'Fixed', meta: EMPTY_META(), mtime: now });
    this.nodes.set('E:/amiibo', { type: 'dir', name: 'amiibo', meta: EMPTY_META(), mtime: now });
    this.nodes.set('E:/settings.bin', {
      type: 'file',
      name: 'settings.bin',
      data: new Uint8Array(24),
      meta: { flags: 1, notes: '', head: null, tail: null },
      mtime: now,
    });
    // Simulated device-side dumps for experimenting with "pick an existing .bin on device".
    // These are zero-filled placeholders held only in browser memory, never real card dumps.
    for (const name of ['demo_mario.bin', 'demo_zelda.bin']) {
      this.nodes.set(`E:/amiibo/${name}`, {
        type: 'file',
        name,
        data: new Uint8Array(540),
        meta: { flags: 0, notes: 'Demo placeholder', head: null, tail: null },
        mtime: now,
      });
    }
  }

  async connect(): Promise<void> {
    await delay(420);
    if (this.connectedFlag) return;
    this.session += 1;
    this.connectedFlag = true;
    this.hooks.onLog?.('Demo 设备已连接（模拟 Pixl.js OLED，固件 2.16.0）');
  }

  async disconnect(): Promise<void> {
    if (!this.connectedFlag) return;
    this.session += 1;
    this.connectedFlag = false;
    this.hooks.onLog?.('Demo 设备已断开');
    this.hooks.onDisconnected?.('Demo 设备已断开');
  }

  private assertConnected(): void {
    if (!this.connectedFlag) throw new Error('Demo 设备未连接');
  }

  private log(line: string): void {
    console.debug(`[demo] ${line}`);
    this.hooks.onLog?.(line);
  }

  async getVersion(): Promise<DeviceInfo> {
    this.assertConnected();
    await delay(90);
    return {
      version: '2.16.0',
      bleAddress: 'DE:MO:00:00:00:01',
      board: 'Pixl.js OLED (Demo)',
      flashId: 'EF4017',
      build: 'demo',
      maxChunkSize: this.maxChunkSize,
    };
  }

  async listDrives(): Promise<DriveInfo[]> {
    this.assertConnected();
    await delay(120);
    let usedExt = 0;
    for (const [key, node] of this.nodes) {
      if (key.startsWith('E:/') && node.type === 'file') usedExt += node.data.length;
    }
    const totalExt = 8 * 1024 * 1024;
    const totalInt = 320 * 1024;
    return [
      { status: 0, available: true, label: 'I', name: 'Internal Flash', totalBytes: totalInt, freeBytes: 200 * 1024 },
      { status: 0, available: true, label: 'E', name: 'External Flash', totalBytes: totalExt, freeBytes: Math.max(0, totalExt - usedExt) },
    ];
  }

  async listDir(path: string): Promise<RemoteEntry[]> {
    this.assertConnected();
    validateRemotePath(path, 'folder');
    const dir = this.key(path);
    await delay(140);
    const dirNode = this.nodes.get(dir);
    if (!dirNode || dirNode.type !== 'dir') throw new VfsCommandError(CMD.DIR_READ, 1);
    const prefix = dir.endsWith('/') ? dir : `${dir}/`;
    const entries: RemoteEntry[] = [];
    for (const [key, node] of this.nodes) {
      if (key === dir || !key.startsWith(prefix)) continue;
      const remainder = key.slice(prefix.length);
      if (remainder.includes('/')) continue;
      entries.push({
        name: node.name,
        size: node.type === 'file' ? node.data.length : 0,
        type: node.type,
        meta: { ...node.meta },
      });
    }
    entries.sort((a, b) => Number(a.type === 'file') - Number(b.type === 'file') || a.name.localeCompare(b.name));
    return entries;
  }

  async createDir(path: string): Promise<void> {
    this.assertConnected();
    validateRemotePath(path, 'folder');
    const dir = this.key(path);
    await delay(130);
    if (this.nodes.has(dir)) throw new VfsCommandError(CMD.DIR_CREATE, 1);
    const parent = parentOf(dir);
    const parentNode = parent ? this.nodes.get(parent) : null;
    if (!parentNode || parentNode.type !== 'dir') throw new VfsCommandError(CMD.DIR_CREATE, 1);
    this.nodes.set(dir, { type: 'dir', name: baseName(dir), meta: EMPTY_META(), mtime: Date.now() });
    this.log(`创建目录 ${dir}`);
  }

  async removePath(path: string): Promise<void> {
    this.assertConnected();
    validateRemotePath(path, 'folder');
    const key = this.key(path);
    await delay(120);
    const node = this.nodes.get(key);
    if (!node) throw new VfsCommandError(CMD.REMOVE, 1);
    if (node.type === 'dir') {
      const prefix = `${key}/`;
      for (const existing of this.nodes.keys()) {
        if (existing.startsWith(prefix)) throw new VfsCommandError(CMD.REMOVE, 1);
      }
    }
    this.nodes.delete(key);
    this.log(`删除 ${key}`);
  }

  async renamePath(oldPath: string, newPath: string): Promise<void> {
    this.assertConnected();
    const from = this.key(oldPath);
    const to = this.key(newPath);
    await delay(180);
    const node = this.nodes.get(from);
    if (!node) throw new VfsCommandError(CMD.RENAME, 1);
    if (this.nodes.has(to)) throw new VfsCommandError(CMD.RENAME, 1);
    if (parentOf(from) !== parentOf(to)) throw new VfsCommandError(CMD.RENAME, 1);
    if (node.type === 'dir') {
      const prefix = `${from}/`;
      const moves: Array<[string, DemoNode]> = [];
      for (const [key, child] of this.nodes) {
        if (key === from || key.startsWith(prefix)) moves.push([key, child]);
      }
      for (const [key] of moves) this.nodes.delete(key);
      for (const [key, child] of moves) {
        const target = to + key.slice(from.length);
        if (key === from) child.name = baseName(to);
        this.nodes.set(target, child);
      }
    } else {
      node.name = baseName(to);
      this.nodes.delete(from);
      this.nodes.set(to, node);
    }
    this.log(`重命名 ${from} → ${to}`);
  }

  async readFile(path: string): Promise<Uint8Array> {
    this.assertConnected();
    validateRemotePath(path, 'file');
    const key = this.key(path);
    const node = this.nodes.get(key);
    if (!node || node.type !== 'file') throw new VfsCommandError(CMD.FILE_OPEN, 1);
    const session = this.session;
    await delay(160);
    if (session !== this.session) throw new Error('Demo 设备已断开');
    this.log(`读取 ${key}（${node.data.length}B）`);
    return node.data.slice();
  }

  async writeFile(path: string, data: Uint8Array, onProgress?: (written: number, total: number) => void): Promise<void> {
    this.assertConnected();
    validateRemotePath(path, 'file');
    const key = this.key(path);
    const parent = parentOf(key);
    const parentNode = parent ? this.nodes.get(parent) : null;
    if (!parentNode || parentNode.type !== 'dir') throw new VfsCommandError(CMD.FILE_OPEN, 1);
    const session = this.session;
    this.log(`写入 ${key}（${data.length}B，模拟 242B 分片）`);
    await delay(140);
    const total = data.length;
    let offset = 0;
    while (offset < total) {
      if (session !== this.session) throw new Error('Demo 设备已断开');
      offset = Math.min(offset + this.maxChunkSize, total);
      onProgress?.(offset, total);
      await delay(total > 2000 ? 55 : 90);
    }
    if (total === 0) onProgress?.(0, 0);
    const existing = this.nodes.get(key);
    const meta = existing && existing.type === 'file' ? existing.meta : EMPTY_META();
    this.nodes.set(key, { type: 'file', name: baseName(key), data: data.slice(), meta, mtime: Date.now() });
  }

  async updateMeta(path: string, meta: MetaUpdate): Promise<MetaUpdateResult> {
    this.assertConnected();
    validateRemotePath(path, 'file');
    const key = this.key(path);
    const node = this.nodes.get(key);
    await delay(80);
    if (!node || node.type !== 'file') return { ok: false, status: 1, error: '文件不存在' };
    if (meta.flags !== undefined) node.meta.flags = meta.flags;
    if (meta.notes !== undefined) node.meta.notes = meta.notes;
    if (meta.head !== undefined && meta.tail !== undefined) {
      node.meta.head = meta.head >>> 0;
      node.meta.tail = meta.tail >>> 0;
    }
    // Simulate a firmware that does not implement 0x1A when someone wants to test the warning path.
    return { ok: true, status: 0 };
  }
}
