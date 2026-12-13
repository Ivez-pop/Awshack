/** Minimal database port. Repositories depend on this, never on `pg` directly. */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<{ rows: T[]; rowCount: number }>;
  /** Runs fn in one transaction; commits on resolve, rolls back on throw. */
  transaction<R>(fn: (tx: Db) => Promise<R>): Promise<R>;
}
