import { DurableObject } from 'cloudflare:workers';

export class LiveHub extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);

    // 内部广播入口：由 Worker 路由在放灯/流星/双生/访客石成功后异步调用
    if (request.method === 'POST' && url.pathname === '/broadcast') {
      let event = null;
      try {
        event = await request.json();
      } catch {
        return new Response('bad json', { status: 400 });
      }
      if (!event || !event.type) return new Response('ok');

      const payload = JSON.stringify({ ...event, at: event.at || Date.now() });
      for (const ws of this.ctx.getWebSockets()) {
        try {
          const meta = ws.deserializeAttachment() || {};
          if (event.clientId && meta.clientId && meta.clientId === event.clientId) continue;
          if (event.type === 'twin') {
            if (!meta.twinSeed || meta.twinSeed !== event.twinSeed) continue;
            if (event.fromPlanetId && meta.planetId === event.fromPlanetId) continue;
          }
          ws.send(payload);
        } catch {
          try { ws.close(1011, 'send failed'); } catch {}
        }
      }
      return new Response('ok');
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      clientId: String(url.searchParams.get('clientId') || '').slice(0, 24),
      planetId: String(url.searchParams.get('planetId') || '').slice(0, 32),
      seed: String(url.searchParams.get('seed') || '').slice(0, 16),
      twinSeed: String(url.searchParams.get('twinSeed') || '').slice(0, 32)
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, message) {
    try {
      const data = JSON.parse(String(message || '{}'));
      if (data.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', now: Date.now() }));
        return;
      }
      if (data.type === 'meta') {
        const prev = ws.deserializeAttachment() || {};
        ws.serializeAttachment({
          clientId: String(data.clientId || prev.clientId || '').slice(0, 24),
          planetId: String(data.planetId || prev.planetId || '').slice(0, 32),
          seed: String(data.seed || prev.seed || '').slice(0, 16),
          twinSeed: String(data.twinSeed ?? prev.twinSeed ?? '').slice(0, 32)
        });
      }
    } catch {
      // 忽略非法帧
    }
  }

  webSocketClose(ws, code, reason) {
    try { ws.close(code || 1000, reason || 'closed'); } catch {}
  }

  webSocketError(ws) {
    try { ws.close(1011, 'error'); } catch {}
  }
}
