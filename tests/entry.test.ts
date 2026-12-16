import { expect, test } from "bun:test";
import { translate } from "../src/translate";

test("execute entry_point_type translated from rustc_ast", async () => {
  const source = await Bun.file(import.meta.dir + "/../compiler/rustc_ast/src/entry.rs").text();
  const ts = translate(source);
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(ts);
  const { entry_point_type } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
  expect(entry_point_type(false, true, "main")).toBe("MainNamed");
  expect(entry_point_type(false, false, "main")).toBe("OtherMain");
  expect(entry_point_type(true, false, "test")).toBe("RustcMainAttr");
  expect(entry_point_type(false, true, "helper")).toBe("None");
  expect(entry_point_type(false, true, null)).toBe("None");
});
