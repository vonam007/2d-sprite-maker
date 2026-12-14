import { contextBridge, ipcRenderer } from 'electron';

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

contextBridge.exposeInMainWorld('spriteDesktop', {
  getInfo: (): Promise<DesktopInfo> => ipcRenderer.invoke('desktop:get-info'),
  chooseWorkspace: (): Promise<string | null> =>
    ipcRenderer.invoke('desktop:choose-workspace'),
  openWorkspace: (): Promise<void> => ipcRenderer.invoke('desktop:open-workspace'),
});
