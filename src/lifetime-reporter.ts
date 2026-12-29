// Region diagnostics share the same resolution pair, traversal and
// diagnostic sink. Bind locals and check the actual debug! expansion.
import {basename} from "node:path";
import {bind,inside,print,read} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {rustTokens} from "./rust";
import {reporterInputs} from "./reporter-inputs";
import {notesFor} from "./type-search";
import {need} from "./traversal-model";

function event(scope:RecordScope,group:Row,values:string[],trailing=false){
  const args=inside(group,"("),message=stringToken(args[0]);
  const inputs=values.length?","+values.join(",")+(trailing?",":""):"";
  need(message!==undefined&&bind(args,"@@message"+inputs),"trace arguments");
  const fields=message.split("{:?}");
  need(fields.length===values.length+1&&fields.every(t=>!/[{}]/.test(t)),"trace fields");
  verifyEvent(scope,"debug",args);
  const arg=values.length>1?"["+values.join(",")+"]":values[0]??"undefined";
  return "debug("+JSON.stringify(message)+")?.("+arg+");";
}

const nice=`use crate::error_reporting::infer::nice_region_error::NiceRegionError;
    use crate::error_reporting::infer::nice_region_error::find_anon_type::find_anon_type;`;
const receiver=`impl<'@cx,'@tcx> NiceRegionError<'@cx,'@tcx>{
    pub(super) fn @method(&self)->Option<`;
