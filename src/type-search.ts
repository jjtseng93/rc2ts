// Visitors that look for an early- or late-bound lifetime in a signature.
// Both visitors share the resolution match. A path first walks its nested
// types, then inspects just the immediate lifetime arguments.
import {basename} from "node:path";
import {bind,inside,print,read,type Captures} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {indent,stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {typeSearchInputs} from "./type-search-inputs";
import {need} from "./traversal-model";

function event(scope:RecordScope,group:Row,key?:Row){
  const args=inside(group,"("),message=stringToken(args[0]);
  need(message!==undefined,"debug format literal");
  const arg=key?.[0];
  if(arg&&args.length===1){
    const pattern="{"+arg+":?}";
    need(message.includes(pattern)&&!/[{}]/.test(message.replace(pattern,"")),"debug capture");
  }else if(arg){
    need(bind(args,"@@message,@id",{id:[arg]})&&message.includes("{:?}")&&!/[{}]/.test(message.replace("{:?}","")),"debug argument");
  }else need(args.length===1&&!/[{}]/.test(message),"debug message");
  verifyEvent(scope,"debug",args);
  return "debug("+JSON.stringify(message)+")?.("+(arg??"undefined")+");";
}

// Keep comments paired with their next source token, even when a
// pattern occurs more than once within a method body.
export function notesFor(tokens:Row,start:number,end:number){
  const plain=tokens.filter(t=>!t.startsWith("//"));
  const all:Row=[],taken=new Set<number>(),groups=new Map<string,number[][]>();
  let at=0;
  for(let pos=0;pos<tokens.length;){
    const ids:number[]=[];
    while(tokens[pos]?.startsWith("//")){
      if(at>start&&at<end)ids.push(all.push(tokens[pos])-1);
      pos++;
    }
    if(ids.length){
      const key=plain.slice(at,at+2).join(" ");
      groups.set(key,[...groups.get(key)??[],ids]);
    }
    at++;pos++;
  }
  return {
    before(key:string,n:number){
      const ids=groups.get(key)?.shift()??[];
      return ids.map(i=>{
        taken.add(i);
        return " ".repeat(n)+"\0"+i+"\0\n";
      }).join("");
    },
    // Insert literal comments after identifier substitution. Text such
    // as @user and Rust examples inside doc comments must stay intact.
    fill(code:string){
      const extra=all.filter((_,i)=>!taken.has(i));
      return [...extra,code.replace(/\0(\d+)\0/g,(_,i)=>all[Number(i)])].join("\n");
    },
  };
}
type Notes=ReturnType<typeof notesFor>["before"];

function visitorTable(body:string,lifetimes=false){
  const table=lifetimes?"    lifetimes:{\n"+indent(body)+"\n    }":body;
  return "    readonly visits={\n"+indent(table)+"\n    };\n}";
}

function resolution(s:RecordScope,parent:Captures,hit:string,id:string,before:Notes){
  const a=read(inside(parent.cases),`
    Some(rbv::ResolvedArg::EarlyBound(@early))=>{
        debug!@@trace0;
        if @early.to_def_id()==self.region_def_id{
            return ControlFlow::Break(${hit});
        }
    }
    Some(rbv::ResolvedArg::LateBound(@index,_,@late))=>{
        debug!@@trace1;
        debug!@@trace2;
        if @index==self.current_index&&@late.to_def_id()==self.region_def_id{
            return ControlFlow::Break(${hit});
        }
    }
    Some(rbv::ResolvedArg::StaticLifetime|rbv::ResolvedArg::Free(_,_)|rbv::ResolvedArg::Error(_),)|None=>{
        debug!@@trace3;
    }`,parent);
  const alias=(key:string,value:string)=>key===value?key:key+":"+value;
  const reserved=["reg","self","eq","ControlFlow","debug",...(hit==="()"?[]:[a.arg[0]])];
  distinct([...reserved,a.early[0]]);
  distinct([...reserved,a.late[0],a.index[0]]);
  const early=alias("id",a.early[0]),late=alias("id",a.late[0]),index=alias("debruijn_index",a.index[0]);
  const action=hit==="()"?"ControlFlow.Break(null)":"ControlFlow.Break("+print(a,hit)+")";
  const code=`let reg=self.tcx.named_bound_var(${id});
switch(reg?.tag){
${before("Some (",4)}    case rbv.ResolvedArg.EarlyBound:{
        let {${early}}=reg;
        ${event(s,a.trace0,a.early)}
        if(eq(${a.early[0]}.to_def_id(),self.region_def_id)){
            return ${action};
        }
        break;
    }
${before("Some (",4)}    case rbv.ResolvedArg.LateBound:{
        let {${index},${late}}=reg;
        ${event(s,a.trace1,a.index)}
        ${event(s,a.trace2,a.late)}
        if(${a.index[0]}.i===self.current_index.i&&eq(${a.late[0]}.to_def_id(),self.region_def_id)){
            return ${action};
        }
        break;
    }
${before("Some (",4)}    case rbv.ResolvedArg.StaticLifetime:
    case rbv.ResolvedArg.Free:
    case rbv.ResolvedArg.Error:
    case undefined:{
        ${event(s,a.trace3)}
    }
}`;
  return code.split("\n").map(l=>" ".repeat(hit==="()"?8:16)+l).join("\n");
}

const storage=`struct @owner<'@tcx>{
    tcx:TyCtxt<'@tcx>,region_def_id:DefId,current_index:ty::DebruijnIndex,
}`;
function methods(result:string){
  return `impl<'@tcx> Visitor<'@tcx> for @owner<'@tcx>{
    type Result=ControlFlow<${result}>;
    type NestedFilter=nested_filter::OnlyBodies;
    fn maybe_tcx(&mut self)->Self::MaybeTyCtxt{self.tcx}
    @@@rest
  }`;
}
const visit=`fn visit_ty(&mut self,@arg:&'@tcx hir::Ty<'@tcx,AmbigArg>)->Self::Result`;
function start(a:Captures,result:string){
  return print(a,`class @owner<@tcx> extends Visitor<@tcx,${result}>{
    constructor(readonly tcx:TyCtxt<@tcx>,readonly region_def_id:DefId,readonly current_index:ty.DebruijnIndex){super()}
    declare Result:ControlFlow<${result}>;
    declare NestedFilter:typeof nested_filter.OnlyBodies;
    maybe_tcx():this["MaybeTyCtxt"]{return this.tcx}`);
}

export function typeSearch(tokens:Row,index:(()=>RecordIndex)|undefined,checked:boolean){
  if(!index||!["visit_ty_unambig","OnlyBodies","named_bound_var","ResolvedArg","TyKind"].every(k=>tokens.includes(k)))return;
  const {header,imports,items,footer}=sections(tokens);
  const h=bind(imports,`use core::ops::ControlFlow;
    use rustc_hir::def_id::{DefId,LocalDefId};
    use rustc_hir::intravisit::{self,Visitor};
    use rustc_hir::{self as hir,AmbigArg};
    use rustc_middle::hir::nested_filter;
    use rustc_middle::middle::resolve_bound_vars as rbv;
    use rustc_middle::ty::{self,Region,TyCtxt};
    use tracing::debug;`);
  if(!h)return;
  need(items.length===6,"type query and visitor pair");
  const query=read(items[0].body,`pub fn @query<'@lt>(@tcx:TyCtxt<'@lt>,@scope:LocalDefId,@region:Region<'@lt>,)
    ->Option<(&'@lt hir::Ty<'@lt>,&'@lt hir::FnSig<'@lt>)>{
    let @anon=@tcx.is_suitable_region(@scope,@region)?;
    let @sig=@tcx.hir_node_by_def_id(@anon.scope).fn_sig()?;
    @sig.decl.inputs.iter()
      .find_map(|@arg|@find(@tcx,@arg,@anon.region_def_id))
      .map(|@ty|(@ty,@sig))
  }`);
  const component=read(items[1].body,`fn @find<'@lt>(tcx:TyCtxt<'@lt>,@arg:&'@lt hir::Ty<'@lt>,region_def_id:DefId,)
    ->Option<&'@lt hir::Ty<'@lt>>{
    @owner{tcx,region_def_id,current_index:ty::INNERMOST}
      .visit_ty_unambig(@arg).break_value()
  }`,{find:query.find});
  const first=read(items[2].body,storage,{owner:component.owner});
  const init=read(items[3].body,methods("&'@tcx hir::Ty<'@tcx>"),first);
  const a=read(init.rest,visit+`{
    match @arg.kind{
      hir::TyKind::FnPtr(_)=>{
        self.current_index.shift_in(1);
        let _=intravisit::walk_ty(self,@arg);
        self.current_index.shift_out(1);
        return ControlFlow::Continue(());
      }
      hir::TyKind::TraitObject(@bounds,..)=>{
        for @bound in @bounds{
          self.current_index.shift_in(1);
          let _=self.visit_poly_trait_ref(@bound);
          self.current_index.shift_out(1);
        }
      }
      hir::TyKind::Ref(@lifetime,..)=>{
        let @id=@lifetime.hir_id;
        match self.tcx.named_bound_var(@id) @@cases
      }
      hir::TyKind::Path(_)=>{
        intravisit::walk_ty(self,@arg)?;
        return if intravisit::walk_ty(&mut @path{
          tcx:self.tcx,region_def_id:self.region_def_id,current_index:self.current_index,
        },@arg,).is_break(){
          ControlFlow::Break(@arg.as_unambig_ty())
        }else{ControlFlow::Continue(())};
      }
      _=>{}
    }
    intravisit::walk_ty(self,@arg)
  }`,first);
  const second=read(items[4].body,storage,{owner:a.path});
  const path=read(items[5].body,methods("()"),second);
  const b=read(path.rest,`fn visit_lifetime(&mut self,@lifetime:&hir::Lifetime)->Self::Result{
    match self.tcx.named_bound_var(@lifetime.hir_id) @@cases
    ControlFlow::Continue(())
  }${visit}{
    debug!@@trace;
    ControlFlow::Continue(())
  }`,second);
  const importsTS="ControlFlow,DefId,LocalDefId,intravisit,Visitor,hir,AmbigArg,nested_filter,rbv,ty,Region,TyCtxt,debug,Option,iter,eq";
  distinct([...importsTS.split(","),query.query[0],query.find[0],a.owner[0],b.owner[0]]);
  distinct(["iter",query.tcx[0],query.scope[0],query.region[0],query.anon[0],query.sig[0],query.arg[0],query.ty[0],query.find[0]]);
  distinct(["tcx","region_def_id","ty",component.arg[0],component.owner[0]]);
  const locals=["reg","inner","self","ControlFlow","intravisit","hir","rbv","ty","debug","eq",b.owner[0]];
  distinct([...locals,a.arg[0],a.bounds[0],a.bound[0],a.lifetime[0],a.id[0]]);
  distinct([...locals,b.arg[0],b.lifetime[0]]);
  const ctx=index(),s=ctx.scope;
  typeSearchInputs(ctx,checked);
  const notes=(i:number)=>{
    const begin=imports.length+items.slice(0,i).reduce((n,item)=>n+item.body.length,0);
    return notesFor(tokens,begin,begin+items[i].body.length);
  };
  const one=notes(3),two=notes(5),before=one.before;
  const name=(id:string,target:Row)=>id===target[0]?id:id+":"+target[0];
  const head=(i:number)=>[...items[i].docs,...items[i].comments];
  const code1=print(a,`    visit_ty:(@arg:hir.Ty<@tcx,AmbigArg>):this["Result"]=>{
        const self=this;
        switch(@arg.kind.tag){
            case hir.TyKind.FnPtr:{
                self.current_index.shift_in(1);
                intravisit.walk_ty(self,@arg);
                self.current_index.shift_out(1);
                return ControlFlow.Continue();
            }
            case hir.TyKind.TraitObject:{
                let {${name("bounds",a.bounds)}}=@arg.kind;
                for(let @bound of @bounds){
                    self.current_index.shift_in(1);
                    self.visit_poly_trait_ref(@bound);
                    self.current_index.shift_out(1);
                }
                break;
            }
            case hir.TyKind.Ref:{
                let {${name("lifetime",a.lifetime)}}=@arg.kind;
${before("let "+a.id[0],16)}                let @id=@lifetime.hir_id;`)
    +"\n"+resolution(s,a,"@arg.as_unambig_ty()",a.id[0],before)+"\n"+print(a,`                break;
            }
${before("hir ::",12)}            case hir.TyKind.Path:{
${before("intravisit ::",16)}                let inner=intravisit.walk_ty<hir.Ty<@tcx>>(self,@arg);
                if(inner!==undefined)return inner;
${before("return if",16)}                return intravisit.walk_ty(
                    new @path(
                        self.tcx,self.region_def_id,ty.copy(self.current_index),
                    ),@arg,
                )!==undefined?ControlFlow.Break(@arg.as_unambig_ty()):ControlFlow.Continue();
            }
        }
${before("intravisit ::",8)}        return intravisit.walk_ty<hir.Ty<@tcx>>(self,@arg);
    }`);
  const code2=print(b,`    visit_lifetime:(@lifetime:hir.Lifetime):this["Result"]=>{
        const self=this;`)+"\n"+resolution(s,b,"()",b.lifetime[0]+".hir_id",two.before)+"\n"+print(b,`        return ControlFlow.Continue();
    },
    visit_ty:(@arg:hir.Ty<@tcx,AmbigArg>):this["Result"]=>{`)+"\n"+two.before("debug !",8)+
    "        "+event(s,b.trace,b.arg)+"\n"+`        return ControlFlow.Continue();
    }`;
  const result=[...header,`import {${importsTS}} from "./${basename(s.file,".rs")}.api";`,"",...head(0),
    print(query,`export function @query<@lt>(
    @tcx:TyCtxt<@lt>,@scope:LocalDefId,@region:Region<@lt>,
):Option<[hir.Ty<@lt>,hir.FnSig<@lt>]>{
    let @anon=@tcx.is_suitable_region(@scope,@region);
    if(!@anon)return null;
    let @sig=@tcx.hir_node_by_def_id(@anon.scope).fn_sig();
    if(!@sig)return null;
    let @ty=iter(@sig.decl.inputs)
        .find_map(@arg=>@find(@tcx,@arg,@anon.region_def_id));
    return @ty===null?null:[@ty,@sig];
}`),"",...head(1),print(component,`function @find<@lt>(
    tcx:TyCtxt<@lt>,@arg:hir.Ty<@lt>,region_def_id:DefId
):Option<hir.Ty<@lt>>{
    return new @owner(tcx,region_def_id,ty.INNERMOST)
        .visit_ty_unambig(@arg)??null;
}`),"",...head(2),...items[3].docs,start(first,"hir.Ty<@tcx>"),"",one.fill(visitorTable(code1)),
    "",...head(4),...items[5].docs,start(second,"null"),"",two.fill(visitorTable(code2,true)),...footer,""].join("\n");
  return result;
}
