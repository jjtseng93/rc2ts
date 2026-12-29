import {bind,inside,print,read} from "./choice-head";
import {signature} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {itemEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import type {Directives} from "./use";

// These are *input* methods. The Tables, CompilerCtxt and Stable impl
// supplied by the embedder are not counted as translated modules.
function bridge(s:RecordScope){
  const cx=s.find(["CompilerCtxt"]),tables=s.find(["Tables"]),stable=s.find(["Stable"]);
  need(cx?.owner.id==="rustc_public_bridge::context"&&cx.name==="CompilerCtxt"&&
    tables?.owner.id==="rustc_public_bridge"&&tables.name==="Tables"&&
    stable?.owner.id==="rustc_public::unstable"&&stable.name==="Stable","bridge imports");
  signature(cx.owner,"pub struct CompilerCtxt<'tcx,B:Bridge>{pub tcx:TyCtxt<'tcx>,");
  signature(tables.owner,"pub struct Tables<'tcx,B:Bridge>{pub def_ids:IndexMap<DefId,B::DefId>,");
  const methods=cx.owner.child("impls");
  signature(methods,"pub fn global_alloc(&self,alloc_id:AllocId)->GlobalAlloc<'tcx>{self.tcx.global_alloc(alloc_id)}");
  signature(methods,"pub fn vtable_allocation(&self,ty:Ty<'tcx>,trait_ref:Option<Binder<'tcx,ExistentialTraitRef<'tcx>>>,)->AllocId{");
  need(s.find(["RustcInternal"])?.owner===stable.owner,"RustcInternal lookup");
  signature(stable.owner,"pub trait RustcInternal{type T<'tcx>;fn internal<'tcx>(&self,tables:&mut Tables<'_,BridgeTys>,tcx:impl InternalCx<'tcx>,)->Self::T<'tcx>;}");
  const internal=stable.owner.child("convert")?.child("internal");
  for(const ty of ["AllocId","Ty"])signature(internal,"impl RustcInternal for "+ty+"{type T<'tcx>=");
  signature(internal,"impl<T> RustcInternal for Option<T> where T:RustcInternal,");
  const mir=stable.owner.child("convert")?.child("stable")?.child("mir");
  signature(mir,"impl<'tcx> Stable<'tcx> for mir::interpret::AllocId{type T=crate::mir::alloc::AllocId;");
  signature(mir,"impl<'tcx> Stable<'tcx> for mir::interpret::GlobalAlloc<'tcx>{type T=GlobalAlloc;");
  signature(methods,"pub fn target_endian(&self)->Endian{self.tcx.data_layout.endian}");
  signature(methods,"pub fn target_pointer_size(&self)->usize{self.tcx.data_layout.pointer_size().bits().try_into().unwrap()}");
  signature(stable.owner,"fn stable<'cx>(&self,tables:&mut Tables<'cx,BridgeTys>,cx:&CompilerCtxt<'cx,BridgeTys>,)->Self::T;");
  signature(stable.owner.child("convert")?.child("stable")?.child("abi"),`
    impl<'tcx> Stable<'tcx> for rustc_abi::Endian{
      type T=crate::target::Endian;
      fn stable(&self,_:&mut Tables<'_,BridgeTys>,_:&CompilerCtxt<'_,BridgeTys>)->Self::T{
        match self{
          rustc_abi::Endian::Little=>crate::target::Endian::Little,
          rustc_abi::Endian::Big=>crate::target::Endian::Big,
        }
      }
    }`);
}

function projection(s:RecordScope,target:string,api:string){
  const {items,implementations}=s.source();
  const tls=s.find(["scoped_tls","scoped_thread_local"]);
  need(s.find(["Cell"])?.external==="core::cell::Cell"&&s.find(["RefCell"])?.external==="core::cell::RefCell"&&
    (tls?.external==="scoped_tls::scoped_thread_local"||tls?.owner.registry&&tls.owner.id==="scoped_tls"&&tls.name==="scoped_thread_local")&&
    s.prelude("FnOnce")&&s.prelude("assert"),"thread-local input types");
  const decl=items.get("CompilerInterface")?.row,bridge=items.get("BridgeTys")?.row,access=items.get("with")?.row;
  need(decl&&bridge&&access,"interface declarations");
  read(bridge,"pub struct BridgeTys;");
  read(decl,`pub(crate) struct CompilerInterface<'tcx>{
    pub tables:RefCell<Tables<'tcx,BridgeTys>>,
    pub cx:RefCell<CompilerCtxt<'tcx,BridgeTys>>,
  }`);
  const block=implementations.map(x=>bind(x.row,"impl<'tcx> CompilerInterface<'tcx> @@body")).find(Boolean);
  need(block,"interface implementation");
  const row=inside(block.body),methods=new Map<string,string[]>();
  for(let i=0;i<row.length;){
    const end=itemEnd(row,i),f=row.slice(i,end),at=f.indexOf("fn");
    need(end>i,"method boundary");
    if(at>=0)methods.set(f[at+1],f);
    i=end;
  }
  const borrow=methods.get("with_cx"),query=methods.get("target_info");
  need(borrow&&query,"context access methods");
  const a=read(borrow,`fn with_cx<R>(&self,f:impl FnOnce(&mut Tables<'tcx,BridgeTys>,&CompilerCtxt<'tcx,BridgeTys>)->R,)->R{
    let mut @tables=self.tables.borrow_mut();
    let @cx=self.cx.borrow();
    f(&mut *@tables,&*@cx)
  }`);
  read(query,`pub(crate) fn target_info(&self)->MachineInfo{
    self.with_cx(|tables,cx|MachineInfo{
      endian:cx.target_endian().stable(tables,cx),
      pointer_width:MachineSize::from_bits(cx.target_pointer_size()),
    })
  }`);
  // cx.as(value) supplies the RustcInternal method table for the
  // concrete input. The Stable and RustcInternal impls belong to
  // the external bridge. The query bodies below still do each lookup.
  const lookup=methods.get("global_alloc"),vtable=methods.get("vtable_allocation");
  need(lookup&&vtable,"allocation query methods");
  read(lookup,`pub(crate) fn global_alloc(&self,id:AllocId)->GlobalAlloc{
    self.with_cx(|tables,cx|{
      let alloc_id=id.internal(tables,cx.tcx);
      cx.global_alloc(alloc_id).stable(tables,cx)
    })
  }`);
  read(vtable,`pub(crate) fn vtable_allocation(&self,global_alloc:&GlobalAlloc)->Option<AllocId>{
    self.with_cx(|tables,cx|{
      let GlobalAlloc::VTable(ty,trait_ref)=global_alloc else{return None;};
      let ty=ty.internal(tables,cx.tcx);
      let trait_ref=trait_ref.internal(tables,cx.tcx);
      let alloc_id=cx.vtable_allocation(ty,trait_ref);
      Some(alloc_id.stable(tables,cx))
    })
  }`);
  const local="scoped_tls::scoped_thread_local!(static TLV:Cell<*const ()>);";
  signature(s,local);
  const args=read(access,`pub(crate) fn with<R>(f:impl for<'tcx> FnOnce(&CompilerInterface<'tcx>)->R)->R{
    assert!(TLV.is_set());
    TLV.with(|@tlv|{
      let @ptr=@tlv.get();
      assert!(!@ptr.is_null());
      f(unsafe{*(@ptr as *const &CompilerInterface<'_>)})
    })
  }`,a);
  const imports=`use std::cell::{Cell,RefCell};
use rustc_public_bridge::context::CompilerCtxt;
use rustc_public_bridge::Tables;
use crate::mir::alloc::{AllocId,GlobalAlloc};
use crate::target::{MachineInfo,MachineSize};
use crate::unstable::{RustcInternal,Stable};`;
  const source=[imports,bridge.join(" "),decl.join(" "),"impl<'tcx> CompilerInterface<'tcx>{",
    borrow.join(" "),lookup.join(" "),vtable.join(" "),query.join(" "),"}",local,access.join(" ")].join("\n");
  const ts=print(args,`import {Cell,RefCell,CompilerCtxt,Tables,AllocId,GlobalAlloc,scoped_tls,assert,Option,FnOnce,call} from "${api}";
import {MachineInfo,MachineSize} from "${target}";
export class BridgeTys{}
export interface CompilerInterface<tcx>{
    tables:RefCell<Tables<tcx,BridgeTys>>,
    cx:RefCell<CompilerCtxt<tcx,BridgeTys>>,
}
export class CompilerInterface<tcx>{
    #with_cx<R>(
        f:FnOnce<(tables:Tables<tcx,BridgeTys>,cx:CompilerCtxt<tcx,BridgeTys>)=>R>,
    ){
        let self=this;
        using @tables=self.tables.borrow_mut();
        using @cx=self.cx.borrow();
        return call(f,@tables.value,@cx.value)
    }
    public global_alloc(id:AllocId):GlobalAlloc{
        return this.#with_cx({f:(tables,cx)=>{
            let alloc_id=cx.as(id).internal(tables,cx.tcx);
            return cx.global_alloc(alloc_id).stable(tables,cx)
        }}).f!
    }
    public vtable_allocation(global_alloc:GlobalAlloc):Option<AllocId>{
        return this.#with_cx({v:(tables,cx)=>{
            if(!global_alloc.is("VTable"))return null;
            let [$ty,$trait_ref]=global_alloc.value;
            let ty=cx.as($ty).internal(tables,cx.tcx);
            let trait_ref=cx.as($trait_ref).internal(tables,cx.tcx);
            let alloc_id=cx.vtable_allocation(ty,trait_ref);
            return alloc_id.stable(tables,cx)
        }}).v!
    }
    public target_info():MachineInfo{
        return this.#with_cx({m:(tables,cx)=>({
            endian:cx.target_endian().stable(tables,cx),
            pointer_width:MachineSize.from_bits(cx.target_pointer_size()),
        })}).m!
    }
}
export const TLV=scoped_tls.scoped_thread_local<Cell<CompilerInterface<unknown>>>();
export function with_<R>(f:<tcx>(x:CompilerInterface<tcx>)=>R):R{
    assert(TLV.is_set());
    return TLV.with(@tlv=>{
        let @ptr=@tlv.get();
        assert(!@ptr.is_null());
        return f(@ptr.deref())
    })
}
`);
  checkSimilarity(s.id+" thread-local interface",source,ts);
  return ts;
}

export function machineInputs(ctx:RecordIndex,d:Directives){
  const s=ctx.scope,paths=new Set(["serde::Serialize","crate::compiler_interface::with"]);
  for(const u of d.uses)need(!u.vis&&!u.extern&&!u.glob&&u.local===u.path.at(-1)&&paths.delete(u.path.join("::")),"machine imports");
  const w=s.find(["with"]),ser=s.find(["Serialize"]);
  need(!paths.size&&!d.modules.length&&s.prelude("Option")&&w?.kind==="fn"&&w.name==="with"&&w.owner.local&&
    (ser?.external==="serde::Serialize"||ser?.owner.id==="serde_core::ser"&&s.macro(["Serialize"])?.owner.id==="serde_derive"),"target providers");
  const c=w.owner,target=ctx.relative(s);
  need(["MachineSize","MachineInfo"].every(id=>c.find([id])?.owner.id===s.id&&c.find([id])?.name===id),"query result type");
  bridge(c);
  const ts=projection(c,target,ctx.relative(c,"api"));
  const alloc=c.find(["AllocId"])?.owner,ty=c.find(["crate","ty"])?.owner.child("ty");
  need(alloc?.local&&ty?.local&&c.find(["GlobalAlloc"])?.owner===alloc,"allocation types");
  ctx.provide(c,"api",`import type {Endian} from "${target}";
import type {AllocId,GlobalAlloc} from "${ctx.relative(alloc)}";
import type {Ty,Binder,ExistentialTraitRef} from "${ctx.relative(ty,"inputs")}";
export type {AllocId,GlobalAlloc};
export type Option<T>=T|null;
export {assert} from "@rc2ts/compat";
export {PtrCell as Cell,RefCell,scoped_tls} from "@rc2ts/sync";
declare const tables:unique symbol;
export type Tables<T,B>={readonly [tables]?:[T,B];readonly def_ids:object;readonly alloc_ids:object};
export interface CompilerCtxt<T,B>{
    target_endian():{stable(tables:Tables<T,B>,cx:CompilerCtxt<T,B>):Endian};
    target_pointer_size():bigint;
    readonly tcx:object;
    as(x:AllocId|Ty|Option<Binder<ExistentialTraitRef>>):{internal(tables:Tables<T,B>,tcx:object):Handle};
    global_alloc(x:Handle):{stable(tables:Tables<T,B>,cx:CompilerCtxt<T,B>):GlobalAlloc};
    vtable_allocation(ty:Handle,principal:Handle):{stable(tables:Tables<T,B>,cx:CompilerCtxt<T,B>):AllocId};
}
export type Handle={readonly data:unknown};
export {type FnOnce,call} from "@rc2ts/sync";
`);
  ctx.provide(c,"TLV",ts);
  ctx.provide(c,"fn",`import {with_ as invoke,type CompilerInterface} from "${ctx.relative(c,"TLV")}";
import {scopedFn} from "@rc2ts/sync";
export const with_=scopedFn<CompilerInterface<unknown>>(invoke);
`);
  ctx.provide(s,"api",`import {Size} from "@rc2ts/sync";
export {u128} from "@rc2ts/compat";
export type usize=bigint;
export const usize=Size;
export type Option<T>=T|null;
`);
  return {api:ctx.relative(s,"api"),callback:ctx.relative(c,"fn")};
}
