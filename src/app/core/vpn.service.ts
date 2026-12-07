import { Injectable, inject, signal } from '@angular/core';
import { PlatformService } from './platform.service';
import { WlsaTools } from './native-tools';
import type { VpnConnectionMode, VpnStatus, VpnSubscription } from './models';
import { VPN_SOURCES, vpnSource } from './vpn-sources';

const IDLE: VpnStatus = { state: 'idle', message: 'Ready', connectedAt: null, mode: 'unavailable' };

@Injectable({ providedIn: 'root' })
export class VpnService {
  private readonly platform = inject(PlatformService);
  readonly status = signal<VpnStatus>(this.platform.info.supportsVpn ? IDLE : { ...IDLE, state: 'unavailable', message: 'Available in the desktop and Android apps.' });
  readonly mode = signal<VpnConnectionMode>(this.readMode());
  readonly sources = VPN_SOURCES;
  readonly sourceId = signal<string>(this.readSource());
  readonly subscription = signal<VpnSubscription>({ nodes: [], selected: '', skipped: 0 });
  readonly editing = signal(false);
  readonly subscriptionError = signal('');

  constructor() {
    if (window.wlsaplus) {
      void window.wlsaplus.vpn.status().then((status) => this.applyStatus(status));
      window.wlsaplus.vpn.onStatus((status) => this.applyStatus(status));
      if (this.platform.info.supportsVpn) void this.updateSubscription(() => window.wlsaplus!.vpn.subscription());
    } else if (this.platform.info.kind === 'android') {
      this.status.set({ ...IDLE, mode: 'external-client', message: 'Ready to open a compatible VPN client.' });
    }
  }

  async connect(): Promise<void> {
    if (window.wlsaplus) {
      this.status.set({ ...this.status(), state: 'connecting', message: `Connecting to ${vpnSource(this.sourceId()).name}...`, mode: this.mode(), sourceId: this.sourceId(), requiresElevation: false });
      try {
        this.applyStatus(await window.wlsaplus.vpn.connect(this.mode(), this.sourceId()));
      } catch (error) {
        this.status.set({
          ...this.status(),
          state: 'error',
          message: error instanceof Error ? error.message : 'Could not request administrator access.',
          requiresElevation: this.platform.info.os === 'windows' && this.mode() === 'full-tunnel',
        });
      }
      return;
    }
    if (this.platform.info.kind === 'android') {
      this.status.set({ ...this.status(), state: 'connecting', message: 'Opening VPN client...' });
      try {
        const source = vpnSource('relay');
        const url = `${source.endpoint}?format=clash&protocol=2`;
        await WlsaTools.importVpn({ url, name: source.name });
        this.status.set({ state: 'delegated', message: `${source.name} opened in your VPN client.`, connectedAt: null, mode: 'external-client', sourceId: source.id });
      } catch (error) {
        this.status.set({ state: 'error', message: error instanceof Error ? error.message : 'No compatible VPN client is installed.', connectedAt: null, mode: 'external-client' });
      }
    }
  }

  async disconnect(): Promise<void> {
    if (!window.wlsaplus) return;
    this.status.set({ ...this.status(), state: 'disconnecting', message: 'Disconnecting...' });
    this.applyStatus(await window.wlsaplus.vpn.disconnect());
  }

  setSource(sourceId: string): void {
    const source = vpnSource(sourceId);
    this.sourceId.set(source.id);
    localStorage.setItem('wlsaplus:vpn-source', source.id);
    if (this.status().state === 'error') this.status.set({ ...IDLE, mode: this.mode() });
  }

  async importSubscription(url?: string): Promise<boolean> {
    return this.updateSubscription(() => window.wlsaplus!.vpn.importSubscription(url));
  }

  async selectNode(node: string): Promise<void> {
    await this.updateSubscription(() => window.wlsaplus!.vpn.selectNode(node));
  }

  private async updateSubscription(request: () => Promise<VpnSubscription>): Promise<boolean> {
    if (this.editing()) return false;
    this.editing.set(true);
    this.subscriptionError.set('');
    try {
      this.subscription.set(await request());
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not load the subscription.';
      this.subscriptionError.set(message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
      return false;
    } finally {
      this.editing.set(false);
    }
  }

  async restartElevated(): Promise<void> {
    if (!window.wlsaplus) return;
    this.status.set({ ...this.status(), state: 'connecting', message: 'Requesting administrator access...', mode: this.mode(), requiresElevation: false });
    try {
      this.applyStatus(await window.wlsaplus.vpn.restartElevated(this.mode(), this.sourceId()));
    } catch (error) {
      this.status.set({ ...this.status(), state: 'error', message: error instanceof Error ? error.message : 'Could not restart with administrator access.', requiresElevation: true });
    }
  }

  private applyStatus(status: VpnStatus): void {
    this.status.set(status);
    if (status.state !== 'idle' && status.mode === 'full-tunnel') this.mode.set(status.mode);
    if (status.sourceId && ['connecting', 'connected'].includes(status.state)) this.sourceId.set(vpnSource(status.sourceId).id);
  }

  private readMode(): VpnConnectionMode {
    return 'full-tunnel';
  }

  private readSource(): string {
    return this.platform.info.kind === 'electron' ? vpnSource(localStorage.getItem('wlsaplus:vpn-source') || '').id : 'relay';
  }
}
