import type { SupabaseClient } from "@supabase/supabase-js";

export interface ReportRow {
  run_date: string;
  kind: string;
  universe?: string;
  status: string;
  note?: string | null;
  market?: unknown;
  ranking?: unknown;
  review?: unknown;
  ai_text?: string | null;
  ai_error?: string | null;
  top_symbols?: string[] | null;
  created_at?: string;
}

export interface UsageRow {
  user_id: string;
  kind: string;
  created_at: string;
}

export interface CheckRow {
  id?: string;
  user_id: string;
  symbol: string;
  result: unknown;
  ai_text: string | null;
  created_at?: string;
}

export interface PaperRow {
  id: string;
  user_id: string;
  check_id: string | null;
  symbol: string;
  trade_date: string;
  entry_ts: string;
  entry: number;
  stop: number;
  target: number;
  qty: number;
  status: string;
  exit_price: number | null;
  pnl: number | null;
  created_at: string;
  settled_at: string | null;
}

export interface FakeUser {
  id: string;
  email: string | null;
}

export interface FakeState {
  reports: ReportRow[];
  settings: Record<string, unknown> | null;
  checks: CheckRow[];
  usage: UsageRow[];
  watchlist: string[];
  paperTrades: PaperRow[];
  appSettings: Record<string, unknown> | null;
  rpcCalls: Array<{ name: string; args: Record<string, unknown> }>;
  users: Record<string, FakeUser>;
  failWatchlist: boolean;
  failReports: boolean;
}

export function makeState(partial: Partial<FakeState> = {}): FakeState {
  return {
    reports: [],
    settings: null,
    checks: [],
    usage: [],
    watchlist: [],
    paperTrades: [],
    appSettings: null,
    rpcCalls: [],
    users: {},
    failWatchlist: false,
    failReports: false,
    ...partial,
  };
}

interface FakeResult {
  data: unknown;
  error: { message: string } | null;
  count?: number | null;
}

type Filter = {
  op: "eq" | "gte" | "lt" | "neq";
  column: string;
  value: unknown;
};

class FakeQuery implements PromiseLike<FakeResult> {
  private filters: Filter[] = [];
  private orderBy: { column: string; ascending: boolean } | null = null;
  private limitN: number | null = null;
  private mode: "select" | "insert" | "upsert" | "update" = "select";
  private payload: unknown = null;
  private conflictColumns: string[] = [];
  private countExact = false;

  constructor(
    private readonly state: FakeState,
    private readonly table: string,
  ) {}

  select(_columns = "*", opts?: { count?: string; head?: boolean }): this {
    this.countExact = opts?.count === "exact";
    return this;
  }

  insert(payload: unknown): this {
    this.mode = "insert";
    this.payload = payload;
    return this;
  }

  upsert(payload: unknown, opts?: { onConflict?: string }): this {
    this.mode = "upsert";
    this.payload = payload;
    this.conflictColumns = (opts?.onConflict ?? "run_date,kind").split(",");
    return this;
  }

  update(payload: unknown): this {
    this.mode = "update";
    this.payload = payload;
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters.push({ op: "eq", column, value });
    return this;
  }

  gte(column: string, value: unknown): this {
    this.filters.push({ op: "gte", column, value });
    return this;
  }

  lt(column: string, value: unknown): this {
    this.filters.push({ op: "lt", column, value });
    return this;
  }

  neq(column: string, value: unknown): this {
    this.filters.push({ op: "neq", column, value });
    return this;
  }

  order(column: string, opts?: { ascending?: boolean }): this {
    this.orderBy = { column, ascending: opts?.ascending ?? true };
    return this;
  }

  limit(n: number): this {
    this.limitN = n;
    return this;
  }

  maybeSingle(): Promise<FakeResult> {
    return this.run(true);
  }

