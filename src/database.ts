// The subset of D1's query API used by the application. A batch must commit
// all its statements in order or leave no effects.
export interface Result<T = Record<string, unknown>> {
  results: T[];
  meta: { changes: number };
}
export interface Statement {
  all<T = Record<string, unknown>>(): Promise<Result<T>>;
  run(): Promise<Result>;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
}
export interface Database {
  readonly dialect?: "postgres";
  prepare(sql: string): { bind(...args: unknown[]): Statement };
  batch(stmts: Statement[]): Promise<Result[]>;
}
