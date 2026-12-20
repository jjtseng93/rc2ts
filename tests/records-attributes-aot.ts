import {NoImplicitPreludeParser as parser} from "../output/rustc_attr_parsing/src/attributes/no_implicit_prelude";
import {AttributeKind} from "../output/rustc_attr_ir/src/data_structures.AttributeKind";
import {Target} from "../output/rustc_attr_ir/src/target.Target";
import type {Span} from "../output/rustc_span/src/span_encoding.types";

const span={} as Span;
console.log(parser.PATH[0],parser.ON_DUPLICATE,parser.SAFETY,parser.STABILITY,parser.CREATE(span));
console.log(JSON.stringify(parser.ALLOWED_TARGETS));
console.log(Target.Crate,Target.AssocConst("Trait").tag,Target.Fn,AttributeKind.NoImplicitPrelude);
const splat=AttributeKind.Splat(span);
console.log(splat.tag,splat.v0===span);
