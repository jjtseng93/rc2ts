import {read} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {patternFlagInputs} from "./pattern-flag-inputs";
import type {RecordIndex} from "./record-index";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

const header=`use std::fmt;

use rustc_data_structures::intern::Interned;
use rustc_macros::StableHash;
use rustc_type_ir::ir_print::IrPrint;
use rustc_type_ir::{self as ir, FlagComputation, Flags};

use super::TyCtxt;
use crate::ty;`;

function grammar(row:Row){
  const a=read(row,`pub type PatternKind<'tcx> = ir::PatternKind<TyCtxt<'tcx>>;

#[derive(Copy, Clone, PartialEq, Eq, Hash, StableHash)]
#[lint::pass_by_value]
pub struct Pattern<'tcx>(pub Interned<'tcx, PatternKind<'tcx>>);

impl<'tcx> Flags for Pattern<'tcx> {
    fn flags(&self) -> rustc_type_ir::TypeFlags {
        match &**self {
            ty::PatternKind::Range { start, end } => {
                FlagComputation::for_const_kind(&start.kind()).flags
                    | FlagComputation::for_const_kind(&end.kind()).flags
            }
            ty::PatternKind::Or(@pats) => {
                let mut flags = @pats[0].flags();
                for pat in @pats[1..].iter() {
                    flags |= pat.flags();
                }
                flags
            }
            ty::PatternKind::NotNull => rustc_type_ir::TypeFlags::empty(),
        }
    }

    fn outer_exclusive_binder(&self) -> rustc_type_ir::DebruijnIndex {
        match &**self {
            ty::PatternKind::Range { start, end } => {
                start.outer_exclusive_binder().max(end.outer_exclusive_binder())
            }
            ty::PatternKind::Or(@pats) => {
                let mut @idx = @pats[0].outer_exclusive_binder();
                for pat in @pats[1..].iter() {
                    @idx = @idx.max(pat.outer_exclusive_binder());
                }
                @idx
            }
            ty::PatternKind::NotNull => rustc_type_ir::INNERMOST,
        }
    }
}

impl<'tcx> std::ops::Deref for Pattern<'tcx> {
    type Target = PatternKind<'tcx>;

    fn deref(&self) -> &Self::Target {
        &*self.0
    }
}

impl<'tcx> fmt::Debug for Pattern<'tcx> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}", **self)
    }
}

impl<'tcx> IrPrint<PatternKind<'tcx>> for TyCtxt<'tcx> {
    fn print(t: &PatternKind<'tcx>, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match *t {
            PatternKind::Range { start, end } => {
                write!(f, "{start}")?;

                if let Some(c) = end.try_to_value() {
                    let end = c.to_leaf();
                    let size = end.size();
                    let max = match c.ty.kind() {
                        ty::Int(_) => {
                            Some(ty::ScalarInt::truncate_from_int(size.signed_int_max(), size))
                        }
                        ty::Uint(_) => {
                            Some(ty::ScalarInt::truncate_from_uint(size.unsigned_int_max(), size))
                        }
                        ty::Char => Some(ty::ScalarInt::truncate_from_uint(char::MAX, size)),
                        _ => None,
                    };
                    if let Some((max, _)) = max
                        && end == max
                    {
                        return write!(f, "..");
                    }
                }

                write!(f, "..={end}")
            }
            PatternKind::NotNull => write!(f, "!null"),
            PatternKind::Or(@patterns) => {
                write!(f, "(")?;
                let mut @first = true;
                for pat in @patterns {
                    if @first {
                        @first = false
                    } else {
                        write!(f, " | ")?;
                    }
                    write!(f, "{pat:?}")?;
                }
                write!(f, ")")
            }
        }
    }

    fn print_debug(t: &PatternKind<'tcx>, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        Self::print(t, fmt)
    }
}

impl<'tcx> rustc_type_ir::inherent::IntoKind for Pattern<'tcx> {
    type Kind = PatternKind<'tcx>;
    fn kind(self) -> Self::Kind {
        *self
    }
}`);
  distinct([...Object.values(a).map(v=>v[0]),"self","pat","start","end","flags","c","max","size","None","Some","f","t","r","ty","char","write","match","PatternKind","Object","rustc_type_ir"]);
  return {a};
}

