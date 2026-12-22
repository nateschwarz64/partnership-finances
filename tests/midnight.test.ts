import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";
import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, expect, test } from "vitest";
import { COPY_TABLES, copyStopped } from "@/lib/backup";
import { restoreSql } from "../scripts/restore-copy.mjs";
import { as, freshDb, NATE, one, rows, STRANGER } from "./db";

// The real script, run against the test database with stand-ins for Google's side of it.
const KEY = "a".repeat(48);
let db: PGlite;
type F = { id: string; name: string; mimeType?: string; parents?: string[]; body?: string; trashed?: boolean };

function google(key = KEY) {
  const files: F[] = [], props = new Map<string, string>(), triggers: string[] = [], calls: string[] = [];
  let clock = new Date("2026-06-10T06:05:00Z");
  class FakeDate extends Date { constructor(...a: [] | [string]) { if (a.length) super(a[0]); else super(clock); } }
  const queue: { fn: string; args: Record<string, unknown> }[] = [];
  // The script is written without waiting for answers, as Google runs it; answers are gathered first and replayed.
  const answers = new Map<string, unknown>();
  const box = {
    Date: FakeDate, JSON, Error, Math,
    Logger: { log: () => {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => props.get(k) ?? null, setProperty: (k: string, v: string) => { props.set(k, v); } }) },
    ScriptApp: { getProjectTriggers: () => [], deleteTrigger: () => {}, newTrigger: (f: string) => { const t = { timeBased: () => t, everyDays: () => t, atHour: () => t, inTimezone: () => t, create: () => { triggers.push(f); } }; return t; } },
    Utilities: { DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 }, computeDigest: (_a: number, s: string) => createHash("sha256").update(s).digest(), base64Encode: (b: Buffer) => b.toString("base64"),
      formatDate: (d: Date) => d.toISOString().slice(0, 16).replace("T", "-").replace(":", ""), newBlob: (s: string) => s },
    Drive: { Files: {
      create: (f: Omit<F, "id">, body: string | null) => { const x = { ...f, id: `f${files.length}`, body: body ?? undefined }; files.unshift(x); return x; },
      get: (id: string) => { const f = files.find((x) => x.id === id); if (!f) throw new Error("not found"); return f; },
      list: ({ q }: { q: string }) => ({ files: files.filter((f) => f.parents && q.includes(f.parents[0]) && !f.trashed) }),
      update: (p: Partial<F>, id: string) => Object.assign(files.find((x) => x.id === id)!, p),
    } },
    UrlFetchApp: { fetch: (url: string, o: { payload: string }) => {
      const fn = url.split("/rpc/")[1], id = `${fn}${o.payload}`; calls.push(fn);
      if (!answers.has(id)) { queue.push({ fn, args: JSON.parse(o.payload) }); throw new Error("ASK"); }
      const a = answers.get(id) as { code: number; text: string };
      return { getResponseCode: () => a.code, getContentText: () => a.text };
    } },
  };
  const ctx = vm.createContext(box);
  vm.runInContext(readFileSync("public/midnight-copy/Code.gs.txt", "utf8").replace("PASTE_KEY_HERE", key), ctx);
  async function run(fn: string) {
    answers.clear();
    for (;;) {
      const before = { files: structuredClone(files), props: new Map(props) };
      try { vm.runInContext(`${fn}()`, ctx); return; }
      catch (e) {
        if ((e as Error).message !== "ASK") throw e;
        // Nothing the unfinished try did counts.
        files.splice(0, files.length, ...before.files); props.clear(); before.props.forEach((v, k) => props.set(k, v));
        const { fn: f, args } = queue.pop()!;
        const names = Object.keys(args);
        const answer = await as(db, null, () => rows<{ a: unknown }>(db, `select to_jsonb(public.${f}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")})) a`, Object.values(args)))
          .then((r) => ({ code: 200, text: r[0].a === null || r[0].a === "" ? "" : JSON.stringify(r[0].a) }), (x: Error) => ({ code: 400, text: JSON.stringify({ message: x.message }) }));
        answers.set(`${f}${JSON.stringify(args)}`, answer);
      }
    }
  }
  return { files, triggers, run, copies: () => files.filter((f) => f.body && !f.trashed), at: (d: string) => { clock = new Date(d); } };
}

const setKey = (k: string | null, who: string | null = NATE) => as(db, who, () => rows(db, "select public.pf_set_copy_key($1)", [k]));
beforeEach(async () => {
  db = await freshDb();
  await db.exec("insert into public.pf_partners (first_name) values ('Pat'); insert into public.pf_gifts (gift_date, amount_cents) select date '2020-01-01' + n, 100 + n from generate_series(1, 1500) n; update public.pf_settings set ingest_token_hash = 'the-importer-fingerprint';");
  await setKey(KEY);
});

