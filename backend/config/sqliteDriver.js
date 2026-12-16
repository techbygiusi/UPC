/**
 * 1.5.45: SQLite driver selection.
 *
 * The portal used the npm package "sqlite3" (native addon, installed through the
 * deprecated "prebuild-install"). Node 22.13+ ships SQLite itself as "node:sqlite",
 * so no native addon and no build step are needed any more.
 *
 * This module wraps node:sqlite in the small part of the sqlite3 callback API the
 * portal uses (run/get/all/exec/serialize/configure/close, `this.lastID` and
 * `this.changes` in run callbacks, error codes such as SQLITE_CONSTRAINT), so the
 * rest of the code stays unchanged. The database file format is identical.
 *
 * Way back: PORTAL_DB_DRIVER=sqlite3 (build argument and environment variable in
 * docker-compose.yml) installs and uses the old sqlite3 package again.
 */
const EventEmitter = require('events');

const SQLITE_PRIMARY_CODES = {
  1: 'SQLITE_ERROR', 2: 'SQLITE_INTERNAL', 3: 'SQLITE_PERM', 4: 'SQLITE_ABORT',
  5: 'SQLITE_BUSY', 6: 'SQLITE_LOCKED', 7: 'SQLITE_NOMEM', 8: 'SQLITE_READONLY',
  9: 'SQLITE_INTERRUPT', 10: 'SQLITE_IOERR', 11: 'SQLITE_CORRUPT', 12: 'SQLITE_NOTFOUND',
  13: 'SQLITE_FULL', 14: 'SQLITE_CANTOPEN', 15: 'SQLITE_PROTOCOL', 16: 'SQLITE_EMPTY',
  17: 'SQLITE_SCHEMA', 18: 'SQLITE_TOOBIG', 19: 'SQLITE_CONSTRAINT', 20: 'SQLITE_MISMATCH',
  21: 'SQLITE_MISUSE', 22: 'SQLITE_NOLFS', 23: 'SQLITE_AUTH', 24: 'SQLITE_FORMAT',
  25: 'SQLITE_RANGE', 26: 'SQLITE_NOTADB',
};

function loadNodeSqlite() {
  // node:sqlite prints an ExperimentalWarning on some Node versions; it is expected here.
  const originalEmitWarning = process.emitWarning;
  process.emitWarning = function filteredEmitWarning(warning, ...rest) {
    const text = typeof warning === 'string' ? warning : (warning && warning.message) || '';
    if (/SQLite is an experimental feature/i.test(text)) return;
    return originalEmitWarning.call(process, warning, ...rest);
  };
  try {
    return require('node:sqlite');
  } finally {
    process.emitWarning = originalEmitWarning;
  }
}

/** Make a node:sqlite error look like a sqlite3 error (code SQLITE_*, errno). */
function toSqlite3Error(error) {
  if (!error || typeof error !== 'object') return error;
  const extended = Number(error.errcode);
  if (Number.isInteger(extended) && extended > 0) {
    const primary = extended & 0xff;
    const code = SQLITE_PRIMARY_CODES[primary] || 'SQLITE_ERROR';
    const wrapped = new Error(`${code}: ${error.message}`);
    wrapped.code = code;
    wrapped.errno = primary;
    wrapped.extendedCode = extended;
    return wrapped;
  }
  if (error.code === 'ERR_SQLITE_ERROR' || error.code === 'ERR_INVALID_STATE' || error.code === 'ERR_INVALID_ARG_TYPE' || error.code === 'ERR_INVALID_ARG_VALUE') {
    const wrapped = new Error(`SQLITE_ERROR: ${error.message}`);
    wrapped.code = 'SQLITE_ERROR';
    wrapped.errno = 1;
    return wrapped;
  }
  return error;
}

/** Bind values the way sqlite3 accepted them. */
function toBindValue(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1n : 0n;
  if (value instanceof Date) return value.getTime();
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return value;
  // sqlite3 bound 32-bit integers as INTEGER and every other number as REAL; node:sqlite binds every
  // number as REAL ("5" would be stored as "5.0" in TEXT columns). BigInt keeps the old behavior.
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= -2147483648 && value <= 2147483647 ? BigInt(value) : value;
  }
  if (typeof value === 'string' || typeof value === 'bigint') return value;
  return String(value);
}

function toRow(row) {
  if (!row) return row;
  const plain = {};
  for (const key of Object.keys(row)) {
    const value = row[key];
    plain[key] = value instanceof Uint8Array && !Buffer.isBuffer(value)
      ? Buffer.from(value.buffer, value.byteOffset, value.byteLength)
      : value;
  }
  return plain;
}

