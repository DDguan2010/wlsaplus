import { inject } from '@angular/core';
import { Router, type CanActivateChildFn, type Routes } from '@angular/router';
import { ConnectPage } from './pages/connect.page';
import { HomePage } from './pages/home.page';
import { SchedulePage } from './pages/schedule.page';
import { ProgressPage } from './pages/progress.page';
import { SettingsPage } from './pages/settings.page';
import { ShellComponent } from './shell/shell.component';
import { WidgetPage } from './pages/widget.page';
import { ToolsPage } from './pages/tools.page';
import { TranslatorPage } from './pages/translator.page';
import { VpnPage } from './pages/vpn.page';
import { PhonePage } from './pages/phone.page';
import { MapPage } from './pages/map.page';
import { PlatformService } from './core/platform.service';
import { CredentialVault } from './core/credential-vault.service';
import { LocalStore } from './core/local-store.service';

const windowsPhoneControlOnly = () => inject(PlatformService).info.supportsPhoneControl;
const allowPublicTools: CanActivateChildFn = async (route) => {
  if (route.routeConfig?.path === 'tools') return true;
  const store = inject(LocalStore), vault = inject(CredentialVault), router = inject(Router);
  if (store.hasSchedule() || sessionStorage.getItem('wlsaplus:offline') === 'true' || await vault.get()) return true;
  return router.parseUrl('/connect');
};

export const routes: Routes = [
  { path: 'highlights', loadComponent: () => import('./pages/clean-duty.page').then(m => m.CleanDutyPage) },
  { path: 'cleanduty', redirectTo: 'highlights', pathMatch: 'full' },
  { path: 'connect', component: ConnectPage },
  { path: 'widget/:type', component: WidgetPage },
  {
    path: '', component: ShellComponent, canActivateChild: [allowPublicTools], children: [
      { path: '', component: HomePage },
      { path: 'schedule', component: SchedulePage },
      { path: 'progress', component: ProgressPage },
      { path: 'tools/vpn', component: VpnPage },
      { path: 'tools/translate', component: TranslatorPage },
      { path: 'tools/phone', component: PhonePage, canMatch: [windowsPhoneControlOnly] },
      { path: 'tools/map', component: MapPage },
      { path: 'tools', component: ToolsPage },
      { path: 'settings', component: SettingsPage },
    ],
  },
  { path: '**', redirectTo: '' },
];
