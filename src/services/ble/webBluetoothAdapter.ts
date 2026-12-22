import { PixlBleClient } from './pixlClient';
import type { AdapterHooks, DeviceAdapter, DeviceInfo, DriveInfo, MetaUpdate, MetaUpdateResult, RemoteEntry } from './types';

/** Web Bluetooth requires a Chromium browser and a secure context (HTTPS or localhost). */
export function isWebBluetoothSupported(): boolean {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return false;
  return Boolean(navigator.bluetooth) && window.isSecureContext;
}

export type UnsupportedReason = 'insecure-context' | 'no-api' | null;

export function getWebBluetoothUnsupportedReason(): UnsupportedReason {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return 'no-api';
  if (!window.isSecureContext) return 'insecure-context';
  if (!navigator.bluetooth) return 'no-api';
  return null;
}

export class WebBluetoothAdapter implements DeviceAdapter {
  readonly kind = 'ble' as const;
  hooks: AdapterHooks = {};
  private readonly client = new PixlBleClient();

  constructor() {
    this.client.hooks = {
      onLog: (line) => this.hooks.onLog?.(line),
      onDisconnected: (reason) => this.hooks.onDisconnected?.(reason),
    };
  }

  get connected(): boolean {
    return this.client.connected;
  }

  get maxChunkSize(): number {
    return this.client.maxChunkSize;
  }

  connect(): Promise<void> {
    // client.connect() calls navigator.bluetooth.requestDevice synchronously before its first await.
    return this.client.connect();
  }

  async disconnect(): Promise<void> {
    this.client.disconnect();
  }

  getVersion(): Promise<DeviceInfo> {
    return this.client.getVersion();
  }

  listDrives(): Promise<DriveInfo[]> {
    return this.client.listDrives();
  }

  listDir(path: string): Promise<RemoteEntry[]> {
    return this.client.listDir(path);
  }

  createDir(path: string): Promise<void> {
    return this.client.createDir(path);
  }

  removePath(path: string): Promise<void> {
    return this.client.removePath(path);
  }

  renamePath(oldPath: string, newPath: string): Promise<void> {
    return this.client.renamePath(oldPath, newPath);
  }

  readFile(path: string): Promise<Uint8Array> {
    return this.client.readFileData(path);
  }

  writeFile(path: string, data: Uint8Array, onProgress?: (written: number, total: number) => void): Promise<void> {
    return this.client.writeFileData(path, data, onProgress);
  }

  updateMeta(path: string, meta: MetaUpdate): Promise<MetaUpdateResult> {
    return this.client.updateMeta(path, meta);
  }
}
