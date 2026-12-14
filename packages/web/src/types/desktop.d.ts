export interface DesktopInfo {
  isDesktop: boolean;
  platform: string;
  arch: string;
  version: string;
  workspaceDir: string;
  serverPort: number;
  mcpConfig: {
    mcpServers: {
      'sprite-maker': {
        command: string;
        args: string[];
        env: Record<string, string>;
      };
    };
  };
}

declare global {
  interface Window {
    spriteDesktop?: {
      getInfo: () => Promise<DesktopInfo>;
      chooseWorkspace: () => Promise<string | null>;
      openWorkspace: () => Promise<void>;
    };
  }
}

export {};
