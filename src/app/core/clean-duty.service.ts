import { Injectable, inject, signal } from '@angular/core';
import { CredentialVault } from './credential-vault.service';
import { PlatformService, WEB_POWERSCHOOL_GATEWAY, WEB_POWERSCHOOL_ORIGIN } from './platform.service';

export interface DutyPost {
  day: string;
  class: number;
  note: string;
  photo: string;
  version: number;
  likes: number;
  liked: number;
  comments: number;
}
export interface DutyFeed {
  today: string;
  selected: number | null;
  posts: DutyPost[];
  next: string | null;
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
      throw new DutyError(0, 'Clean Duty is temporarily unavailable.');
    }
    if (!response.ok) {
      if (response.status === 401) {
        this.token = '';
        this.user.set(null);
      }
      const body = await response.json().catch(() => ({}));
      throw new DutyError(response.status, body.error || 'Clean Duty is temporarily unavailable.');
    }
    return response.json() as Promise<T>;
  }
}

export async function prepareDutyPhoto(file: File): Promise<string> {
  if (!/^image\/(jpeg|png|webp|avif|heic|heif)$/i.test(file.type) || file.size > 32 * 1024 * 1024)
    throw new Error('Choose a photo your device can open, under 32 MB.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => {
      throw new Error('Choose a photo your device can open, under 32 MB.');
    });
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This device could not prepare the photo.');
    for (const max of [1600, 1400, 1200, 1024]) {
      const scale = Math.min(1, max / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.86, 0.78, 0.7]) {
        const encoded = canvas.toDataURL('image/jpeg', quality).split(',')[1];
        if (encoded && encoded.length <= Math.floor((512 * 1024) / 3) * 4) return encoded;
      }
    }
    throw new Error('The photo is too large.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
