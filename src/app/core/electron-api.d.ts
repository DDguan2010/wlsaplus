import type {
  DesktopCardInfo,
  DesktopCardType,
  DesktopCardSettings,
  PlatformHttpResponse,
  PhoneControlAction,
  PhoneStatus,
  PhoneNetworkStatus,
  PowerSchoolCredentials,
  TranslationResult,
  UpdateStatus,
  VpnConnectionMode,
  VpnStatus,
  VpnSubscription,
} from './models';

declare global {
  interface Window {
    wlsaplus?: {
      platform: { os: 'windows' | 'macos' | 'linux' };
      system: {
        openExternal(url: string): Promise<void>;
      };
      credentials: {
        get(): Promise<PowerSchoolCredentials | null>;
        set(value: PowerSchoolCredentials): Promise<void>;
        clear(): Promise<void>;
      };
      powerschool: {
        request(options: {
          baseUrl: string;
          path: string;
          method: 'GET' | 'POST';
          body?: string;
          headers?: Record<string, string>;
          referrerPath?: string;
        }): Promise<PlatformHttpResponse>;
        clearSession(baseUrl: string): Promise<void>;
      };
      desktopCards: {
        list(): Promise<DesktopCardInfo[]>;
        add(type: DesktopCardType): Promise<DesktopCardInfo>;
        remove(id: number): Promise<void>;
        closeAll(): Promise<number>;
        getSettings(): Promise<DesktopCardSettings>;
        setSettings(value: DesktopCardSettings): Promise<void>;
      };
      vpn: {
        subscription(): Promise<VpnSubscription>;
        importSubscription(url?: string): Promise<VpnSubscription>;
        selectNode(name: string): Promise<VpnSubscription>;
        status(): Promise<VpnStatus>;
        connect(mode: VpnConnectionMode, sourceId?: string): Promise<VpnStatus>;
        disconnect(): Promise<VpnStatus>;
        restartElevated(mode: VpnConnectionMode, sourceId?: string): Promise<VpnStatus>;
        onStatus(callback: (status: VpnStatus) => void): () => void;
      };
      updater: {
        status(): Promise<UpdateStatus>;
        check(): Promise<UpdateStatus>;
        download(): Promise<UpdateStatus>;
        install(): Promise<UpdateStatus>;
        onStatus(callback: (status: UpdateStatus) => void): () => void;
      };
      translator: {
        translate(text: string, source: string, target: string): Promise<TranslationResult>;
        captureRegion(): Promise<string | null>;
      };
      phone: {
        networkStatus(): Promise<PhoneNetworkStatus>;
        onNetworkStatus(callback: (status: PhoneNetworkStatus) => void): () => void;
        status(): Promise<PhoneStatus>;
        connect(options: { turnScreenOff: boolean }): Promise<PhoneStatus>;
        start(options: { turnScreenOff: boolean }): Promise<PhoneStatus>;
        stop(): Promise<PhoneStatus>;
        disconnect(): Promise<PhoneStatus>;
        control(action: PhoneControlAction): Promise<PhoneStatus>;
        onStatus(callback: (status: PhoneStatus) => void): () => void;
      };
    };
  }
}

export {};
