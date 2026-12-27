import {PinV2Parser as parser} from "../output/rustc_attr_parsing/src/attributes/pin_v2";
import type {Span} from "../output/rustc_attr_parsing/src/attributes/pin_v2.sym";
import {Target} from "../output/rustc_attr_ir/src/target.Target";
const allowed=parser.ALLOWED_TARGETS;
if(typeof allowed!=="object"||!("AllowList" in allowed))throw Error("missing policy");
const expected=[{Allow:Target.Enum},{Allow:Target.Struct},{Allow:Target.Union}];
if(JSON.stringify(allowed.AllowList)!==JSON.stringify(expected))throw Error("wrong target list");
console.log(parser.PATH[0],JSON.stringify(parser.STABILITY),JSON.stringify(parser.CREATE({text:"🦀"} as unknown as Span)));
