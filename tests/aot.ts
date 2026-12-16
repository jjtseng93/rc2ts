// Native smoke test for the generated rustc modules. Keep the input dynamic.
import { Case } from "../output/rustc_ast/src/util/case";
import { EntryPointType, entry_point_type } from "../output/rustc_ast/src/entry";

const mode = Date.now() % 2 === 0 ? Case.Sensitive : Case.Insensitive;
const root = mode === Case.Sensitive;
const entry = entry_point_type(false, root, "main");
if (entry !== (root ? EntryPointType.MainNamed : EntryPointType.OtherMain)
    || entry_point_type(true, false, "other") !== EntryPointType.RustcMainAttr
    || entry_point_type(false, true, null) !== EntryPointType.None
    || entry_point_type(false, true, "other") !== EntryPointType.None) {
  throw new Error("unexpected entry point");
}
console.log("entry + case OK");
