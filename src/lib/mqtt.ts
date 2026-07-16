import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import EventEmitter from 'events';

// Create a global event emitter to notify route handler streams of incoming MQTT messages
export const mqttEmitter = new EventEmitter();

// Prevent memory warnings from Node when multiple client tabs subscribe
mqttEmitter.setMaxListeners(100);

let client: MqttClient | null = null;

export function getMqttClient(): MqttClient {
  if (client) return client;

  const protocol = process.env.MQTT_PROTOCOL || 'wss';
  const host = process.env.MQTT_HOST || 'broker.hivemq.com';
  const port = process.env.MQTT_PORT || '8884';
  const path = process.env.MQTT_PATH || '/mqtt';
  const clientId = process.env.MQTT_CLIENT_ID || 'benton_crossing_server';
  const username = process.env.MQTT_USERNAME || undefined;
  const password = process.env.MQTT_PASSWORD || undefined;

  const brokerUrl = `${protocol}://${host}:${port}${path}`;

  const options = {
    clientId,
    username,
    password,
    clean: true,
    connectTimeout: 5000,
    reconnectPeriod: 4000,
  };

  client = mqtt.connect(brokerUrl, options);

  client.on('connect', () => {
    client?.subscribe('crossing/#', (err) => {
      if (err) {
        console.error('[MQTT Server] Wildcard subscription failed:', err);
      }
    });
  });

  client.on('message', (topic, payload) => {
    mqttEmitter.emit('message', {
      topic,
      payload: payload.toString(),
      timestamp: new Date().toLocaleTimeString(),
    });
  });

  client.on('error', (err) => {
    console.error('[MQTT Server] Connection error:', err);
  });

  return client;
}
