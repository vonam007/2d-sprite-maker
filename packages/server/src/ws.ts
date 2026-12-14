import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { ProjectStore, StoreEvent } from './store.js';

export function attachWebSocketHub(
  httpServer: HttpServer,
  store: ProjectStore,
): WebSocketServer {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', (socket) => {
    socket.send(
      JSON.stringify({
        type: 'connected',
        payload: {
          mcpActivity: store.getMcpActivity(),
        },
      }),
    );
  });

  store.on('event', (ev: StoreEvent) => {
    const msg = JSON.stringify(ev);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(msg);
      }
    }
  });

  return wss;
}
