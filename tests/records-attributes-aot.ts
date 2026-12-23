import {MayDangleParser,ComptimeParser,AlwaysGcaParser,UncheckedTypeAliasParser} from "../output/rustc_attr_parsing/src/attributes/semantics";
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
console.log(JSON.stringify(MayDangleParser.ALLOWED_TARGETS),JSON.stringify(MayDangleParser.CREATE(span)));
console.log(JSON.stringify(ComptimeParser.ALLOWED_TARGETS),JSON.stringify(ComptimeParser.CREATE(span)));
console.log(AlwaysGcaParser.PATH[0],AlwaysGcaParser.STABILITY.gate_name,AlwaysGcaParser.CREATE(span));
console.log(UncheckedTypeAliasParser.PATH[0],UncheckedTypeAliasParser.STABILITY.gate_name,UncheckedTypeAliasParser.CREATE(span));
