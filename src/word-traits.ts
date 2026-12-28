// Keep trait implementations in the translated module. Direct slots give
// Bun a concrete receiver for each trait while preserving its Output type.
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import type {Capture} from "./record-repetitions";
import {scalarTypes} from "./scalar-cursor";
import {need} from "./traversal-model";

export function wordTraits(ctx:RecordIndex,a:Capture){
  const s=ctx.scope;
  scalarTypes(s,["usize","bool"],["From","Copy","Clone","Debug"]);
  for(const k of ["Div","Mul"])need(s.find([k])?.external==="core::ops::arith::"+k,"word trait "+k);
  for(const k of ["Formatter","Result","Display"])
    need(s.find(["fmt",k])?.external==="core::fmt::"+k,"formatter "+k);
  const root=definition(s,"rustc_error_messages::IntoDiagArg","trait","rustc_error_messages");
  definition(s,"rustc_error_messages::DiagArgValue","enum",root.id);
  signature(root,"fn full_string(self)->DiagArgValue;");
  const dep=root.child("diagnostic_impls");
  need(dep?.local&&dep.source().tokens.includes("usize")&&
    ctx.load(dep)?.includes("export const for_number = "),"missing integer diagnostic method");
  return `import { usize as word, unsigned_fmt } from "@rc2ts/host";
import { for_number as full_string } from ${JSON.stringify(ctx.relative(dep))};
import type { DiagArgValue } from ${JSON.stringify(ctx.relative(dep,"api"))};
export type bool = boolean;
export type usize = word;
export const usize = {
    MAX:word.MAX,
    cast(n:usize){return word.cast(n);},
    fmt:unsigned_fmt.number,
    full_string
};
interface Inherent {
    "new"(value:usize):Self;
    ${a.unlimited}():Self;
    ${a.within}(self:Self,value:usize):bool;
}
type Convert<T>={from(value:T):Self};
type Display={fmt(self:Self,f:fmt.Formatter):fmt.Result};
type DivOp<T>={type:{Output:typeof Self},div(self:Self,rhs:T):Self};
type MulOp<T>={type:{Output:typeof Self},mul(self:Self,rhs:T):Self};
type Diagnose={full_string(self:Self):DiagArgValue};
export class Self {
    constructor(readonly v0:usize){word.check(v0);}
    static new(value:usize){return impl.inherent.new(value);}
    static from(value:usize){return impl.From_usize_for_${a.name}.from(value);}
    static ${a.unlimited}(){return impl.inherent.${a.unlimited}();}
    ${a.within}(value:usize){return impl.inherent.${a.within}(this,word.check(value));}
    fmt(f:fmt.Formatter){return impl.fmt_Display_for_${a.name}(this,f);}
    div(rhs:usize){return impl.Div_usize_for_${a.name}.div(this,word.check(rhs));}
    mul(rhs:usize){return impl.Mul_usize_for_${a.name}.mul(this,word.check(rhs));}
    full_string(){return impl.rustc_error_messages_IntoDiagArg_for_${a.name}.full_string(this);}
}
export namespace Self {export type Output=Self}
export namespace fmt {
    export type Formatter=unsigned_fmt.Formatter;
    export type Result=unsigned_fmt.Result;
}
export namespace rustc_error_messages {
    export type DiagArgValue=import(${JSON.stringify(ctx.relative(dep,"api"))}).DiagArgValue;
}
export type From=Convert<usize>;
export type Div=DivOp<usize>;
export type Mul=MulOp<usize>;
class Table {
    declare inherent:Inherent;
    declare From_usize_for_${a.name}:From;
    declare fmt_Display_for_${a.name}:Display["fmt"];
    declare Div_usize_for_${a.name}:Div;
    declare Mul_usize_for_${a.name}:Mul;
    declare rustc_error_messages_IntoDiagArg_for_${a.name}:Diagnose;
    ${a.name}(ops:Inherent):typeof Self {this.inherent=ops;return Self;}
}
export const impl = new Table();
`;
}
