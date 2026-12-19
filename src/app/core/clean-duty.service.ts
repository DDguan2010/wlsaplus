import { Injectable, inject, signal } from '@angular/core';
import { CredentialVault } from './credential-vault.service';
import { PlatformService, WEB_POWERSCHOOL_GATEWAY, WEB_POWERSCHOOL_ORIGIN } from './platform.service';

export interface AlbumPhoto {
  photo: string;
  date: string;
  event: string;
  highlight: string;
}
export interface DutyPost {
  month: string;
  class: number;
  photos: AlbumPhoto[];
  owned: boolean;
  version: number;
  likes: number;
  liked: number;
  comments: number;
}
export interface DutyFeed {
  today: string;
  firstMonth: string;
  month: string;
  open: boolean;
  selected: number | null;
  posts: DutyPost[];
}
export interface DutyComment {
  id: number;
  author: string | null;
  body: string;
  created: number;
}
export interface DutyThread {
  items: DutyComment[];
  next: number | null;
}
interface DutySession { token: string; expires: number; displayName: string | null; }
export class DutyError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
@Injectable()
export class CleanDutyService {
  private readonly vault = inject(CredentialVault);
  private readonly platform = inject(PlatformService);
  private token = '';
  private expires = 0;
  private renewal?: Promise<void>;
  readonly user = signal<{ displayName: string | null } | null>(null);
  readonly base = WEB_POWERSCHOOL_GATEWAY + '/api/cleanduty';

  async authenticate(): Promise<void> {
    const saved = await this.vault.get();
    if (!saved || new URL(saved.schoolUrl).origin !== WEB_POWERSCHOOL_ORIGIN) {
      this.token = '';
      this.user.set(null);
      return;
    }
    let result: DutySession | undefined;
    if (this.platform.info.kind === 'web' && location.origin === 'https://wlsap.02studio.xyz') {
      try {
        result = await this.send<DutySession>('/session', 'POST', {}, 'include');
      } catch (err) {
        if (!(err instanceof DutyError && err.status === 401)) throw err;
      }
    }
    // The gateway checks a fresh school login when the web session expired or
    // the native app's PowerSchool cookies belong to a different cookie jar.
    result ??= await this.send<DutySession>('/session', 'POST', { username: saved.username, password: saved.password });
    this.token = result.token;
    this.expires = result.expires;
    this.user.set({ displayName: result.displayName });
  }
  async send<T>(
    path: string,
    method = 'GET',
    data?: unknown,
    credentials: RequestCredentials = 'omit',
  ): Promise<T> {
    if (path !== '/session' && this.token && Date.now() + 5000 >= this.expires) {
      this.renewal ??= this.authenticate().finally(() => {
        this.renewal = undefined;
      });
      await this.renewal;
    }
    const headers: Record<string, string> = {};
    if (this.token) headers['Authorization'] = 'Bearer ' + this.token;
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    let response: Response;
    try {
      response = await fetch(this.base + path, {
        method,
        headers,
        credentials,
        body: data === undefined ? undefined : JSON.stringify(data),
        signal: AbortSignal.timeout(45000),
      });
    } catch {
      throw new DutyError(0, 'Class albums are temporarily unavailable.');
    }
    if (!response.ok) {
      if (response.status === 401) {
        this.token = '';
        this.user.set(null);
      }
      const body = await response.json().catch(() => ({}));
      throw new DutyError(response.status, body.error || 'Class albums are temporarily unavailable.');
    }
    return response.json() as Promise<T>;
  }
}

export async function prepareDutyPhoto(file: File): Promise<string> {
  const unsupported = 'Choose a photo your device can open.';
  if (file.type && !/^image\/(jpeg|png|webp|avif|heic|heif)$/i.test(file.type)) throw new Error(unsupported);
  const maxBytes = 512 * 1024;
  const image = new Image();
  const url = URL.createObjectURL(file);
  let bitmap: ImageBitmap | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error(unsupported));
      image.src = url;
    });
    const ratio = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * ratio));
    const height = Math.max(1, Math.round(image.naturalHeight * ratio));
    if (ratio < 1 && typeof createImageBitmap === 'function') {
      // Let the decoder downsample large originals before drawing them on a phone.
      bitmap = await createImageBitmap(file, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' })
        .catch(() => undefined);
    }
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This device could not prepare the photo.');
    for (let scale = 1; ; scale *= 0.8) {
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap ?? image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.86, 0.78, 0.7]) {
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
        if (!blob || blob.type !== 'image/jpeg') throw new Error('This device could not prepare the photo.');
        if (blob.size <= maxBytes) {
          return await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve((reader.result as string).split(',')[1]);
            reader.onerror = () => reject(new Error('This device could not prepare the photo.'));
            reader.readAsDataURL(blob);
          });
        }
      }
      if (canvas.width === 1 && canvas.height === 1) throw new Error('This device could not prepare the photo.');
    }
  } finally {
    bitmap?.close();
    URL.revokeObjectURL(url);
  }
}
