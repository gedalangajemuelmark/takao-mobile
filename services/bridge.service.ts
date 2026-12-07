import { Platform } from 'react-native';
// @ts-ignore — no bundled types
import TcpSocket from 'react-native-tcp-socket';
import ForegroundService from '@supersami/rn-foreground-service';

const BRIDGE_PORT = 9090;
const PRINTER_PORT = 9100;

export interface PrintJob {
  printerIp: string;
  port?: number;
  data: string; // base64-encoded ESC/POS bytes
}

function respond(socket: any, status: number, statusText: string, body: string) {
  const len = Buffer.byteLength(body, 'utf8');
  socket.write(
    `HTTP/1.1 ${status} ${statusText}\r\n` +
    `Content-Type: application/json\r\n` +
    `Access-Control-Allow-Origin: *\r\n` +
    `Access-Control-Allow-Methods: POST, OPTIONS\r\n` +
    `Access-Control-Allow-Headers: Content-Type\r\n` +
    `Connection: close\r\n` +
    `Content-Length: ${len}\r\n` +
    `\r\n` +
    body
  );
  socket.destroy();
}

export function sendToPrinter(job: PrintJob): void {
  if (!job.printerIp || !job.data) return;
  const bytes = Buffer.from(job.data, 'base64');
  const client = TcpSocket.createConnection(
    { host: job.printerIp, port: job.port ?? PRINTER_PORT },
    () => {
      client.write(bytes);
      client.end();
    }
  );
  client.on('error', (err: Error) => {
    console.error(`[Bridge] Printer ${job.printerIp}: ${err.message}`);
  });
}

class BridgeService {
  private server: any = null;
  private _running = false;

  get running() { return this._running; }

  async start(): Promise<void> {
    if (this._running) return;

    await this._startForegroundService();

    return new Promise((resolve, reject) => {
      const server = TcpSocket.createServer((socket: any) => {
        let buf = '';

        socket.on('data', (raw: Buffer | string) => {
          buf += typeof raw === 'string' ? raw : raw.toString('utf8');

          const headerEnd = buf.indexOf('\r\n\r\n');
          if (headerEnd === -1) return;

          const headerStr = buf.substring(0, headerEnd);
          const afterHeaders = buf.substring(headerEnd + 4);
          const firstLine = headerStr.split('\r\n')[0] ?? '';

          // OPTIONS preflight
          if (firstLine.startsWith('OPTIONS')) {
            socket.write(
              'HTTP/1.1 204 No Content\r\n' +
              'Access-Control-Allow-Origin: *\r\n' +
              'Access-Control-Allow-Methods: POST, OPTIONS\r\n' +
              'Access-Control-Allow-Headers: Content-Type\r\n' +
              'Connection: close\r\n' +
              'Content-Length: 0\r\n\r\n'
            );
            socket.destroy();
            buf = '';
            return;
          }

          // Wait for full body
          const clMatch = headerStr.match(/content-length:\s*(\d+)/i);
          const contentLength = clMatch ? parseInt(clMatch[1], 10) : 0;
          if (afterHeaders.length < contentLength) return;

          const bodyStr = afterHeaders.substring(0, contentLength);
          buf = afterHeaders.substring(contentLength);

          if (!firstLine.startsWith('POST') || !firstLine.includes('/print')) {
            respond(socket, 404, 'Not Found', '{"error":"Not found"}');
            return;
          }

          let job: PrintJob;
          try {
            job = JSON.parse(bodyStr);
          } catch {
            respond(socket, 400, 'Bad Request', '{"error":"Invalid JSON"}');
            return;
          }

          if (!job.printerIp || !job.data) {
            respond(socket, 400, 'Bad Request', '{"error":"Missing printerIp or data"}');
            return;
          }

          sendToPrinter(job);
          respond(socket, 200, 'OK', '{"ok":true}');
        });

        socket.on('error', () => {});
      });

      server.listen({ port: BRIDGE_PORT, host: '0.0.0.0' }, () => {
        this.server = server;
        this._running = true;
        resolve();
      });

      server.on('error', (err: Error) => {
        this._running = false;
        this._stopForegroundService();
        reject(err);
      });
    });
  }

  stop(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
    this._running = false;
    this._stopForegroundService();
  }

  private async _startForegroundService(): Promise<void> {
    if (Platform.OS !== 'android') return;
    try {
      await ForegroundService.startService({
        id: 1001,
        title: 'TAKAO Bridge',
        message: 'Puente de impresión activo en puerto 9090',
        ServiceType: 'dataSync',
        icon: 'ic_launcher',
        importance: 'low',
      });
    } catch (e) {
      console.warn('[Bridge] Foreground service unavailable:', e);
    }
  }

  private async _stopForegroundService(): Promise<void> {
    if (Platform.OS !== 'android') return;
    try {
      await ForegroundService.stopService();
    } catch {}
  }
}

export const bridgeService = new BridgeService();
