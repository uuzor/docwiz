import mysql from 'mysql2/promise';

/**
 * Stands in for `@forge/sql` against a real MySQL/TiDB server. It reproduces the two behaviours
 * the repository depends on: `prepare().bindParams(...).execute()` returning `{ rows }`, and
 * Forge's JSON normalisation — dates and decimals arrive as strings, never as JS objects.
 */
export function createForgeSqlClient(pool) {
  // Forge returns an array for SELECT and an UpdateQueryResponse object for DML.
  const run = async (query, params) => {
    const [result] = await pool.query(query, params);
    return { rows: result };
  };

  return {
    prepare(query) {
      const statement = {
        params: [],
        bindParams(...params) {
          statement.params = params;
          return statement;
        },
        execute: () => run(query, statement.params),
      };
      return statement;
    },
    executeRaw: (query) => run(query, []),
  };
}

/** Each integration file gets its own database so suites can run in parallel. */
export async function connect(uri, { database: databaseOverride } = {}) {
  const url = new URL(uri);
  const database = databaseOverride ?? url.pathname.replace(/^\//, '');
  const credentials = {
    host: url.hostname,
    port: Number(url.port) || 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
  };

  const admin = await mysql.createConnection(credentials);
  await admin.query(`CREATE DATABASE IF NOT EXISTS \`${database}\``);
  await admin.end();

  const pool = mysql.createPool({
    ...credentials,
    database,
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    connectionLimit: 4,
  });

  return { pool, client: createForgeSqlClient(pool) };
}