export function lifetimeReporter(tokens:Row,source:string,index?:(()=>RecordIndex)){
  if(!index||!["NiceRegionError","find_anon_type","regions","find_param_with_region"].every(t=>tokens.includes(t)))return;
  // Preserve nested block comments as line comments. Use the original
  // text only for whole items unaffected by cfg or macro expansion.
  if(source.includes("/*")){
    const annotated=rustTokens(source,"all");
    const plain=(t:Row)=>t.filter(v=>!v.startsWith("//")).join(" ");
    if(plain(annotated)===plain(tokens))tokens=annotated;
  }
  const {header,imports,items,footer}=sections(tokens);
  const named=bind(imports,`use rustc_errors::Diag;
    use rustc_middle::ty;
    use tracing::debug;
    use crate::diagnostics::ExplicitLifetimeRequired;
    ${nice}`);
  if(!named)return;
  need(items.length===1,"region diagnostic impl");
  const a=read(items[0].body,receiver+`Diag<'@tcx>>{
    let (span,@sub,@sup)=self.regions()?;
    debug!@@trace;
    let (@named,@anon,@info,@region)=if @sub.is_named(self.tcx())
      &&let Some(@region)=self.tcx().is_suitable_region(self.generic_param_scope,@sup)
      &&let Some(@info)=self.find_param_with_region(@sup,@sub){
        (@sub,@sup,@info,@region)
    }else if @sup.is_named(self.tcx())
      &&let Some(@region)=self.tcx().is_suitable_region(self.generic_param_scope,@sub)
      &&let Some(@info)=self.find_param_with_region(@sub,@sup){
        (@sup,@sub,@info,@region)
    }else{return None;};
    if @named.is_static(){return None;}
    debug!@@first;
    debug!@@second;
    debug!@@third;
    let @param=@info.param;
    let new_ty=@info.param_ty;
    let @ty_span=@info.param_ty_span;
    let @is_first=@info.is_first;
    let @scope=@region.scope;
    let @impl_item=@region.is_impl_item;
    if @info.kind.is_named(self.tcx()){debug!@@skip;return None;}
    if @impl_item{debug!@@bail;return None;}
    if find_anon_type(self.tcx(),self.generic_param_scope,@anon).is_some()
      &&self.is_self_anon(@is_first,@scope){return None;}
    let @orig=@info.orig_param_ty;
    let @alias=if let ty::Ref(_,@inner,ty::Mutability::Mut)=@orig.kind(){
      self.tcx().any_free_region_meets(@inner,|@r|@r==@named)
    }else{false};
    let named=@named.to_string();
    let new_ty_span=if @alias{None}else{Some(@ty_span)};
    let @err=match @param.pat.simple_ident(){
      Some(simple_ident)=>ExplicitLifetimeRequired::WithIdent{
          span,simple_ident,named,new_ty_span,new_ty,link_nomicon:@alias,
      },
      None=>ExplicitLifetimeRequired::WithParamType{
          span,named,new_ty_span,new_ty,link_nomicon:@alias,
      },
    };
    Some(self.tcx().sess.dcx().create_err(@err))
  }}`);
  const names="Diag,ty,debug,ExplicitLifetimeRequired,NiceRegionError,Option,None,Some,FreeRegionInfo,AnonymousParamInfo,Region";
  distinct([...names.split(","),"find_anon_type","self","regions","span","ref","simple_ident","new_ty",
    ...["method","tcx","sub","sup","named","anon","info","region","param","ty_span","is_first","scope","impl_item","orig","inner","alias","r","err"].map(k=>a[k][0])]);
  const ctx=index(),s=ctx.scope,search=reporterInputs(ctx);
  const notes=notesFor(tokens,imports.length,imports.length+items[0].body.length),before=notes.before;
  const logs=[
    event(s,a.trace,[a.sub[0],a.sup[0],"self.error"],true),
    ...[a.first,a.second,a.third].map((g,i)=>event(s,g,[[a.named,a.info,a.region][i][0]])),
    event(s,a.skip,[]),event(s,a.bail,[]),
  ];
  const out=print(a,`export function @method<@tcx>(self:NiceRegionError<@tcx>):Option<Diag<@tcx>>{
    let regions=self.regions();
    if(regions===None)return None;
    let [span,@sub,@sup]=regions;
    \u0001x0

${before("let (",4)}    let @named:Region<@tcx>,@anon:Region<@tcx>,@info:Option<AnonymousParamInfo>,@region:Option<FreeRegionInfo>;
    if(@sub.is_named(self.tcx())
        && (@region=self.tcx().is_suitable_region(self.generic_param_scope,@sup))
        && (@info=NiceRegionError.find_param_with_region(self,@sup,@sub))
    ){
        [@named,@anon]=[@sub,@sup];
    }else if(@sup.is_named(self.tcx())
        && (@region=self.tcx().is_suitable_region(self.generic_param_scope,@sub))
        && (@info=NiceRegionError.find_param_with_region(self,@sub,@sup))
    ){
        [@named,@anon]=[@sup,@sub];
    }else{
        return None;
${before("} ;",8)}    }
${before("if "+a.named[0],4)}    if(@named.is_static()){
        return None;
    }

    \u0001x1
    \u0001x2
    \u0001x3

    let @param=@info.param;
    let new_ty=@info.param_ty;
    let @ty_span=@info.param_ty_span;
    let @is_first=@info.is_first;
    let @scope=@region.scope;
    let @impl_item=@region.is_impl_item;

    if(ty.is_named(@info.kind,self.tcx())){
${before("debug !",8)}        \u0001x4
        return None;
    }
    if(@impl_item){
        \u0001x5
        return None;
    }
    if(find_anon_type(self.tcx(),self.generic_param_scope,@anon)!==None
        && NiceRegionError.is_self_anon(self,@is_first,@scope)
    ){
        return None;
    }
    let @orig=@info.orig_param_ty;
${before("let "+a.alias[0],4)}    let ref=@orig.kind();
    let @alias=
        ref.tag===ty.Ref&&"inner" in ref&&ref.mutability===ty.Mutability.Mut
            ?self.tcx().any_free_region_meets(ref.inner,@r=>@r===@named)
            :false;

    let $named=@named.to_string();
    let $new_ty_span=@alias?None:Some(@ty_span);
    let simple_ident=@param.pat.simple_ident();
    let @err=simple_ident!==None?ExplicitLifetimeRequired.WithIdent({
        span,
        simple_ident,
        named:$named,
        new_ty_span:$new_ty_span,
        new_ty,
        link_nomicon:@alias,
    }):ExplicitLifetimeRequired.WithParamType({
        span,
        named:$named,
        new_ty_span:$new_ty_span,
        new_ty,
        link_nomicon:@alias,
    });
    return Some(self.tcx().sess.dcx().create_err(@err));
}`).replace(/\u0001x(\d)/g,(_,n)=>logs[Number(n)]);
  return [...header,`import {${names}} from "./${basename(s.file,".rs")}.api";`,
    `import {find_anon_type} from "${search}";`,"",...items[0].docs,notes.fill(out),...footer,""].join("\n");
}
