// Turns a saved copy (More > Save a copy, or one the midnight copy put in Drive) into SQL that puts its rows back. It only writes files; it connects to nothing.
//
//   node scripts/restore-copy.mjs copy.json out/               put back rows that are missing; never changes a row that's still there
//   node scripts/restore-copy.mjs copy.json out/ --new-project  fill a new, empty project after running every migration
//
// Run the files in order in the Supabase SQL editor. Each one is all or nothing, and running one twice is harmless.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const MAX_BYTES = 400_000; // the SQL editor turns away very long queries

export function restoreSql(copy, { newProject = false } = {}) {
  if (copy?.app !== "partnership-finances" || copy.format !== 1) throw new Error("That isn't a copy made by this app.");
  const head = `-- Partnership & Finances copy from ${new Date(copy.made_at).toISOString()}\nbegin;\nset local session_replication_role = replica; -- keep rows exactly as saved\n`;
  const names = Object.keys(copy.tables);
  for (const n of names) if (!/^pf_[a-z_]+$/.test(n)) throw new Error(`Unexpected table ${n}`);
  const parts = [];
  if (newProject) parts.push(`${head}do $$ begin
  if exists (select 1 from public.pf_transactions) or exists (select 1 from public.pf_partners) then
    raise exception 'This project already has data in it. Run without --new-project to put back only what is missing.';
  end if;
end $$;
${names.map((n) => `delete from public.${n};`).join("\n")}
commit;\n`);
  let body = "";
  const flush = () => { if (body) parts.push(`${head}${body}commit;\n`); body = ""; };
  for (const n of names) {
    let chunk = [], size = 0;
    const put = () => { if (chunk.length) { body += insert(n, chunk); if (body.length > MAX_BYTES) flush(); } chunk = []; size = 0; };
    for (const r of copy.tables[n]) {
      // Logins aren't part of the copy, so a new project can't point at the old ones.
      const row = newProject && "created_by" in r ? { ...r, created_by: null } : r;
      const len = JSON.stringify(row).length;
      if (size + len > MAX_BYTES / 2) put();
      chunk.push(row); size += len;
    }
    put();
  }
  flush();
  return parts;
}

function insert(name, rows) {
  const cols = Object.keys(rows[0]).map((c) => `"${c.replace(/"/g, "")}"`).join(", ");
  const json = JSON.stringify(rows);
  let tag = "$copy$"; for (let i = 0; json.includes(tag); i++) tag = `$copy${i}$`;
  return `insert into public.${name} (${cols})\nselect ${cols} from jsonb_populate_recordset(null::public.${name}, ${tag}${json}${tag}::jsonb)\non conflict do nothing;\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [file, out] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  if (!file || !out) { console.error("Usage: node scripts/restore-copy.mjs <copy.json> <out folder> [--new-project]"); process.exit(1); }
  const parts = restoreSql(JSON.parse(readFileSync(file, "utf8")), { newProject: process.argv.includes("--new-project") });
  mkdirSync(out, { recursive: true });
  parts.forEach((p, i) => writeFileSync(join(out, `restore-${String(i + 1).padStart(2, "0")}.sql`), p));
  console.log(`${parts.length} file${parts.length === 1 ? "" : "s"} written to ${out}`);
}
