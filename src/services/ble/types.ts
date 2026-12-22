export type AdapterKind = 'ble' | 'demo';

export interface DeviceInfo {
  version: string;
  bleAddress: string;
  board?: string;
  flashId?: string;
  build?: string;
  /** negotiated max data bytes per 0x15 write frame (242 / 177 / 15) */
  maxChunkSize: number;
}

export interface DriveInfo {
  status: number;
  available: boolean;
  label: string;
  name: string;
  totalBytes: number;
  freeBytes: number;
}

export interface RemoteMeta {
  flags: number;
  notes: string;
  head: number | null;
  tail: number | null;
}

export interface RemoteEntry {
  name: string;
  size: number;
  type: 'file' | 'dir';
  meta: RemoteMeta;
}

export interface AdapterHooks {
  onDisconnected?: (reason: string) => void;
  onLog?: (line: string) => void;
}

export interface MetaUpdate {
  flags?: number;
  notes?: string;
  head?: number;
  tail?: number;
}

export interface MetaUpdateResult {
  ok: boolean;
  status: number;
  error?: string;
}

export interface DeviceAdapter {
  readonly kind: AdapterKind;
  readonly connected: boolean;
  readonly maxChunkSize: number;
  hooks: AdapterHooks;

  /** Must call navigator.bluetooth.requestDevice synchronously before any await. */
  connect(): Promise<void>;
  disconnect(): Promise<void>;

  getVersion(): Promise<DeviceInfo>;
  listDrives(): Promise<DriveInfo[]>;
  listDir(path: string): Promise<RemoteEntry[]>;
  createDir(path: string): Promise<void>;
  removePath(path: string): Promise<void>;
  renamePath(oldPath: string, newPath: string): Promise<void>;

  /** Opens with READONLY (0x08), streams 0x14 chunks, always closes. */
  readFile(path: string): Promise<Uint8Array>;
  /** Opens with CREATE|TRUNC|WRITEONLY (0x16), writes 0x15 frames, closes. Caller must prevent overwrite. */
  writeFile(path: string, data: Uint8Array, onProgress?: (written: number, total: number) => void): Promise<void>;
  /** 0x1A: resolves with status instead of throwing on non-zero device status. */
  updateMeta(path: string, meta: MetaUpdate): Promise<MetaUpdateResult>;
}
