import { ConsoleLogger } from '@nestjs/common';

/** One log format for both commands, named so their lines can be told apart. */
export const createLogger = (command: 'api' | 'events') => new ConsoleLogger({ prefix: `shearpath-${command}` });
