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
use crate::target::{MachineInfo,MachineSize};
use crate::unstable::Stable;`;
  const source=[imports,bridge.join(" "),decl.join(" "),"impl<'tcx> CompilerInterface<'tcx>{",
    borrow.join(" "),query.join(" "),"}",local,access.join(" ")].join("\n");
  const ts=print(args,`import {Cell,RefCell,CompilerCtxt,Tables,scoped_tls,assert} from "${api}";
import {MachineInfo,MachineSize} from "${target}";
export class BridgeTys{}
export interface CompilerInterface<tcx>{
    tables:RefCell<Tables<tcx,BridgeTys>>,
    cx:RefCell<CompilerCtxt<tcx,BridgeTys>>,
}
export class CompilerInterface<tcx>{
    private with_cx<R>(
        f:(tables:Tables<tcx,BridgeTys>,cx:CompilerCtxt<tcx,BridgeTys>)=>R,
    ):R{
        let self=this;
        using @tables=self.tables.borrow_mut();
        using @cx=self.cx.borrow();
        return f(@tables.value,@cx.value)
    }
    target_info():MachineInfo{
        return this.with_cx((tables,cx)=>({
            endian:cx.target_endian().stable(tables,cx),
            pointer_width:MachineSize.from_bits(cx.target_pointer_size()),
        }))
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
  ctx.provide(c,"api",`import type {Endian} from "${target}";
export {assert} from "@rc2ts/compat";
export {PtrCell as Cell,RefCell,scoped_tls} from "@rc2ts/sync";
declare const tables:unique symbol;
export type Tables<T,B>={readonly [tables]?:[T,B];readonly def_ids:object};
export interface CompilerCtxt<T,B>{
    target_endian():{stable(tables:Tables<T,B>,cx:CompilerCtxt<T,B>):Endian};
    target_pointer_size():bigint;
}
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