export function patternSyntax(tokens:Row){
  const {d,notes,emit}=visitorSource(tokens,grammar);
  const expected=visitorSource(rustTokens(header),()=>({a:{}})).d;
  need(!d.modules.length&&d.uses.length===expected.uses.length&&d.uses.every(u=>
    !u.vis&&!u.extern&&!u.glob&&expected.uses.some(v=>v.local===u.local&&v.path.join("::")===u.path.join("::"))),
    "pattern imports");
  distinct(d.uses.map(u=>u.local));
  return (api:string)=>emit`${notes(0,"use")}import {fmt,Interned,ir,FlagComputation,Flags,TyCtxt,ty,rustc_type_ir,write,Some,None,char,match,impl} from ${JSON.stringify(api)}
${notes(0,"type","PatternKind")}export {impl}
export type PatternKind=ir.PatternKind<TyCtxt>
${notes(0,"struct","Pattern")}export type Pattern=Interned<PatternKind>
${notes(0,"impl")}impl.Flags_for_Pattern={
    flags(self:Pattern):rustc_type_ir.TypeFlags{
        return match.flags(self,
            ty.PatternKind.Range(({start,end})=>
                FlagComputation.for_const_kind(start.kind()).flags
                    | FlagComputation.for_const_kind(end.kind()).flags
            ),
            ty.PatternKind.Or(@pats=>{
                let flags=@pats[0].flags()
                for(let pat of @pats.slice(1)){
                    flags|=pat.flags()
                }
                return flags
            }),
            ty.PatternKind.NotNull(()=>rustc_type_ir.TypeFlags.empty()),
        )
    },
    outer_exclusive_binder(self:Pattern):rustc_type_ir.DebruijnIndex{
        return match.binder(self,
            ty.PatternKind.Range(({start,end})=>
                start.outer_exclusive_binder().max(end.outer_exclusive_binder())
            ),
            ty.PatternKind.Or(@pats=>{
                let @idx=@pats[0].outer_exclusive_binder()
                for(let pat of @pats.slice(1)){
                    @idx=@idx.max(pat.outer_exclusive_binder())
                }
                return @idx
            }),
            ty.PatternKind.NotNull(()=>rustc_type_ir.INNERMOST),
        )
    }
}
${notes(0,"impl")}export const Deref_for_Pattern={
    deref(self:Pattern):PatternKind{return self}
}
${notes(0,"impl")}export const fmt_Debug_for_Pattern={
    fmt(self:Pattern,f:fmt.Formatter):fmt.Result{
        return write(f,"{:?}",self)
    }
}
${notes(0,"impl")}const {PatternKind}=ty
impl.TyCtxt={
    print(t:PatternKind,f:fmt.Formatter):fmt.Result{
        return match.print(t,
            PatternKind.Range(({start,end})=>{
                let r
                if(!(r=write(f,"{start}",start)).ok)return r
                let c=end.try_to_value()
                if(c){
                    let end=c.to_leaf()
                    let size=end.size()
                    let max=match.kind(c.ty.kind(),
                        ty.Int(()=>Some(ty.ScalarInt.truncate_from_int(size.signed_int_max(),size))),
                        ty.Uint(()=>Some(ty.ScalarInt.truncate_from_uint(size.unsigned_int_max(),size))),
                        ty.Char(()=>Some(ty.ScalarInt.truncate_from_uint(char.MAX,size))),
                        ()=>None
                    )
                    if(max&&Object.is(end.data,max[0])){
                        return write(f,"..")
                    }
                }
                return write(f,"..={end}",end)
            }),
            PatternKind.NotNull(()=>write(f,"!null")),
            PatternKind.Or(@patterns=>{
                let r
                if(!(r=write(f,"(")).ok)return r
                let @first=true
                for(let pat of @patterns){
                    if(@first)@first=false
                    else if(!(r=write(f," | ")).ok)return r
                    if(!(r=write(f,"{pat:?}",pat)).ok)return r
                }
                return write(f,")")
            })
        )
    },
    print_debug(t:PatternKind,fmt:fmt.Formatter):fmt.Result{
        return impl.TyCtxt.print(t,fmt)
    }
}
${notes(0,"impl")}export const rustc_type_ir_inherent_IntoKind_for_Pattern={
    kind(self:Pattern):PatternKind{return self}
}
${notes(0)}`;
}

