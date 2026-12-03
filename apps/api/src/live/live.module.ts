import { type INestApplication, Module } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { Database } from '@shearpath/platform';
import type { Server, ServerOptions } from 'socket.io';
import { AuthDatabaseModule, DATABASE, DatabaseModule } from '../database.ts';
import { LiveLink } from './live-link.ts';
import { LiveGateway } from './live.gateway.ts';

/** The live-update gateway and its link to the other replicas (ADR 0013). */
@Module({
  imports: [DatabaseModule, AuthDatabaseModule],
  providers: [{ provide: LiveLink, inject: [DATABASE], useFactory: (db: Database) => new LiveLink(db) }, LiveGateway],
  exports: [LiveLink, LiveGateway],
})
export class LiveModule {}

/** Socket.IO on the api's HTTP server: WebSocket transport only, across replicas through the link's adapter. */
class LiveIoAdapter extends IoAdapter {
  private readonly link: LiveLink;

  constructor(app: INestApplication, link: LiveLink) {
    super(app);
    this.link = link;
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, { ...options, transports: ['websocket'] } as ServerOptions) as Server;
    if (this.link.adapter) server.adapter(this.link.adapter);
    return server;
  }
}

export function useLiveAdapter(app: INestApplication) {
  app.useWebSocketAdapter(new LiveIoAdapter(app, app.get(LiveLink)));
}
