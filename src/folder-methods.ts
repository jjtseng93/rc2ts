// Lower the ordinary and fallible defaults from the same folder protocol.
// The associated interner slots are type-only, never read as JS fields.
import {basename} from "node:path";
import {signature} from "./lint-handler";
import {definition} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import {decl,members} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

const slots=[
  ["binder","ty::Binder<I,T>","ty.Binder<I,T>"],["ty","I::Ty",'I["Ty"]'],
  ["region","Region<I>","Region<I>"],["const","Const<I>","Const<I>"],
  ["predicate","P","P"],["clauses","I::Clauses",'I["Clauses"]']
];

function folder(owner:RecordScope,fallible:boolean){
  const name=fallible?"FallibleTypeFolder":"TypeFolder",prefix=fallible?"try_":"";
  const {row}=decl(binding(owner,name,"trait")),open=row.indexOf("{");
  requireShape(row.slice(0,open),"pub trait "+name+"<I:Interner>:Sized",{});
  const entries=[...members(row,open)];
  const lines=["export abstract class "+name+"<I extends Interner<I>"+(fallible?", SelfError=unknown":"")+"> {"];
  if(fallible){
    requireShape(entries.shift()?.row??[],"type Error;",{});
    lines.push("    declare Error: SelfError;");
  }
  requireShape(entries.shift()?.row??[],"fn cx(&self)->I;",{});
  lines.push("    abstract cx(): I;");
  const missing=new Map(slots.map(([id,rs,ts])=>[prefix+"fold_"+id,{id,rs,ts}]));
  for(const method of entries){
    const fn=method.row[1],slot=missing.get(fn);
    need(slot&&missing.delete(fn),"folder method");
    const {id,rs,ts}=slot,a:Capture={};
    const binder=id==="binder",pred=id==="predicate",region=id==="region";
    const params=binder?"<T>":pred?"<P:PredicateProxy<I>>":"";
    const result=fallible?"Result<"+rs+",Self::Error>":rs;
    const expr=region?(fallible?"Ok(@v)":"@v"):"@v."+prefix+"super_fold_with(self)";
    requireShape(method.row,"fn "+fn+params+"(&mut self,@v:"+rs+")->"+result+
      (binder?" where T:TypeFoldable<I>,":"")+"{"+expr+"}",a);
    const generic=binder?"<T extends TypeFoldable<I,T>>":pred?"<P extends PredicateProxy<I>>":"";
    const ret=fallible?"Result<"+ts+", SelfError>":ts;
    lines.push(substitute("    "+fn+generic+"(this: this, @v: "+ts+"): "+ret+" {\n        return "+
      expr.replace("(self)","(this)")+"\n    }",a));
  }
  need(!missing.size,"missing folder methods");
  return {row,ts:[...lines,"}"].join("\n")};
}

export function folderMethods(ctx:RecordIndex,owner:RecordScope){
  definition(owner,"Interner","trait","rustc_type_ir::interner");
  definition(owner,"TypeVisitable","trait","rustc_type_ir::visit");
  definition(owner,"ty::Binder","struct","rustc_type_ir::binder");
  definition(owner,"Const","struct","rustc_type_ir::sty::consts");
  definition(owner,"Region","struct","rustc_type_ir::sty");
  const normal=folder(owner,false),fallible=folder(owner,true);
  const rows=["TypeFoldable","TypeSuperFoldable"].map(n=>decl(binding(owner,n,"trait")).row);
  requireShape(rows[0],`pub trait TypeFoldable<I:Interner>:TypeVisitable<I>+Clone{
    fn try_fold_with<F:FallibleTypeFolder<I>>(self,folder:&mut F)->Result<Self,F::Error>;
    fn fold_with<F:TypeFolder<I>>(self,folder:&mut F)->Self;
  }`,{});
  requireShape(rows[1],`pub trait TypeSuperFoldable<I:Interner>:TypeFoldable<I>{
    fn try_super_fold_with<F:FallibleTypeFolder<I>>(self,folder:&mut F,)->Result<Self,F::Error>;
    fn super_fold_with<F:TypeFolder<I>>(self,folder:&mut F)->Self;
  }`,{});
  const rust=["use crate::visit::TypeVisitable;use crate::{self as ty,Const,Interner,Region};",
    ...rows.flat(),...normal.row,...fallible.row].join(" ");
  signature(owner,"pub trait PredicateProxy<I:Interner>:TypeSuperFoldable<I>+TypeSuperVisitable<I>+Flags+Copy");
  const file=basename(owner.file,".rs");
  const inputs=ctx.provide(owner,"inputs",`import type { TypeSuperFoldable, TypeFolder, FallibleTypeFolder } from "./${file}.folder";
import type { Result } from "@rc2ts/compat";
export { Ok, type Result } from "@rc2ts/compat";
export interface Clone { clone():this }
export interface TypeVisitable<I> { has_non_region_infer():boolean; has_infer():boolean; has_type_flags(flags:number):boolean }
interface FoldableSlot<I extends Interner<I>,K extends keyof I> {
    super_fold_with<F extends TypeFolder<I>>(folder:F):I[K];
    try_super_fold_with<F extends FallibleTypeFolder<I>>(folder:F):Result<I[K],F["Error"]>;
}
export interface Interner<I extends Interner<I>> {
    readonly Ty: FoldableSlot<I,"Ty">;
    readonly Const: FoldableSlot<I,"Const">;
    readonly Clauses: FoldableSlot<I,"Clauses">;
    readonly Region: unknown;
}
export namespace ty {
    export interface Binder<I extends Interner<I>,T> extends TypeSuperFoldable<I,Binder<I,T>> {}
}
export type Region<I extends Interner<I>> = I["Region"];
export type Const<I extends Interner<I>> = I["Const"];
export interface PredicateProxy<I extends Interner<I>> extends TypeVisitable<I> {
    super_fold_with<F extends TypeFolder<I>>(folder:F):this;
    try_super_fold_with<F extends FallibleTypeFolder<I>>(folder:F):Result<this,F["Error"]>;
}
`);
  const ts=`import { TypeVisitable, ty, Const, Interner, Region, Clone, PredicateProxy, Result, Ok } from "./${file}.inputs";

export type TypeFoldable<I extends Interner<I>, Self> = TypeVisitable<I> & Clone & {
    try_fold_with<F extends FallibleTypeFolder<I>>(this: Self, folder: F): Result<Self, F["Error"]>;
    fold_with<F extends TypeFolder<I>>(this: Self, folder: F): Self;
}
export type TypeSuperFoldable<I extends Interner<I>, Self> = TypeFoldable<I,Self> & {
    try_super_fold_with<F extends FallibleTypeFolder<I>>(this: Self, folder: F,): Result<Self, F["Error"]>;
    super_fold_with<F extends TypeFolder<I>>(this: Self, folder: F): Self;
}
${normal.ts}
${fallible.ts}
`;
  const report=checkSimilarity(owner.id+"::TypeFolder",rust,ts);
  return {rust,ts,report,spec:ctx.provide(owner,"folder",ts),inputs};
}