function inputs(ctx:RecordIndex,checked:boolean){
  const s=ctx.scope;
  definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  definition(s,"ty::PatternKind","type",s.id);
  definition(s,"StableHash","macro","rustc_macros");
  const intern=definition(s,"Interned","struct","rustc_data_structures::intern");
  signature(intern,"pub struct Interned<'a,T>(pub &'a T,pub private::PrivateZst);");
  signature(intern,"fn deref(&self)->&T{self.0}");
  const ir=definition(s,"ir::PatternKind","enum","rustc_type_ir::pattern");
  signature(ir,"pub enum PatternKind<I:Interner>{Range{start:Const<I>,end:Const<I>},Or(I::PatList),NotNull,}");
  need(ctx.load(ir)?.includes("export class PatternKind<"),"pattern representation");
  const display=definition(s,"IrPrint","trait","rustc_type_ir::ir_print");
  signature(display,"pub trait IrPrint<T>{fn print(t:&T,fmt:&mut fmt::Formatter<'_>)->fmt::Result;fn print_debug(t:&T,fmt:&mut fmt::Formatter<'_>)->fmt::Result;}");
  signature(display,"define_debug_via_print!(TraitRef,ExistentialTraitRef,PatternKind);");
  signature(display,"<I as IrPrint<$ty<I>>>::print_debug(self,fmt)");
  need(s.find(["fmt","Formatter"])?.external==="core::fmt::Formatter"&&s.prelude("Some")&&s.prelude("None")&&!s.macro(["write"]),"fmt prelude");
  const {constant,values}=patternFlagInputs(ctx,checked);
  ctx.provide(s,"api",`import type {PatternKind as Source} from ${JSON.stringify(ctx.relative(ir))}
import {type fmt} from "@rc2ts/compat"
import {ScalarInt} from ${JSON.stringify(ctx.runtimePath?.(s,"scalar-int")??"@rc2ts/scalar-int")};
import {Binder,type Const,TypeFlags as Flags,type TyKind} from ${JSON.stringify(values)}
class Implementations{
    declare Flags_for_Pattern:{
        flags(value:Kind):number
        outer_exclusive_binder(value:Kind):Binder
    }
    declare TyCtxt:{
        print(value:Kind,f:fmt.Formatter):fmt.Result
        print_debug(value:Kind,f:fmt.Formatter):fmt.Result
    }
}
export const impl=new Implementations()
export {FlagComputation} from ${JSON.stringify(constant)}
export {type fmt,Some,None} from "@rc2ts/compat"
export interface TyCtxt{PatList:readonly Pattern[]}
export type Interned<T>=T
type Range={start:Const,end:Const}
type Kind=ir.PatternKind<TyCtxt>
export namespace ir{
    export type PatternKind<I extends TyCtxt>={v0:Range}|ReturnType<Source<I>["Or"]>|Source<I>["NotNull"]
}
export namespace rustc_type_ir {
    export type DebruijnIndex=Binder
    export type TypeFlags=number
    export const TypeFlags={empty(){return 0}}
    export const INNERMOST=new Binder(0)
}
export class Pattern{
    constructor(readonly value:Kind){}
    flags(){return impl.Flags_for_Pattern.flags(this.value)}
    outer_exclusive_binder(){return impl.Flags_for_Pattern.outer_exclusive_binder(this.value)}
}
type RangeArm<T>=(r:Range)=>T
type OrArm<T>=(p:readonly Pattern[])=>T
type NullArm<T>=()=>T
export {Flags}
const PatternKind={
    Range<T>(arm:RangeArm<T>){return arm},
    Or<T>(arm:OrArm<T>){return arm},
    NotNull<T>(arm:NullArm<T>){return arm}
}
type Max=()=>[bigint,boolean]|null
export const ty={PatternKind,ScalarInt,Int:(arm:Max)=>arm,Uint:(arm:Max)=>arm,Char:(arm:Max)=>arm}
export const char={MAX:0x10ffffn}
export const match={
    flags(t:Kind,r:RangeArm<number>,o:OrArm<number>,n:NullArm<number>){
        return t===2?n():"v0" in t?r(t.v0):o(t.v1)
    },
    binder(t:Kind,r:RangeArm<Binder>,o:OrArm<Binder>,n:NullArm<Binder>){
        return t===2?n():"v0" in t?r(t.v0):o(t.v1)
    },
    print(t:Kind,r:RangeArm<fmt.Result>,n:NullArm<fmt.Result>,o:OrArm<fmt.Result>){
        return t===2?n():"v0" in t?r(t.v0):o(t.v1)
    },
    kind(t:TyKind,i:Max,u:Max,c:Max,n:()=>null){
        return t==="Int"?i():t==="Uint"?u():t==="Char"?c():n()
    }
}
export function write(f:fmt.Formatter,format:string,v?:Kind|Const|Pattern):fmt.Result{
    if(v===undefined)return f.write_str(format)
    if(v instanceof Pattern)return impl.TyCtxt.print_debug(v.value,f)
    if(typeof v==="object"&&"fmt" in v){
        if(format==="{start}")return v.fmt(f)
        const r=f.write_str("..=")
        return r.ok?v.fmt(f):r
    }
    return impl.TyCtxt.print_debug(v,f)
}
`);
  return ctx.relative(s,"api");
}

export function typePatternPrint(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["outer_exclusive_binder","for_const_kind","try_to_value","IrPrint","PatternKind"].every(k=>tokens.includes(k)))return;
  return patternSyntax(tokens)(inputs(resolve.recordIndex(),!!resolve.cfg?.has("debug_assertions")));
}
