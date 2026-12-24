export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface UpdateNotice {
  version: string;
  platform: 'windows' | 'macos' | 'linux';
  downloadUrl: string;
  fileName: string | null;
  releaseNotes: string | null;
}

export interface PgLensWindowBridge {
  isDesktop: true;
  platform: 'win32' | 'darwin' | 'linux' | string;
  minimize(): void;
  toggleMaximize(): Promise<boolean>;
  close(): void;
  isMaximized(): Promise<boolean>;
  getBounds(): Promise<WindowBounds | null>;
  setBounds(bounds: WindowBounds): void;
  onMaximizeChange(callback: (maximized: boolean) => void): () => void;
  getVersion(): Promise<string>;
  checkForUpdates(): void;
  getPendingUpdate(): Promise<UpdateNotice | null>;
  openUpdateDownload(url: string): void;
  onUpdateAvailable(callback: (notice: UpdateNotice) => void): () => void;
}

declare global {
  interface Window {
    pglensWindow?: PgLensWindowBridge;
  }
}

export {};
