import { expect, it } from "vitest";
import { backupToSql } from "./sql-export";

it("writes one insert per record, keeps every digit and escapes quotes", () => {
  const sql = backupToSql(
    [
      '{"format":"sotun-backup/1","tables":["party"]}',
      `{"table":"party","row":{"name":"O'Neil","due":12345678901234567890.123}}`,
      '{"table":"_file","row":{"rows":1}}',
      "",
    ].join("\n"),
  );
  expect(sql.match(/^insert/gm)).toHaveLength(1);
  expect(sql).toContain(`'{"name":"O''Neil","due":12345678901234567890.123}'`);
});
