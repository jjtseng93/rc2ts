import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

// Binder discriminants belong to the input. The index remains a borrowed
// receiver: reading its checked integer never shifts its depth.
export function boundDebug(ctx:RecordIndex){
  const binder=definition(ctx.scope,"BoundVarIndexKind","enum","rustc_type_ir::binder");
  signature(binder,"pub enum BoundVarIndexKind{Bound(DebruijnIndex),Canonical,}");
  const root=definition(binder,"DebruijnIndex","struct","rustc_type_ir");
  signature(root,"pub struct DebruijnIndex{const INNERMOST=0;}");
  const d=root.source().items.get("debug_bound_var");
  need(root.orderedIndex?.(["DebruijnIndex"])&&root.prelude("write")&&d&&d.vis==="pub"&&!d.attrs.length&&
    shape(d.row,`pub fn debug_bound_var<T:std::fmt::Write>(
      fmt:&mut T,bound_index:BoundVarIndexKind,var:impl std::fmt::Debug,
    )->Result<(),std::fmt::Error>{
      match bound_index{
        BoundVarIndexKind::Bound(debruijn)=>{
          if debruijn==INNERMOST{write!(fmt,"^{var:?}")}else{write!(fmt,"^{}_{:?}",debruijn.index(),var)}
        }
        BoundVarIndexKind::Canonical=>{write!(fmt,"^c_{:?}",var)}
      }
    }`),"bound variable debug");
  const data=ctx.relative(root,"dbg");
  ctx.provide(root,"dbg",`export {write_debug as write} from "@rc2ts/collections"
export type {Result} from "@rc2ts/compat"
export namespace std {
    export namespace fmt {
        export type Write=import("@rc2ts/compat").fmt.Write
        export type Debug=import("@rc2ts/collections").debug_fmt.Debug
        export type Error=globalThis.Error
    }
}
export const INNERMOST=0
export const BoundVarIndexKind={Bound:0,Canonical:1} as const
export type BoundVarIndexKind={tag:0;debruijn:{readonly i:number;index():number}}|{tag:1}
`);
  const code=`import {std,Result,write,BoundVarIndexKind,INNERMOST} from "${data}"
export function debug_bound_var<T extends std.fmt.Write>(
    fmt:T,
    bound_index:BoundVarIndexKind,
    $var:std.fmt.Debug,
):Result<void,std.fmt.Error>{
    switch (bound_index.tag) {
        case BoundVarIndexKind.Bound:{
            let {debruijn}=bound_index
            if(debruijn.i===INNERMOST){
                return write(fmt,"^{var:?}",$var)
            }else{
                return write(fmt,"^{}_{:?}",debruijn.index(),$var)
            }
        }
        case BoundVarIndexKind.Canonical:{
            return write(fmt,"^c_{:?}",$var)
        }
    }
}
`;
  checkSimilarity(root.id+"::debug_bound_var",d.row.join(" "),code);
  ctx.provide(root,"debug",code);
  return {path:ctx.relative(root,"debug"),data};
}
