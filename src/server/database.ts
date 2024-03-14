import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
export interface Tx {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
}
export interface Database extends Tx {
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
export async function openDatabase(): Promise<Database> {
  if (process.env.DATABASE_URL) {
    const pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 4,
    });
    pool.on('error',error=>console.error('PostgreSQL idle connection closed:',(error as any).code??'UNKNOWN'));
    const adapt = (client: pg.Pool | pg.PoolClient): Tx => ({
      query: async <T>(sql: string, params?: unknown[]) => ({
        rows: (await client.query(sql, params)).rows as T[],
      }),
      exec: (sql: string) => client.query(sql),
    });
    const api = adapt(pool);
    return {
      ...api,
      transaction: async (fn) => {
        for (let attempt = 0; ; attempt++) {
          const client = await pool.connect();
          try {
            await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
            const result = await fn(adapt(client));
            await client.query("COMMIT");
            return result;
          } catch (e) {
            await client.query("ROLLBACK");
            if (
              attempt >= 5 ||
              !["40001", "40P01"].includes(String((e as any).code))
            )
              throw e;
          } finally {
            client.release();
          }
          await new Promise((r) => setTimeout(r, 5 + Math.random() * 20));
        }
      },
      close: () => pool.end(),
    };
  }
  const db = new PGlite(process.env.DATABASE_PATH || undefined);
  await db.waitReady;
  return {
    query: async <T>(sql: string, params?: unknown[]) => ({
      rows: (await db.query(sql, params)).rows as T[],
    }),
    exec: (sql: string) => db.exec(sql),
    transaction: (fn) => db.transaction((tx) => fn(tx as Tx)),
    close: () => db.close(),
  };
}
