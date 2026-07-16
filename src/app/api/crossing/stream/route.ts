import { NextRequest } from 'next/server';
import { getMqttClient, mqttEmitter } from '@/lib/mqtt';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    getMqttClient();
  } catch (err) {
    console.error('[SSE Route] Failed to initialize MQTT client:', err);
  }

  const responseStream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();

      const onMessage = (data: any) => {
        try {
          const stringified = JSON.stringify(data);
          controller.enqueue(encoder.encode(`data: ${stringified}\n\n`));
        } catch (e) {
          console.error('[SSE Route] Error writing payload to stream:', e);
        }
      };

      mqttEmitter.on('message', onMessage);

      req.signal.addEventListener('abort', () => {
        mqttEmitter.off('message', onMessage);
        controller.close();
      });
      
      // Send initial handshake message so client knows connection is open
      controller.enqueue(encoder.encode('data: {"event": "connected"}\n\n'));
    },
  });

  return new Response(responseStream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
    },
  });
}
