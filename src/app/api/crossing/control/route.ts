import { NextRequest, NextResponse } from 'next/server';
import { getMqttClient } from '@/lib/mqtt';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { command } = body;

    if (!command || typeof command !== 'string') {
      return NextResponse.json({ error: 'Invalid command payload' }, { status: 400 });
    }

    const client = getMqttClient();
    const controlTopic = process.env.MQTT_CONTROL_TOPIC || 'crossing/alarm/control';

    client.publish(controlTopic, command, { qos: 0 });

    return NextResponse.json({ success: true, command, topic: controlTopic });
  } catch (err: any) {
    console.error('[Control API] Error processing control request:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
