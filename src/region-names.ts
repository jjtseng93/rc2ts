// The late parameter may look named even when its symbol is the
// underscore lifetime. Use the same keyword table as the parser.
import {definition,distinct} from "./expansion-bridge";
import {inside,print,read} from "./choice-head";
import {signature} from "./lint-handler";
import type {RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {renderKeywords} from "./symbol-fragment";
import {need} from "./traversal-model";

export function regionNames(ctx:RecordIndex){
  const s=ctx.scope;
  const reg=definition(s,"ty::LateParamRegionKind","enum","rustc_middle::ty::region");
  const sym=definition(reg,"Symbol","struct","rustc_span::symbol");
  const middle=definition(s,"ty::Ty","struct","rustc_middle::ty");
  signature(middle,"pub fn item_name(self,id:impl IntoQueryKey<DefId>)->Symbol");
  signature(reg,"pub enum LateParamRegionKind{Anon(u32),NamedAnon(u32,Symbol),Named(DefId),ClosureEnv,}");
  const keys=renderKeywords(sym.source().tokens);
  need(keys.includes("    UnderscoreLifetime:"),"underscore lifetime");
  const kw=ctx.provide(sym,"kw",keys);
  const t=reg.source().tokens;
  const at=t.findIndex((v,i)=>v==="impl"&&t[i+1]==="LateParamRegionKind"&&t[i+2]==="{");
  need(at>=0,"late parameter impl");
  const body=inside(t.slice(at+2,groupEnd(t,at+2)));
  const start=body.findIndex((n,i)=>n==="pub"&&body[i+1]==="fn"&&body[i+2]==="is_named");
  const next=body.findIndex((n,i)=>i>start&&n==="fn"&&body[i+1]==="get_name");
  need(start>=0&&next>start,"lifetime name methods");
  const row=body.slice(start,groupEnd(body,body.indexOf("{",next)));
  const a=read(row,`pub fn is_named(&self,@tcx:TyCtxt<'_>)->bool{self.get_name(@tcx).is_some()}
    pub fn get_name(&self,@context:TyCtxt<'_>)->Option<Symbol>{
      match *self{
        LateParamRegionKind::Named(@id)=>{
          let @name=@context.item_name(@id);
          if @name!=kw::UnderscoreLifetime{Some(@name)}else{None}
        }
        LateParamRegionKind::NamedAnon(_,@alias)=>Some(@alias),
        _=>None,
      }
    }`);
  const vars=["self","get_name","LateParamRegionKind","kw","Some","None"];
  distinct([...vars,a.tcx[0]]);
  distinct([...vars,a.context[0],a.id[0],a.name[0]]);
  distinct([...vars,a.context[0],a.alias[0]]);
  const code=print(a,`export function is_named(self:Kind, @tcx:TyCtxt):bool {
    return get_name(self,@tcx)!==None;
}
export function get_name(self:Kind, @context:TyCtxt):Option<Symbol> {
    switch(self.tag){
        case LateParamRegionKind.Named:{
            let {${a.id[0]==="def_id"?"":"def_id:"}@id}=self;
            let @name=@context.item_name(@id);
            return @name!==kw.UnderscoreLifetime?Some(@name):None;
        }
        case LateParamRegionKind.NamedAnon:return Some(self.name);
        default:return None;
    }
}`);
  checkSimilarity(reg.id+"::LateParamRegionKind::get_name",row.join(" "),code);
  return ctx.provide(reg,"names",`import {kw} from "${kw}";
import {type Option,Some,None,type bool} from "@rc2ts/compat";
type Symbol=string;
interface DefId {krate:number;index:number}
interface TyCtxt {item_name(id:DefId):Symbol}
const LateParamRegionKind={Named:"Named",NamedAnon:"NamedAnon"} as const;
type Kind={tag:"Named";def_id:DefId}|{tag:"NamedAnon";name:Symbol}|{tag:"Anon"|"ClosureEnv"};
${code}
`);
}
