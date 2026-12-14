// Same Worker, with every SQL statement logged with the rows it read and wrote (budget test only)
import worker from "../../src/worker.js";
import { Registry as R } from "../../src/registry.js";
import { Player as P } from "../../src/player.js";
import { Lobby as L } from "../../src/lobby.js";

function count(name, ctx) {
  const sql = ctx.storage.sql, exec = sql.exec.bind(sql);
  // read after the caller consumed the cursor: rowsRead grows while it is iterated
  sql.exec = (q, ...args) => {
    const c = exec(q, ...args);
    queueMicrotask(() => console.log(`ROWS|${name}|${c.rowsRead}|${c.rowsWritten}|${q.replace(/\s+/g, " ").trim().slice(0, 90)}`));
    return c;
  };
}

export class Registry extends R { constructor(ctx, env) { count("Registry", ctx); super(ctx, env); } }
export class Player extends P { constructor(ctx, env) { count("Player", ctx); super(ctx, env); } }
export class Lobby extends L { constructor(ctx, env) { count("Lobby", ctx); super(ctx, env); } }
export default worker;
