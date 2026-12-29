/**
 * Adapter that wraps PGlite in a pg.Pool-compatible interface
 * for use with @effect/sql-pg's layerFromPool.
 *
 * vitest: loads PGlite directly (no worker).
 * dev: runs PGlite in a worker thread to isolate Emscripten.
 */
import type { PGlite } from "@electric-sql/pglite"
import { Worker } from "node:worker_threads"
import { EventEmitter } from "node:events"
import { join } from "node:path"

// ---------------------------------------------------------------------------
// Query backend interface
// ---------------------------------------------------------------------------

interface QueryResult {
  rows: any[]
  fields: any[]
  affectedRows?: number
}

interface PgLiteBackend {
  query(sql: string, params?: any[]): Promise<QueryResult>
  close(): Promise<void>
}

// ---------------------------------------------------------------------------
// Direct backend (vitest)
// ---------------------------------------------------------------------------

class DirectBackend implements PgLiteBackend {
  constructor(private pglite: PGlite) {}
  query(sql: string, params?: any[]) {
    return this.pglite.query(sql, params)
  }
  close() {
    return this.pglite.close()
  }
}

// ---------------------------------------------------------------------------
// Worker thread backend (dev — fast, shared memory)
// ---------------------------------------------------------------------------

class WorkerBackend implements PgLiteBackend {
  private worker: import("node:worker_threads").Worker
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  private nextId = 0
  ready: Promise<void>

  constructor() {
    const workerPath = join(process.cwd(), "app", "shared", "db", "pglite-worker.mjs")
    this.worker = new Worker(workerPath)

    this.ready = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("PGlite worker timed out")), 15000)
      this.worker.once("message", (msg: any) => {
        if (msg.ready) {
          clearTimeout(timeout)
          resolve()
        }
      })
      this.worker.once("error", (e) => {
        clearTimeout(timeout)
        reject(e)
      })
    })

    this.worker.on("message", (msg: any) => {
      if (msg.id == null) return
      const p = this.pending.get(msg.id)
      if (!p) return
      this.pending.delete(msg.id)
      if (msg.error) p.reject(new Error(msg.error))
      else p.resolve(msg.result)
    })
  }

  async query(sql: string, params?: any[]): Promise<QueryResult> {
    await this.ready
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.worker.postMessage({ id, sql, params })
    })
  }

  async close() {
    await this.worker.terminate()
  }
}

// ---------------------------------------------------------------------------
// Pool adapter
// ---------------------------------------------------------------------------

class PgliteClient extends EventEmitter {
  constructor(private backend: PgLiteBackend) {
    super()
  }

  query(
    textOrConfig: string | { text: string; values?: any[]; rowMode?: string },
    paramsOrCallback?: any[] | ((err: Error | null, result: any) => void),
    callback?: (err: Error | null, result: any) => void,
  ) {
    let text: string
    let params: any[] | undefined
    let rowMode: string | undefined
    let cb: (err: Error | null, result: any) => void

    if (typeof textOrConfig === "object") {
      text = textOrConfig.text
      params = textOrConfig.values
      rowMode = textOrConfig.rowMode
      cb = paramsOrCallback as (err: Error | null, result: any) => void
    } else {
      text = textOrConfig
      if (typeof paramsOrCallback === "function") {
        cb = paramsOrCallback
      } else {
        params = paramsOrCallback
        cb = callback!
      }
    }

    this.backend
      .query(text, params)
      .then((result) => {
        const rows = rowMode === "array" ? result.rows.map((r: any) => Object.values(r)) : result.rows
        cb(null, {
          rows,
          fields: result.fields,
          rowCount: result.affectedRows ?? result.rows.length,
        })
      })
      .catch((err) => cb(err, null))
  }

  release(_err?: Error) {}
}

class PglitePool extends EventEmitter {
  readonly options = {
    connectionString: undefined,
    host: "pglite",
    port: 0,
    database: "pglite",
    user: "pglite",
    password: undefined,
    ssl: false,
    application_name: "pglite-test",
    types: undefined,
  }

  constructor(private backend: PgLiteBackend) {
    super()
  }

  connect(callback: (err: Error | null, client: any, release: () => void) => void) {
    const client = new PgliteClient(this.backend)
    callback(null, client, () => {})
  }

  async end() {
    await this.backend.close()
  }
}

// ---------------------------------------------------------------------------
// Factory — shared singleton
// ---------------------------------------------------------------------------

const GLOBAL_KEY = "__pglite_backend__"
const isVitest = typeof process !== "undefined" && process.env.VITEST === "true"

export async function createPglitePool(opts?: { dataDir?: string; ignoreSnapshot?: boolean }) {
  let backend: PgLiteBackend
  let directInstance: PGlite | null = null

  if (opts?.dataDir) {
    // Embedded production mode: file-backed PGlite, in-process (no worker —
    // the worker .mjs isn't shipped in the server bundle). PGlite persists to
    // the given directory. Single-writer: the chart pins replicas=1 and runs
    // no separate worker in this mode.
    const { PGlite: PGliteCtor } = await import("@electric-sql/pglite")
    const pglite = new PGliteCtor(opts.dataDir)
    await pglite.waitReady
    backend = new DirectBackend(pglite)
  } else if (isVitest) {
    // vitest — load PGlite directly, each test suite gets its own instance.
    // When the global setup published a migrated-data-dir snapshot, restore
    // from it instead of starting empty: the per-file migration replay (32
    // DDL rounds × every DB-backed test file) collapses into one tarball
    // load. The migration runner still executes afterwards and applies any
    // migrations newer than the snapshot, so a stale snapshot costs only the
    // delta — never correctness.
    const { PGlite: PGliteCtor } = await import("@electric-sql/pglite")
    const snapshotPath = process.env.DURO_PGLITE_SNAPSHOT
    let pglite: PGlite
    if (snapshotPath && !opts?.ignoreSnapshot) {
      const { readFile } = await import("node:fs/promises")
      const bytes = await readFile(snapshotPath)
      pglite = new PGliteCtor({ loadDataDir: new Blob([bytes]) })
    } else {
      pglite = new PGliteCtor()
    }
    await pglite.waitReady
    directInstance = pglite
    backend = new DirectBackend(pglite)
  } else if ((globalThis as any)[GLOBAL_KEY]) {
    // reuse existing worker
    backend = (globalThis as any)[GLOBAL_KEY]
  } else {
    // spawn worker thread
    const wb = new WorkerBackend()
    await wb.ready
    ;(globalThis as any)[GLOBAL_KEY] = wb
    backend = wb
  }

  const pool = new PglitePool(backend) as any
  // Raw instance handle for the snapshot builder (dumpDataDir needs the
  // PGlite object itself, not the pg.Pool facade). Direct backends only.
  pool.__pglite = directInstance
  return pool
}
