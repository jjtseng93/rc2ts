import {strategy as panicStrategy} from "./lookup-context";
import {basename} from "node:path";
import {bind,inside,read,print} from "./choice-head";
import {parseTable} from "./enum-parse-table";
import {matchArms,parts} from "./fragment";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import {find,same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

// Preserve an or-pattern's complete list of ABI variants. The discriminant
// and optional unwind bit come from the same reversible parse table.
export function unwindPolicy(ctx:RecordIndex){
  const s=ctx.scope,b=find(s,"layout::fn_can_unwind"),layout=b.owner;
  const fn=layout.source().items.get(b.name),abi=find(layout,"ExternAbi");
  need(fn&&b.kind==="fn"&&abi.owner.id==="rustc_abi::extern_abi","ABI policy query");
  same(s,"ExternAbi",abi);
  same(s,"TyCtxt",find(layout,"TyCtxt"));
  const a=read(fn.row,`
    #[inline] #[tracing::instrument(level="debug",skip(tcx))]
    pub fn @name(tcx:TyCtxt<'_>,@id:Option<DefId>,abi:ExternAbi)->bool{
      if let Some(@did)=@id{
        if tcx.codegen_fn_attrs(@did).flags.contains(CodegenFnAttrFlags::@flag){return false;}
        if !tcx.sess.panic_strategy().unwinds()&&!tcx.is_foreign_item(@did){return false;}
        if !tcx.sess.opts.unstable_opts.panic_in_drop.unwinds()&&tcx.is_lang_item(@did,LangItem::@item){return false;}
      }
      use ExternAbi::*;
      match abi @@arms
    }`);
  need(layout.macro(["tracing","instrument"])?.owner.id==="tracing_attributes","unwind debug span");
  const flags=find(layout,"CodegenFnAttrFlags"),lang=find(layout,"LangItem");
  signature(flags.owner,"pub struct CodegenFnAttrFlags(u32);");
  signature(flags.owner,"const "+a.flag[0]+"=1<<1;");
  need(a.flag[0]==="NEVER_UNWIND"&&lang.owner.id==="rustc_attr_ir::lang_items"&&
    ctx.load(lang.owner)?.includes(a.item[0]+": sym("),"unwind policy constants");
  const panic=find(s,"PanicStrategy");
  signature(panic.owner,"pub fn unwinds(self)->bool{matches!(self,PanicStrategy::Unwind)}");
  const table=parseTable(ctx,abi);
  need(table.n.field==="unwind"&&table.n.all==="ALL_VARIANTS","ABI parse table");
  const variants=new Map<string,boolean>();
  // Store the flag in a parallel lookup by the unique spellings from
  // the enum's own macro invocation. An ABI row's second slot can also
  // hold a string; Native AOT cannot narrow a dynamic read of that slot.
  const names=new Set<string>();
  const labels=new Set<string>(),enabled:string[]=[];
  for(const {pattern,expr} of table.arms){
    const id=pattern[2]+":"+pattern[6];
    need(!names.has(id),"duplicate ABI row");names.add(id);
    variants.set(pattern[2],pattern.length>3);
    const label=stringToken(expr[0]);
    need(label!==undefined&&!labels.has(label),"distinct ABI spellings");
    labels.add(label);
    if(pattern.length>3){
      need(pattern[4]==="unwind"&&["true","false"].includes(pattern[6]),"boolean ABI field");
      if(pattern[6]==="true")enabled.push(label);
    }
  }
  const arms=matchArms(inside(a.arms));
  const tests=arms.map(({pattern,value},index)=>{
    const flag=bind(value,"unwind"),never=bind(value,"false");
    if(!flag&&!never)read(value,"{tcx.sess.panic_strategy().unwinds()}");
    const tags=parts(pattern,"|").map(p=>{
      const key=read(p,flag?"@tag{unwind}":"@tag").tag[0];
      need(variants.get(key)===!!flag&&variants.delete(key),"duplicate or invalid ABI "+key);
      return key;
    });
    need(tags.length,"empty ABI match");
    const guard="is(r,"+JSON.stringify(tags)+")";
    if(flag||never)return "    if("+guard+")return "+(flag?"unwind(r);":"false;");
    need(index===arms.length-1,"missing final panic strategy");
    return "    return "+guard+"&&tcx.sess.panic_strategy().unwinds();";
  });
  need(!variants.size&&tests.length,"missing ABI arm");
  const src=`use rustc_abi::ExternAbi;
use rustc_attr_ir::lang_items::LangItem;
use rustc_hir::def_id::DefId;
use crate::middle::codegen_fn_attrs::CodegenFnAttrFlags;
use crate::ty::TyCtxt;
`+fn.row.join(" ");
  const base=basename(layout.file,".rs");
  const ts=print(a,`import {ExternAbi,LangItem,DefId,CodegenFnAttrFlags,TyCtxt,Option,is,span,unwind} from "./${base}.unwind";
export function @name(tcx:TyCtxt,@id:Option<DefId>,abi:ExternAbi){
    using _=span({@id,abi});
    let @did=@id;
    if(@did!==null){
        if(tcx.codegen_fn_attrs(@did).flags.contains(CodegenFnAttrFlags.@flag)){
            return false;
        }
        if(!tcx.sess.panic_strategy().unwinds()&&!tcx.is_foreign_item(@did)){
            return false;
        }
        if(!tcx.sess.opts.unstable_opts.panic_in_drop.unwinds()&&tcx.is_lang_item(@did,LangItem.@item)){
            return false;
        }
    }
    let r=abi.row;
${tests.join("\n")}
}
`);
  checkSimilarity(layout.id+"::"+b.name,src,ts);
  const lookup=ctx.provide(abi.owner,"lookup",table.ts),strategy=panicStrategy(ctx).publish();
  const langSpec=ctx.link(lang.owner),def=ctx.typeImport(s,["rustc_span","def_id","DefId"],true);
  const api=ctx.provide(layout,"unwind",`import {ExternAbi} from "${lookup}";
import {LangItem} from "${langSpec}";
import {PanicStrategy} from "${strategy}";
import type {DefId} from "${def}";
export {ExternAbi,LangItem,PanicStrategy,type DefId};
export type {Option} from "@rc2ts/compat";
import {instrument} from "@rc2ts/host";
export function span(fields:{${a.id[0]}:DefId|null;abi:ExternAbi}){
    return {[Symbol.dispose]:instrument("${b.name}",fields)};
}
export const CodegenFnAttrFlags={${a.flag[0]}:1<<1};
export interface Strategy{
    readonly tag:PanicStrategy;
    unwinds():boolean;
}
export interface TyCtxt{
    sess:{
        panic_strategy():Strategy;
        opts:{unstable_opts:{panic_in_drop:Strategy}};
    };
    codegen_fn_attrs(id:DefId):{flags:{contains(mask:number):boolean}};
    is_foreign_item(id:DefId):boolean;
    is_lang_item(id:DefId,item:LangItem):boolean;
}
type Row=ExternAbi["row"];
const bits=new Set<string>(${JSON.stringify(enabled)});
export function unwind(r:Extract<Row,{length:3}>){return bits.has(r[2]);}
export function is<K extends Row[0]>(row:Row,tags:readonly K[]):row is Extract<Row,readonly [K,...unknown[]]>{
    for(const tag of tags)if(row[0]===tag)return true;
    return false;
}
`);
  const spec=ctx.provide(layout,b.name,ts);
  return {api,spec};
}
