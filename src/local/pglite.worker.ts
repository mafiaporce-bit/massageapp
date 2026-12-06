// Runs the on-device Postgres in a background thread. With several tabs open,
// one tab runs the database and the others talk to it (no clashes).
import { PGlite } from '@electric-sql/pglite'
import { worker } from '@electric-sql/pglite/worker'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'

void worker({
  async init(options) {
    const db = await PGlite.create({ dataDir: options.dataDir, relaxedDurability: options.relaxedDurability, extensions: { btree_gist, pgcrypto } })
    await db.exec('set search_path to public, extensions')
    return db
  },
})