/** sqlite3 call forms: (sql), (sql, cb), (sql, [params], cb), (sql, {named}, cb), (sql, a, b, cb). */
function splitArgs(args) {
  const list = Array.from(args);
  const callback = typeof list[list.length - 1] === 'function' ? list.pop() : null;
  if (list.length === 1 && Array.isArray(list[0])) return { params: list[0].map(toBindValue), named: null, callback };
  if (list.length === 1 && list[0] && typeof list[0] === 'object'
      && !(list[0] instanceof Date) && !(list[0] instanceof Uint8Array)) {
    const named = {};
    for (const [key, value] of Object.entries(list[0])) named[key] = toBindValue(value);
    return { params: [], named, callback };
  }
  return { params: list.map(toBindValue), named: null, callback };
}

class NodeSqliteDatabase extends EventEmitter {
  constructor(filename, callback) {
    super();
    const { DatabaseSync } = loadNodeSqlite();
    this.driver = 'node:sqlite';
    this.open = false;
    try {
      this._db = new DatabaseSync(filename);
      this.open = true;
      if (typeof callback === 'function') setImmediate(() => callback.call(this, null));
    } catch (error) {
      const err = toSqlite3Error(error);
      if (typeof callback === 'function') setImmediate(() => callback.call(this, err));
      else setImmediate(() => this._report(err));
    }
  }

  _report(err, callback, context, result) {
    if (typeof callback === 'function') {
      setImmediate(() => callback.call(context || this, err || null, result));
    } else if (err) {
      if (this.listenerCount('error') > 0) this.emit('error', err);
      else console.error('SQLite error:', err.message);
    }
  }

  _statement(sql, named, params) {
    const statement = this._db.prepare(sql);
    return { statement, args: named ? [named, ...params] : params };
  }

  run(sql, ...rest) {
    const { params, named, callback } = splitArgs(rest);
    const context = { sql, lastID: 0, changes: 0 };
    try {
      const { statement, args } = this._statement(sql, named, params);
      const info = statement.run(...args);
      context.lastID = Number(info.lastInsertRowid);
      context.changes = Number(info.changes);
      this._report(null, callback, context);
    } catch (error) {
      this._report(toSqlite3Error(error), callback, context);
    }
    return this;
  }

  get(sql, ...rest) {
    const { params, named, callback } = splitArgs(rest);
    try {
      const { statement, args } = this._statement(sql, named, params);
      this._report(null, callback, this, toRow(statement.get(...args)));
    } catch (error) {
      this._report(toSqlite3Error(error), callback);
    }
    return this;
  }

  all(sql, ...rest) {
    const { params, named, callback } = splitArgs(rest);
    try {
      const { statement, args } = this._statement(sql, named, params);
      this._report(null, callback, this, statement.all(...args).map(toRow));
    } catch (error) {
      this._report(toSqlite3Error(error), callback);
    }
    return this;
  }

  exec(sql, callback) {
    try {
      this._db.exec(sql);
      this._report(null, callback);
    } catch (error) {
      this._report(toSqlite3Error(error), callback);
    }
    return this;
  }

  // Every call runs synchronously in call order, so serialize/parallelize only call back.
  serialize(callback) { if (typeof callback === 'function') callback(); return this; }
  parallelize(callback) { if (typeof callback === 'function') callback(); return this; }

  configure(option, value) {
    if (option === 'busyTimeout') {
      const ms = Math.max(0, Math.floor(Number(value) || 0));
      this._db.exec(`PRAGMA busy_timeout = ${ms}`);
    }
    return this;
  }

  close(callback) {
    try {
      if (this.open) this._db.close();
      this.open = false;
      this._report(null, callback);
    } catch (error) {
      this._report(toSqlite3Error(error), callback);
    }
  }
}

function selectedDriver() {
  return String(process.env.PORTAL_DB_DRIVER || 'node').trim().toLowerCase() === 'sqlite3' ? 'sqlite3' : 'node';
}

/** Open the portal database with the selected driver; returns a sqlite3-compatible object. */
function openDatabase(filename, callback) {
  if (selectedDriver() === 'sqlite3') {
    try {
      const sqlite3 = require('sqlite3').verbose();
      console.log('Database driver: sqlite3 (PORTAL_DB_DRIVER=sqlite3)');
      return new sqlite3.Database(filename, callback);
    } catch (error) {
      console.error('PORTAL_DB_DRIVER=sqlite3 is set, but the sqlite3 package is not installed (rebuild with the build argument PORTAL_DB_DRIVER=sqlite3). Using node:sqlite.');
    }
  }
  return new NodeSqliteDatabase(filename, callback);
}

module.exports = { openDatabase, NodeSqliteDatabase, toSqlite3Error };
