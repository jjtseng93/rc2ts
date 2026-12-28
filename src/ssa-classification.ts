// A local classification pass starts each local at a single unit variant,
// then assigns another variant to places captured by an or-pattern.
import {implementationItems} from "./associated-impl-syntax";
import {ensure} from "./body-inputs";
import {binding} from "./host-project";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {assignmentInputs} from "./ssa-inputs";
import {substitute} from "./visitor-walker";

export function ssaClassification(tokens:Row,ctx:RecordIndex){
  const group=implementationItems(tokens,["enum","impl","fn"]);
  ensure(group?.items.length===3,"unexpected classification module");
  const imports=group.groups.flat();
  ensure(imports.length===3&&imports.every((u,i)=>!u.extern&&!u.vis&&u.glob===(i!==0)&&
    u.path.join("::")===["rustc_index::IndexVec","rustc_middle::mir::StatementKind","crate::prelude"][i]),
    "unverified classification imports");
  const [kind,methods,pass]=group.items,vars:Capture=Object.create(null);
  requireShape(kind.d.row,`#[derive(Copy,Clone,Debug,PartialEq,Eq,Hash)]
    pub(crate) enum @kind{@first,@second,}`,vars);
  requireShape(methods.d.row,`impl @kind{
    pub(crate) fn @check<'@life>(self,@cx:&FunctionCx<'_,'_,'@life>,@ty:Ty<'@life>)->bool{
      self==@kind::@enabled&&(@cx.clif_type(@ty).is_some()||@cx.clif_pair_type(@ty).is_some())
    }
  }`,vars);
  const template=(patterns:string)=>`pub(crate) fn @run(@fx:&FunctionCx<'_,'_,'_>)->IndexVec<Local,@kind>{
    let mut @map=@fx.mir.local_decls.iter().map(|_|@kind::@init).collect::<IndexVec<Local,@kind>>();
    for @bb in @fx.mir.basic_blocks.iter(){
      for @stmt in @bb.statements.iter(){
        if let Assign(@pair)=&@stmt.kind&&let ${patterns}=&@pair.1{
          @map[@place.local]=@kind::@set;
        }
      }
    }
    @map
  }`;
  const ref="Rvalue::Ref(_,_,@place)",raw="Rvalue::RawPtr(_,@place)";
  const forward=shape(pass.d.row,template(ref+"|"+raw),{...vars});
  const a=forward??shape(pass.d.row,template(raw+"|"+ref),{...vars});
  ensure(a,"unsupported place assignment");
  const arms=[a.first,a.second],names=["IndexVec","Local","Rvalue","FunctionCx","Ty","Assign","bool"];
  ensure(a.first!==a.second&&[a.enabled,a.init,a.set].every(v=>arms.includes(v)),"unresolved classification");
  for(const v of Object.values(a))binding(v);
  for(const locals of [["self",a.cx,a.ty],[a.fx,a.map,a.bb,a.stmt,a.pair,a.place]]){
    const all=[a.kind,a.run,...names,...locals];
    ensure(new Set(all).size===all.length,"ambiguous local");
  }
  const inputs=assignmentInputs(ctx);
  ctx.provide(ctx.scope,"imports",inputs);
  const path=ctx.relative(ctx.scope,"imports"),code=(s:string)=>substitute(s,a);
  const [left,right]=forward?["Ref","RawPtr"]:["RawPtr","Ref"];
  return [
    ...group.notes(1),'import { IndexVec, Assign, FunctionCx, Ty, Local, Rvalue, bool } from "'+path+'";',"",
    ...group.notes(kind.at+1),code("export enum @kind {"),code("    @first,"),code("    @second,"),"}","",
    ...group.notes(methods.at+1),"export const "+a.kind+"Impl = {",
    code("    @check<$@life>(self: @kind, @cx: FunctionCx<$@life>, @ty: Ty<$@life>): bool {"),
    code("        return self === @kind.@enabled && (@cx.clif_type(@ty).is_some() || @cx.clif_pair_type(@ty).is_some());"),
    "    }","};","",
    ...group.notes(pass.at+1),code("export function @run<T>(@fx: FunctionCx<T>): IndexVec<Local, @kind> {"),
    code("    let @map = @fx.mir.local_decls.iter().map(_ => @kind.@init).collect(IndexVec<Local, @kind>);"),"",
    code("    for (let @bb of @fx.mir.basic_blocks.iter()) {"),
    code("        for (let @stmt of @bb.statements.iter()) {"),
    code("            let @pair = Assign(@stmt.kind);"),
    code("            if (@pair) {"),
    code("                const @place = Rvalue."+left+"(@pair[1]) ?? Rvalue."+right+"(@pair[1]);"),
    code("                if (@place) {"),
    code("                    @map.set(@place.local, @kind.@set);"),
    "                }","            }","        }","    }","",code("    return @map;"),"}",
    ...group.notes(Infinity),"",
  ].join("\n");
}