  then<R1 = FakeResult, R2 = never>(
    onfulfilled?: ((value: FakeResult) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    return this.run(false).then(onfulfilled, onrejected);
  }

  private matches(row: Record<string, unknown>): boolean {
    return this.filters.every((filter) => {
      const value = row[filter.column];
      const actual =
        filter.column === "universe" && value === undefined ? "nifty50" : value;
      if (filter.op === "gte") return String(value) >= String(filter.value);
      if (filter.op === "lt") return String(value) < String(filter.value);
      if (filter.op === "neq") return actual !== filter.value;
      return actual === filter.value;
    });
  }

  private async run(single: boolean): Promise<FakeResult> {
    if (this.mode === "insert") return this.runInsert();
    if (this.mode === "upsert") return this.runUpsert();
    if (this.mode === "update") return this.runUpdate();

    switch (this.table) {
      case "watchlist":
        if (this.state.failWatchlist) return { data: null, error: { message: "watchlist unavailable" } };
        return { data: this.state.watchlist.map((symbol) => ({ symbol })), error: null };

      case "settings":
        return { data: this.state.settings, error: null };

      case "app_settings":
        return { data: this.state.appSettings, error: null };

      case "checks": {
        const rows = this.state.checks.filter((row) =>
          this.matches(row as unknown as Record<string, unknown>),
        );
        return { data: single ? (rows[0] ?? null) : rows, error: null };
      }

      case "paper_trades": {
        const rows = this.state.paperTrades
          .filter((row) => this.matches(row as unknown as Record<string, unknown>))
          .sort((a, b) => {
            if (!this.orderBy) return 0;
            const av = String((a as unknown as Record<string, unknown>)[this.orderBy.column]);
            const bv = String((b as unknown as Record<string, unknown>)[this.orderBy.column]);
            const cmp = av < bv ? -1 : av > bv ? 1 : 0;
            return this.orderBy.ascending ? cmp : -cmp;
          })
          .slice(0, this.limitN ?? undefined);
        if (this.countExact) {
          return { data: null, error: null, count: rows.length };
        }
        return { data: single ? (rows[0] ?? null) : rows, error: null, count: rows.length };
      }

      case "reports": {
        if (this.state.failReports) return { data: null, error: { message: "reports unavailable" } };
        const rows = this.state.reports
          .filter((row) => this.matches(row as unknown as Record<string, unknown>))
          .sort((a, b) => {
            if (!this.orderBy) return 0;
            const av = String((a as unknown as Record<string, unknown>)[this.orderBy.column]);
            const bv = String((b as unknown as Record<string, unknown>)[this.orderBy.column]);
            const cmp = av < bv ? -1 : av > bv ? 1 : 0;
            return this.orderBy.ascending ? cmp : -cmp;
          })
          .slice(0, this.limitN ?? undefined);
        return { data: single ? (rows[0] ?? null) : rows, error: null };
      }

      case "usage_log": {
        const rows = this.state.usage.filter((row) =>
          this.matches(row as unknown as Record<string, unknown>),
        );
        if (this.countExact) return { data: null, error: null, count: rows.length };
        return { data: rows, error: null, count: rows.length };
      }

      default:
        return { data: null, error: { message: `unsupported table ${this.table}` } };
    }
  }

  private async runInsert(): Promise<FakeResult> {
    const row = { ...(this.payload as Record<string, unknown>) };

    if (this.table === "usage_log") {
      this.state.usage.push({
        user_id: String(row.user_id),
        kind: String(row.kind),
        created_at: new Date().toISOString(),
      });
    } else if (this.table === "checks") {
      this.state.checks.push({
        id: typeof row.id === "string" ? row.id : `check-${this.state.checks.length + 1}`,
        user_id: String(row.user_id),
        symbol: String(row.symbol),
        result: row.result,
        ai_text: (row.ai_text as string | null) ?? null,
        created_at:
          typeof row.created_at === "string" ? row.created_at : new Date().toISOString(),
      });
    } else if (this.table === "paper_trades") {
      this.state.paperTrades.push({
        id: typeof row.id === "string" ? row.id : `paper-${this.state.paperTrades.length + 1}`,
        user_id: String(row.user_id),
        check_id: (row.check_id as string | null) ?? null,
        symbol: String(row.symbol),
        trade_date: String(row.trade_date),
        entry_ts: String(row.entry_ts),
        entry: Number(row.entry),
        stop: Number(row.stop),
        target: Number(row.target),
        qty: Number(row.qty),
        status: String(row.status ?? "open"),
        exit_price: (row.exit_price as number | null) ?? null,
        pnl: (row.pnl as number | null) ?? null,
        created_at: new Date().toISOString(),
        settled_at: (row.settled_at as string | null) ?? null,
      });
    }

    return { data: null, error: null };
  }

  private async runUpdate(): Promise<FakeResult> {
    const payload = this.payload as Record<string, unknown>;

    if (this.table === "paper_trades") {
      for (const row of this.state.paperTrades) {
        if (this.matches(row as unknown as Record<string, unknown>)) {
          Object.assign(row, payload);
        }
      }
      return { data: null, error: null };
    }

    if (this.table === "app_settings" && this.state.appSettings) {
      Object.assign(this.state.appSettings, payload);
      return { data: null, error: null };
    }

    return { data: null, error: { message: `unsupported update ${this.table}` } };
  }

  private async runUpsert(): Promise<FakeResult> {
    if (this.table !== "reports") return { data: null, error: { message: `unsupported upsert ${this.table}` } };

    const row = this.payload as ReportRow;
    const index = this.state.reports.findIndex(
      (item) =>
        this.conflictColumns.every((column) => {
          const value = (item as unknown as Record<string, unknown>)[column];
          const actual = column === "universe" && value === undefined ? "nifty50" : value;
          return actual === (row as unknown as Record<string, unknown>)[column];
        }),
    );
    const stored = { created_at: new Date().toISOString(), ...row };
    if (index >= 0) this.state.reports[index] = stored;
    else this.state.reports.push(stored);

    return { data: null, error: null };
  }
}

/** A Supabase-shaped fake covering only the calls this app makes. */
export function makeClient(state: FakeState): SupabaseClient {
  const client = {
    from: (table: string) => new FakeQuery(state, table),
    rpc: async (name: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ name, args });
      return { data: null, error: null };
    },
    auth: {
      getUser: async (token: string) => {
        const user = state.users[token];
        return user
          ? { data: { user: { id: user.id, email: user.email } }, error: null }
          : { data: { user: null }, error: { message: "invalid token" } };
      },
    },
  };

  return client as unknown as SupabaseClient;
}
