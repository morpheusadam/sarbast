const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;

/** A backup as PostgreSQL inserts. Each row stays the text the server wrote, so no amount is rounded here. */
export function backupToSql(backup: string): string {
  const rows = [...backup.matchAll(/^\{"table":"([^"\\]+)","row":(\{.*\})\}$/gm)].filter(
    ([, table]) => table !== "_file",
  );
  const inserts = rows.map(
    ([, table = "", row = ""]) =>
      `insert into "${table}" select * from jsonb_populate_record(null::"${table}", ${quote(row)});`,
  );
  return ["-- Zmeryar Desktop: all data of one company, for PostgreSQL", "begin;", ...inserts, "commit;", ""].join(
    "\n",
  );
}
