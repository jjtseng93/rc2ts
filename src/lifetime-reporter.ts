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

function event(scope:RecordScope,group:Row,values:string[],trailing=false,emitted=values){
  const args=inside(group,"("),message=stringToken(args[0]);
  const inputs=values.length?","+values.join(",")+(trailing?",":""):"";
  need(message!==undefined&&bind(args,"@@message"+inputs),"trace arguments");
  const fields=message.split("{:?}");
  need(fields.length===values.length+1&&fields.every(t=>!/[{}]/.test(t)),"trace fields");
  verifyEvent(scope,"debug",args);
  const arg=emitted.length>1?"["+emitted.join(",")+"]":emitted[0]??"undefined";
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
  if(!named){
    const pair=bind(imports,`use rustc_errors::{Diag,ErrorGuaranteed,Subdiagnostic};
      use rustc_hir::Ty;
      use rustc_hir::def_id::LocalDefId;
      use rustc_middle::ty::{Region,TyCtxt};
      use tracing::debug;
      use crate::diagnostics::{AddLifetimeParamsSuggestion,LifetimeMismatch,LifetimeMismatchLabels};
      ${nice}
      use crate::error_reporting::infer::nice_region_error::util::AnonymousParamInfo;
      use crate::infer::{RegionResolutionError,SubregionOrigin};`);
    if(pair)return anonymousPair(tokens,index(),{header,imports,items,footer});
    return;
  }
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
  const ctx=index(),s=ctx.scope,search=reporterInputs(ctx,true);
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
    `) + logs[0] + print(a,`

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

    `) + logs[1] + print(a,`
    `) + logs[2] + print(a,`
    `) + logs[3] + print(a,`

    let @param=@info.param;
    let new_ty=@info.param_ty;
    let @ty_span=@info.param_ty_span;
    let @is_first=@info.is_first;
    let @scope=@region.scope;
    let @impl_item=@region.is_impl_item;

    if(ty.is_named(@info.kind,self.tcx())){
${before("debug !",8)}        `) + logs[4] + print(a,`
        return None;
    }
    if(@impl_item){
        `) + logs[5] + print(a,`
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
}`);
  return [...header,`import {${names}} from "./${basename(s.file,".rs")}.api";`,
    `import {find_anon_type} from "${search}";`,"",...items[0].docs,notes.fill(out),...footer,""].join("\n");
}

function anonymousPair(tokens:Row,ctx:RecordIndex,{header,imports,items,footer}:ReturnType<typeof sections>){
  need(items.length===2,"region diagnostic and borrow checker suggestion");
  const a=read(items[0].body,receiver+`ErrorGuaranteed>{
    let (span,sub,@sup)=self.regions()?;
    if let Some(RegionResolutionError::ConcreteFailure(
        SubregionOrigin::ReferenceOutlivesReferent(..),..,
    ))=self.error{return None;}
    let @sup_info=self.tcx().is_suitable_region(self.generic_param_scope,@sup)?;
    let @sub_info=self.tcx().is_suitable_region(self.generic_param_scope,sub)?;
    let @pair_sup=find_anon_type(self.tcx(),self.generic_param_scope,@sup)?;
    let @pair_sub=find_anon_type(self.tcx(),self.generic_param_scope,sub)?;
    debug!@@found1;
    debug!@@found2;
    let (ty_sup,@decl_sup)=@pair_sup;
    let (ty_sub,@decl_sub)=@pair_sub;
    let AnonymousParamInfo{param:@param_sup,..}=self.find_param_with_region(@sup,@sup)?;
    let AnonymousParamInfo{param:@param_sub,..}=self.find_param_with_region(sub,sub)?;
    let @sup_ret=self.is_return_type_anon(@sup_info.scope,@sup_info.region_def_id,@decl_sup);
    let @sub_ret=self.is_return_type_anon(@sub_info.scope,@sub_info.region_def_id,@decl_sub);
    debug!@@found3;
    let labels=match (@sup_ret,@sub_ret){
      (@capture @@at Some(ret_span),_)|(_,@capture @@at Some(ret_span))=>{
        let param_span=if @sup_ret==@capture{ty_sub.span}else{ty_sup.span};
        LifetimeMismatchLabels::InRet{
          param_span,ret_span,span,label_var1:@param_sup.pat.simple_ident(),
        }
      }
      (None,None)=>LifetimeMismatchLabels::Normal{
        hir_equal:ty_sup.hir_id==ty_sub.hir_id,ty_sup:ty_sup.span,ty_sub:ty_sub.span,
        span,sup:@param_sup.pat.simple_ident(),sub:@param_sub.pat.simple_ident(),
      },
    };
    let suggestion=AddLifetimeParamsSuggestion{
        tcx:self.tcx(),sub,ty_sup,ty_sub,add_note:true,generic_param_scope:self.generic_param_scope,
    };
    let @err=LifetimeMismatch{span,labels,suggestion};
    let @reported=self.tcx().dcx().emit_err(@err);
    Some(@reported)
  }}`);
  need(a.at[0]==="@","return capture pattern");
  const b=read(items[1].body,`pub fn @suggest<'@lt>(
    tcx:TyCtxt<'@lt>,@diag:&mut Diag<'_>,generic_param_scope:LocalDefId,sub:Region<'@lt>,
    ty_sup:&'@lt Ty<'_>,ty_sub:&'@lt Ty<'_>,
  ){
    let @suggestion=AddLifetimeParamsSuggestion{
        tcx,sub,ty_sup,ty_sub,add_note:false,generic_param_scope,
    };
    @suggestion.add_to_diag(@diag);
  }`);
  const names="Diag,ErrorGuaranteed,Subdiagnostic,Ty,LocalDefId,Region,TyCtxt,debug,AddLifetimeParamsSuggestion,LifetimeMismatch,LifetimeMismatchLabels,NiceRegionError,AnonymousParamInfo,RegionResolutionError,SubregionOrigin,Option,None,Some,eq";
  const top=[...names.split(","),"find_anon_type",a.method[0],b.suggest[0]];
  distinct([...top,"self","regions","span","sub","labels","ty_sup","ty_sub","param_span","ret_span","suggestion","sup_param","sub_param",
    ...["tcx","sup","sup_info","sub_info","decl_sup","decl_sub","param_sup","param_sub","sup_ret","sub_ret","capture","err","reported"].map(k=>a[k][0]),
    a.pair_sup[0]+"_pair",a.pair_sub[0]+"_pair"]);
  distinct([...top,"tcx","generic_param_scope","sub","ty_sup","ty_sub",b.diag[0],b.suggestion[0]]);
  const s=ctx.scope,search=reporterInputs(ctx,false);
  const notes=notesFor(tokens,imports.length,imports.length+items[0].body.length),before=notes.before;
  const pairSup=a.pair_sup[0]+"_pair",pairSub=a.pair_sub[0]+"_pair";
  const trace=(group:Row,x:string,y:string,emitted=x)=>event(s,group,[x,y],false,[emitted,y]);
  const first=trace(a.found1,a.pair_sub[0],a.sup[0],pairSub);
  const second=trace(a.found2,a.pair_sup[0],"sub",pairSup);
  const third=trace(a.found3,a.sub_ret[0],a.sup_ret[0]);
  const out=print(a,`export function @method<@tcx>(self:NiceRegionError<@tcx>):Option<ErrorGuaranteed>{
    let regions=self.regions();
    if(!regions)return None;
    let [span,sub,@sup]=regions;
    if(self.error?.kind===RegionResolutionError.ConcreteFailure&&
        self.error.origin.kind===SubregionOrigin.ReferenceOutlivesReferent){
${before("return None",8)}        return None;
    }

${before("let "+a.sup_info[0],4)}    let @sup_info=self.tcx().is_suitable_region(self.generic_param_scope,@sup);
    if(!@sup_info)return None;
    let @sub_info=self.tcx().is_suitable_region(self.generic_param_scope,sub);
    if(!@sub_info)return None;

    let ${pairSup}=find_anon_type(self.tcx(),self.generic_param_scope,@sup);
    if(!${pairSup})return None;
    let ${pairSub}=find_anon_type(self.tcx(),self.generic_param_scope,sub);
    if(!${pairSub})return None;`)
    +"\n    "+first+"\n    "+second+"\n"+print(a,`    let [ty_sup,@decl_sup]=${pairSup};
    let [ty_sub,@decl_sub]=${pairSub};
    let sup_param:Option<AnonymousParamInfo>=NiceRegionError.find_param_with_region(self,@sup,@sup);
    if(!sup_param)return None;
    let {param:@param_sup}=sup_param;
    let sub_param:Option<AnonymousParamInfo>=NiceRegionError.find_param_with_region(self,sub,sub);
    if(!sub_param)return None;
    let {param:@param_sub}=sub_param;

    let @sup_ret=NiceRegionError.is_return_type_anon(self,@sup_info.scope,@sup_info.region_def_id,@decl_sup);
    let @sub_ret=NiceRegionError.is_return_type_anon(self,@sub_info.scope,@sub_info.region_def_id,@decl_sub);`)
    +"\n    "+third+"\n"+print(a,`
    let labels:LifetimeMismatchLabels;
    let @capture=@sup_ret??@sub_ret;
    if(@capture!==None){
        let ret_span=@capture;
        let param_span=@sup_ret===@capture?ty_sub.span:ty_sup.span;
        labels=LifetimeMismatchLabels.InRet({
            param_span,
            ret_span,
            span,
            label_var1:@param_sup.pat.simple_ident(),
        });
    }else{
        labels=LifetimeMismatchLabels.Normal({
            hir_equal:eq(ty_sup.hir_id,ty_sub.hir_id),
            ty_sup:ty_sup.span,
            ty_sub:ty_sub.span,
            span,
            sup:@param_sup.pat.simple_ident(),
            sub:@param_sub.pat.simple_ident(),
        });
    }

    let suggestion:AddLifetimeParamsSuggestion<@tcx>={
        tcx:self.tcx(),
        sub,
        ty_sup,
        ty_sub,
        add_note:true,
        generic_param_scope:self.generic_param_scope,
    };
    let @err=LifetimeMismatch({span,labels,suggestion});
    let @reported=self.tcx().dcx().emit_err(@err);
    return Some(@reported);
}`);
  const suggest=print(b,`export function @suggest<@lt>(
    tcx:TyCtxt<@lt>,
    @diag:Diag<@lt>,
    generic_param_scope:LocalDefId,
    sub:Region<@lt>,
    ty_sup:Ty<@lt>,
    ty_sub:Ty<@lt>,
){
    let @suggestion:AddLifetimeParamsSuggestion<@lt>={
        tcx,
        sub,
        ty_sup,
        ty_sub,
        add_note:false,
        generic_param_scope,
    };
    Subdiagnostic.add_to_diag(@suggestion,@diag);
}`);
  return [...header,`import {${names}} from "./${basename(s.file,".rs")}.api";`,
    `import {find_anon_type} from "${search}";`,"",...items[0].docs,notes.fill(out),
    "",...items[1].docs,...items[1].comments,suggest,...footer,""].join("\n");
}
