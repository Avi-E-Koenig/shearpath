// One outbox publisher pass in a process of its own, for the killed-mid-batch test in platform.test.ts.
import { connect, type DatabaseConfig, numberOutbox } from '@shearpath/platform';

const sql = connect(JSON.parse(process.env.PUBLISHER_DB!) as DatabaseConfig);
await numberOutbox(sql);
await sql.end();
