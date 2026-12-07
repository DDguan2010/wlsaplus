import { TranslatePipe, LocalizedDatePipe } from '../core/i18n.service';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { PlatformService } from '../core/platform.service';
import { VpnService } from '../core/vpn.service';

@Component({
  selector: 'app-vpn-page',
  imports: [TranslatePipe, LocalizedDatePipe, RouterLink, MatButtonModule, MatProgressSpinnerModule],
  template: `
    <div class="page tool-page">
      <header class="page-header"><a class="back icon-button" routerLink="/tools" [attr.aria-label]="'Back to tools' | t"><span class="material-symbols-rounded">arrow_back</span></a><div><h1 class="page-title">VPN</h1></div><span class="spacer"></span><a mat-stroked-button class="guide-link" [href]="guideUrl" target="_blank" rel="noopener noreferrer" (click)="openGuide($event)"><span class="material-symbols-rounded">help</span>{{ 'How to use' | t }}</a></header>
      @if (platform.info.kind === 'electron' && (platform.info.os === 'windows' || platform.info.os === 'macos')) {
        <div class="mode-row"><span class="material-symbols-rounded">devices</span>{{ 'Full device tunnel' | t }}</div>
        <section class="subscription surface">
          <label>{{ 'Subscription source' | t }}
            <select [disabled]="locked()" (change)="setSource($event)">
              @for (source of vpn.sources; track source.id) {
                <option [value]="source.id" [selected]="vpn.sourceId() === source.id">{{ source.name | t }}</option>
              }
            </select>
          </label>
          @if (vpn.sourceId() === 'personal') {
            <div class="subscription-link">
              <label>{{ 'Clash subscription link' | t }}
                <input #link type="password" autocomplete="off" spellcheck="false" [disabled]="locked()" [value]="draft()"
                  [placeholder]="(vpn.subscription().nodes.length ? 'Saved link' : 'https://…') | t"
                  (input)="draft.set(link.value)" (keydown.enter)="loadSubscription()">
              </label>
              <button mat-stroked-button [disabled]="locked() || (!draft().trim() && !vpn.subscription().nodes.length)" (click)="loadSubscription()">
                {{ (vpn.editing() ? 'Loading…' : draft().trim() || !vpn.subscription().nodes.length ? 'Load nodes' : 'Refresh nodes') | t }}
              </button>
            </div>
            @if (vpn.subscription().nodes.length) {
              <label>{{ 'VPN node' | t }}
                <select #node [attr.aria-label]="'VPN node' | t" [disabled]="locked() || !!draft().trim()" (change)="selectNode(node)">
                  @if (!vpn.subscription().selected) { <option value="" selected disabled>{{ 'Choose a node' | t }}</option> }
                  @for (name of vpn.subscription().nodes; track name) {
                    <option [value]="name" [selected]="name === vpn.subscription().selected">{{ name }}</option>
                  }
                </select>
              </label>
              @if (vpn.subscription().skipped) { <p>{{ 'Skipped unsupported or duplicate nodes: {count}' | t:{count: vpn.subscription().skipped} }}</p> }
            }
            @if (vpn.subscriptionError()) { <p role="alert">{{ vpn.subscriptionError() | t }}</p> }
          }
          @if (status().state === 'connected') { <p>{{ 'Disconnect before changing subscriptions or nodes.' | t }}</p> }
        </section>
      }
      <section class="vpn-panel surface" [class.connected]="status().state === 'connected'">
        <div class="status-mark"><span class="material-symbols-rounded">{{ statusIcon() }}</span></div>
        <div class="status-copy"><span>{{ (statusLabel() | t) }}</span><h2>{{ (status().message | t) }}</h2>@if (status().connectedAt) { <time>{{ 'Connected {p0}' | t:{p0: (status().connectedAt | appDate:'HH:mm')} }}</time> }</div>
        @if (busy()) { <mat-spinner diameter="42"></mat-spinner> }
        @else if (status().state === 'connected') { <button mat-stroked-button (click)="vpn.disconnect()">{{ 'Disconnect' | t }}</button> }
        @else if (status().requiresElevation) { <button mat-flat-button [disabled]="personalNotReady()" (click)="vpn.restartElevated()">{{ 'Restart as administrator' | t }}</button> }
        @else { <button mat-flat-button (click)="vpn.connect()" [disabled]="status().state === 'unavailable' || personalNotReady()">{{ platform.info.kind === 'android' ? ('Open VPN client' | t) : ('Connect' | t) }}</button> }
      </section>
      @if (platform.info.os === 'windows' || platform.info.os === 'macos') {
        <div class="facts"><span><span class="material-symbols-rounded">shield</span>{{ 'Encrypted connection' | t }}</span><span><span class="material-symbols-rounded">device_hub</span>{{ 'TCP and UDP' | t }}</span><span><span class="material-symbols-rounded">dns</span>{{ 'Tunneled DNS' | t }}</span></div>
      } @else {
        <div class="facts"><span><span class="material-symbols-rounded">shield</span>{{ 'Encrypted connection' | t }}</span><span><span class="material-symbols-rounded">public</span>{{ 'VPN client' | t }}</span><span><span class="material-symbols-rounded">sync</span>{{ 'Automatic subscription' | t }}</span></div>
      }
      @if (platform.info.kind === 'android') { <p class="platform-note">{{ 'Android opens the WLSAPlus relay in an installed Clash-compatible client.' | t }}</p> }
      @if (platform.info.kind === 'web') { <p class="platform-note">{{ 'Install the Windows, macOS, or Android app to use VPN.' | t }}</p> }
    </div>
  `,
  styles: `
    .subscription { padding: 20px; display: grid; gap: 14px; margin-bottom: 14px; }
    .subscription label { display: grid; gap: 6px; min-width: 0; font-size: 13px; font-weight: 600; }
    .subscription input, .subscription select { box-sizing: border-box; width: 100%; min-width: 0; padding: 10px; border-radius: 8px; border: 1px solid var(--app-border); background: var(--app-surface); color: var(--app-text); font: inherit; }
    .subscription-link { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 10px; align-items: end; }
    .subscription p { margin: 0; font-size: 13px; color: var(--app-muted); } .subscription [role=alert] { color: var(--mat-sys-error); }
    .tool-page { max-width: 820px; } .page-header { justify-content: flex-start; } .page-header > div { min-width: 0; } .page-header > div span { color: var(--app-muted); font-size: 13px; } .back { margin-left: -10px; color: var(--app-text); text-decoration: none; } .guide-link { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; } .guide-link .material-symbols-rounded { font-size: 18px; }
    .mode-row { min-height: 52px; display: flex; justify-content: flex-end; align-items: center; gap: 6px; color: var(--app-muted); font-size: 13px; font-weight: 700; } .mode-row .material-symbols-rounded { font-size: 18px; }
    .vpn-panel { min-height: 260px; padding: 32px; display: grid; grid-template-columns: 64px minmax(0,1fr) auto; align-items: center; gap: 24px; } .status-mark { width: 64px; height: 64px; display: grid; place-items: center; border-radius: 8px; background: var(--app-surface-raised); color: var(--app-muted); } .status-mark span { font-size: 34px; } .connected .status-mark { background: color-mix(in srgb, var(--app-success) 18%, var(--app-surface)); color: var(--app-success); }
    .status-copy { min-width: 0; } .status-copy > span { color: var(--app-muted); font-size: 12px; font-weight: 700; text-transform: uppercase; } h2 { margin: 7px 0 6px; font-size: 25px; line-height: 1.2; } time { color: var(--app-muted); font-size: 13px; } button { min-width: 116px; height: 46px; }
    .facts { display: grid; grid-template-columns: repeat(3,1fr); margin-top: 14px; color: var(--app-muted); font-size: 12px; } .facts > span { min-height: 46px; display: flex; align-items: center; justify-content: center; gap: 7px; border-right: 1px solid var(--app-border); } .facts > span:last-child { border: 0; } .facts .material-symbols-rounded { font-size: 18px; } .platform-note { margin: 20px 0 0; color: var(--app-muted); font-size: 13px; text-align: center; }
    @media (max-width: 600px) { .vpn-panel { min-height: 310px; padding: 25px 20px; grid-template-columns: 1fr; justify-items: center; gap: 18px; text-align: center; } .facts { grid-template-columns: 1fr; } .facts > span { border-right: 0; border-bottom: 1px solid var(--app-border); } }
  `,
})
export class VpnPage {
  readonly vpn = inject(VpnService); readonly platform = inject(PlatformService); readonly status = this.vpn.status;
  readonly guideUrl = 'https://wlsaplus.02studio.xyz/blog/use-wechat-on-restricted-networks/';
  readonly busy = computed(() => this.status().state === 'connecting' || this.status().state === 'disconnecting');
  readonly draft = signal('');
  readonly locked = computed(() => this.busy() || this.vpn.editing() || this.status().state === 'connected');
  readonly personalNotReady = computed(() => this.vpn.sourceId() === 'personal' &&
    (this.vpn.editing() || !!this.draft().trim() || !this.vpn.subscription().selected));
  readonly statusLabel = computed(() => ({ connected: 'Connected', connecting: 'Connecting', disconnecting: 'Disconnecting', delegated: 'Opened', error: 'Connection error', unavailable: 'Unavailable', idle: 'Disconnected' })[this.status().state]);
  readonly statusIcon = computed(() => this.status().state === 'connected' ? 'verified_user' : this.status().state === 'error' ? 'error' : 'vpn_lock');
  setSource(event: Event): void {
    this.draft.set('');
    this.vpn.setSource((event.target as HTMLSelectElement).value);
  }
  async loadSubscription(): Promise<void> {
    if (!this.locked() && await this.vpn.importSubscription(this.draft().trim() || undefined)) this.draft.set('');
  }
  async selectNode(control: HTMLSelectElement): Promise<void> {
    await this.vpn.selectNode(control.value);
    control.value = this.vpn.subscription().selected;
  }
  openGuide(event: MouseEvent): void {
    if (!window.wlsaplus) return;
    event.preventDefault();
    void window.wlsaplus.system.openExternal(this.guideUrl);
  }
}