test("saves everything the first night, nothing on a quiet night, and a new file after a change", async () => {
  const g = google();
  await g.run("setup");
  expect(g.triggers).toEqual(["midnightCopy"]);
  expect(g.copies()).toHaveLength(1);
  const copy = JSON.parse(g.copies()[0].body!);
  expect(Object.keys(copy.tables).sort()).toEqual(Object.keys(COPY_TABLES).sort());
  expect(copy.tables.pf_gifts).toHaveLength(1500);
  expect(g.copies()[0].body).not.toContain("the-importer-fingerprint");
  g.at("2026-06-11T06:05:00Z"); await g.run("midnightCopy");
  expect(g.copies()).toHaveLength(1);
  await db.exec("update public.pf_partners set notes = 'called'");
  g.at("2026-06-12T06:05:00Z"); await g.run("midnightCopy");
  expect(g.copies().map((f) => f.name)).toEqual(["partnership-finances-copy-2026-06-12-0605.json", "partnership-finances-copy-2026-06-10-0605.json"]);
  const s = await one<{ checked_at: Date; saved_at: Date }>(db, "select checked_at, saved_at from public.pf_copy_status");
  expect(s.checked_at && s.saved_at).toBeTruthy();
});

test("a copy from Drive fills a new project", async () => {
  const g = google(); await g.run("midnightCopy");
  const fresh = await freshDb();
  for (const p of restoreSql(JSON.parse(g.copies()[0].body!), { newProject: true })) await fresh.exec(p);
  const sum = "select count(*)::int n, sum(amount_cents)::int s from public.pf_gifts";
  expect(await one(fresh, sum)).toEqual(await one(db, sum));
});

test("keeps the newest 30 and the first of every month", async () => {
  const g = google();
  for (let d = 0; d < 70; d++) {
    g.at(new Date(Date.UTC(2026, 0, 1 + d, 7)).toISOString());
    await db.query("update public.pf_partners set notes = $1", [`day ${d}`]);
    // Only the comparing and tidying matter here, so read the smallest table instead of all of them.
    await db.exec("create or replace function public.pf_copy_tables(p_key text) returns text[] language sql security definer as $$ select array['pf_partners'] $$");
    await g.run("midnightCopy");
  }
  const names = g.copies().map((f) => f.name.slice(26, 36));
  expect(names).toHaveLength(32);
  expect(names[0]).toBe("2026-03-11");
  expect(names.slice(-2)).toEqual(["2026-02-01", "2026-01-01"]);
});

test("the key opens nothing once it's replaced or turned off, and only the household can change it", async () => {
  await expect(google("b".repeat(48)).run("midnightCopy")).rejects.toThrow(/turned this key down/);
  await expect(setKey("c".repeat(48), STRANGER)).rejects.toThrow(/Not allowed/);
  await expect(setKey(null, null)).rejects.toThrow(/permission denied/);
  await setKey(null);
  const g = google();
  await expect(g.run("midnightCopy")).rejects.toThrow(/turned this key down/);
  expect(g.files).toEqual([]);
  for (const sql of ["select public.pf_copy_tables(null)", "select public.pf_copy_rows('', 'pf_gifts', 0)", "select public.pf_copy_rows(null, 'pf_gifts', 0)", "select public.pf_copy_done(null, true)"])
    await expect(as(db, null, () => rows(db, sql)), sql).rejects.toThrow(/Not allowed/);
});

test("the key reads this app only, and can't change anything", async () => {
  for (const t of ["profiles", "household_emails", "pf_copy_status", "pf_v_fund_months", "pf_gifts; drop table pf_gifts"])
    await expect(as(db, null, () => rows(db, "select public.pf_copy_rows($1, $2, 0)", [KEY, t])), t).rejects.toThrow(/Not allowed/);
  await expect(as(db, NATE, () => rows(db, "select key_hash from public.pf_copy_status"))).rejects.toThrow(/permission denied/);
  await expect(as(db, NATE, () => rows(db, "update public.pf_copy_status set checked_at = now()"))).rejects.toThrow(/permission denied/);
});

test("Home speaks up after three missed nights", () => {
  const now = Date.parse("2026-06-10T12:00:00Z");
  expect(copyStopped(null, now)).toBe(false);
  expect(copyStopped({ on_since: null, checked_at: null, saved_at: null }, now)).toBe(false);
  expect(copyStopped({ on_since: "2026-01-01T00:00:00Z", checked_at: "2026-06-08T06:00:00Z", saved_at: null }, now)).toBe(false);
  expect(copyStopped({ on_since: "2026-01-01T00:00:00Z", checked_at: "2026-06-06T06:00:00Z", saved_at: null }, now)).toBe(true);
  expect(copyStopped({ on_since: "2026-06-01T00:00:00Z", checked_at: null, saved_at: null }, now)).toBe(true);
});
