import { AMIIBOLINK_DEVICE_NAME_PREFIX } from './amiibolink';
import { PixlBleClient } from './pixlClient';
import { NUS_SERVICE_UUID } from './protocol';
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

/**
 * Unified device picker: the OLED advertises "Pixl.js" while running the file-transfer
 * app and "amiibolink" while running the AmiiboLink app (same NUS service for both).
 * The picker therefore shows the device no matter which app is active; callers route
 * by device.name afterwards (isAmiibolinkDeviceName).
 */
export async function requestSmartDevice(): Promise<BluetoothDevice> {
  if (typeof navigator === 'undefined' || !navigator.bluetooth) {
    throw new Error('当前浏览器不支持 Web Bluetooth');
  }
  return navigator.bluetooth.requestDevice({
    filters: [{ services: [NUS_SERVICE_UUID] }, { namePrefix: AMIIBOLINK_DEVICE_NAME_PREFIX }],
    optionalServices: [NUS_SERVICE_UUID],
  });
}

/** True when the advertised name says the device is running the AmiiboLink app. */
export function isAmiibolinkDeviceName(name: string | null | undefined): boolean {
  return /amiibolink/i.test(name ?? '');
}

export class WebBluetoothAdapter implements DeviceAdapter {
  readonly kind = 'ble' as const;
  hooks: AdapterHooks = {};
  private readonly client = new PixlBleClient();
  private readonly presetDevice: BluetoothDevice | null;

  constructor(presetDevice?: BluetoothDevice) {
    this.presetDevice = presetDevice ?? null;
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
    // client.connect() calls navigator.bluetooth.requestDevice synchronously before its
    // first await (unless a preset device from the unified picker is used, which needs
    // no gesture because the gesture was consumed by requestSmartDevice already).
    return this.client.connect(this.presetDevice ?? undefined);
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
