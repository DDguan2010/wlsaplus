import { HashLocationStrategy, PlatformLocation } from '@angular/common';
import { Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';

@Injectable()
export class PublicLocation extends HashLocationStrategy {
  private readonly web =
    !window.wlsaplus && !Capacitor.isNativePlatform() && /^https?:$/.test(location.protocol);
  constructor(private readonly platform: PlatformLocation) {
    super(platform, '');
  }

  override path(): string {
    const hash = super.path();
    if (this.web && !hash && /^\/(?:highlights|cleanduty)\/?$/.test(this.platform.pathname))
      return this.platform.pathname.replace(/\/$/, '');
    return hash;
  }
  override prepareExternalUrl(path: string): string {
    if (!this.web) return super.prepareExternalUrl(path);
    if (path === '/highlights') return path;
    return '/' + (super.prepareExternalUrl(path) || '#/');
  }
}
