import { expect, test } from "bun:test";
import { translate } from "../src/translate";

test("execute entry_point_type translated from rustc_ast", async () => {
  const source = await Bun.file(import.meta.dir + "/../compiler/rustc_ast/src/entry.rs").text();
  const ts = translate(source);
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(ts);
  const { entry_point_type, EntryPointType } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
  expect(entry_point_type(false, true, "main")).toBe(EntryPointType.MainNamed);
  expect(entry_point_type(false, false, "main")).toBe(EntryPointType.OtherMain);
  expect(entry_point_type(true, false, "test")).toBe(EntryPointType.RustcMainAttr);
  expect(entry_point_type(false, true, "helper")).toBe(EntryPointType.None);
  expect(entry_point_type(false, true, null)).toBe(EntryPointType.None);
});
