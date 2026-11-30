/**
 * Florida's name index (src/fl-names), from the state's public bulk data. Needs DATABASE_URL.
 *
 *   npm run fl-names -- status                    what the index holds
 *   npm run fl-names -- sync                      from the state's SFTP server (FL_DATA_SFTP_PASSWORD): the quarterly
 *                                                 file when there's a newer one (a large download; it takes a while),
 *                                                 then each day's filings since
 *   npm run fl-names -- import <dir>              the same from a local copy of the state's folders
 *                                                 (<dir>/doc/quarterly/cor/cordata.zip, <dir>/doc/cor/yyyymmddc.txt)
 *   npm run fl-names -- check "Creek 404 LLC"     whether a name is free, as a filing would see it
 */
import { config } from "../src/config.js";
import { PostgresStore } from "../src/store/postgres.js";
import { PostgresFlNameIndex } from "../src/fl-names/index.js";
import { checkFlName } from "../src/fl-names/check.js";
import { localSource, syncFlNames, syncFromState } from "../src/fl-names/sync.js";

const [cmd, arg] = process.argv.slice(2);
if (!config.databaseUrl) { console.error("DATABASE_URL is not set: the index lives in the engine's database"); process.exit(1); }
const store = await PostgresStore.connect(config.databaseUrl);
const index = new PostgresFlNameIndex(store.connectionPool);
const log = (m: string) => console.log(m);
try {
  if (cmd === "status") {
    console.log(JSON.stringify({ ...(await index.meta()), rowsNow: await index.count() }, null, 2));
  } else if (cmd === "sync") {
    console.log(JSON.stringify(await syncFromState(index, config.flNames, log), null, 2));
  } else if (cmd === "import" && arg) {
    console.log(JSON.stringify(await syncFlNames(index, localSource(arg), { activeOnly: config.flNames.activeOnly, log }), null, 2));
  } else if (cmd === "check" && arg) {
    const r = await checkFlName(index, arg);
    console.log(r.checked ? `${r.available ? "free" : "taken"}: ${r.detail}` : `not checked: ${r.reason}`);
  } else {
    console.error('usage: npm run fl-names -- status | sync | import <dir> | check "<name>"');
    process.exitCode = 2;
  }
} finally {
  await store.close();
}
