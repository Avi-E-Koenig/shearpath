import { ConsoleLogger } from '@nestjs/common';

/** One structured log format for both commands: JSON lines to stdout, tagged by command. */
export const createLogger = (command: 'api' | 'events') => new ConsoleLogger(`shearpath-${command}`, { json: true });
