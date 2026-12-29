import {inside,print,read} from "./choice-head";
import {localModule} from "./scalar-cursor";
import {sections} from "./expansion-bridge";
import {libraryInputs} from "./library-inputs";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function libraryCollector(t:string[],get:()=>RecordIndex):string|undefined{
  if(!["FeatureStability","hir_walk_attributes","LibFeatures","StableSince"].every(x=>t.includes(x)))return;
  const ctx=get(),s=ctx.scope,m=sections(t);
  read(m.imports,`use rustc_attr_ir::{Attribute,AttributeKind,StabilityLevel,StableSince};
    use rustc_hir::intravisit::Visitor;use rustc_middle::hir::nested_filter;
    use rustc_middle::middle::lib_features::{FeatureStability,LibFeatures};
    use rustc_middle::query::{LocalCrate,Providers};use rustc_middle::ty::TyCtxt;
    use rustc_span::{Span,Symbol,sym};use crate::diagnostics::{FeaturePreviouslyDeclared,FeatureStableTwice};`);
  need(m.items.length===5,"collector declarations");
  const [decl,impl,visitor,query,provider]=m.items.map(k=>k.body);
  const id=read(decl,"struct @id<'tcx>{tcx:TyCtxt<'tcx>,lib_features:LibFeatures,}");
  const methods=read(impl,`impl<'tcx>@id<'tcx>{
    fn new(tcx:TyCtxt<'tcx>)->@id<'tcx>{@id{tcx,lib_features:LibFeatures::default()}}
    fn @extract(&self,@attr:&Attribute)->Option<(Symbol,FeatureStability,Span)>{
      let (feature,level,span)=match @attr @@arms;
      let feature_stability=match level{
        StabilityLevel::Unstable{old_name,internal,..}=>{FeatureStability::Unstable{old_name,internal}}
        StabilityLevel::Stable{since,..}=>FeatureStability::AcceptedSince(match since{
          StableSince::Version(@ver)=>Symbol::intern(&@ver.to_string()),
          StableSince::Current=>sym::@release,
          StableSince::Err(_)=>return None,
        }),
      };
      Some((feature,feature_stability,span))
    }
    fn @collect(&mut self,feature:Symbol,stability:FeatureStability,span:Span){
      let @existing=self.lib_features.stability.get(&feature).cloned();
      match (stability,@existing) @@conflicts
    }
  }`,id);
  const rows=inside(methods.arms),names:string[]=[];
  const attrArms:string[]=[];
  while(rows[0]==="Attribute"){
    const n=rows.indexOf("}")+1;
    need(n>0,"record pattern");
    const end=rows.indexOf("}",n)+1;
    need(end>n,"record extraction");
    const k=read(rows.splice(0,end),`Attribute::Parsed(AttributeKind::@kind{stability,span})=>{
      (stability.feature,stability.level,*span)
    }`,methods);
    const kind=k.kind[0];
    need(!names.includes(kind),"duplicate stability arm");
    names.push(kind);
    attrArms.push(print(k,`if(v=Attribute.Parsed(AttributeKind.@kind,@attr)){
            const {stability}=v
            feature=stability.feature
            level=stability.level
            span=v.span
        }`));
  }
  read(rows,"_=>return None,");
  need(names.length,"empty attribute match");
  const messages=read(inside(methods.conflicts),`
    (_,None)=>{self.lib_features.stability.insert(feature,(stability,span));}
    (FeatureStability::AcceptedSince(since),Some((FeatureStability::AcceptedSince(prev_since),_)),)=>{
      if prev_since!=since{self.tcx.dcx().emit_err(FeatureStableTwice{span,feature,since,prev_since,});}
    }
    (FeatureStability::AcceptedSince(_),Some((FeatureStability::Unstable{..},_)))=>{
      self.tcx.dcx().emit_err(FeaturePreviouslyDeclared{span,feature,declared:@@a,prev_declared:@@b,});
    }
    (FeatureStability::Unstable{..},Some((FeatureStability::AcceptedSince(_),_)))=>{
      self.tcx.dcx().emit_err(FeaturePreviouslyDeclared{span,feature,declared:@@c,prev_declared:@@d,});
    }
    (FeatureStability::Unstable{internal,..},Some((FeatureStability::Unstable{internal:prev_internal,..},_)),)=>{
      if prev_internal!=internal{
        self.tcx.dcx().emit_err(FeaturePreviouslyDeclared{span,feature,
          declared:if internal{@@e}else{@@f},prev_declared:if prev_internal{@@g}else{@@h},});
      }
    }`);
  const visit=read(visitor,`impl<'tcx> Visitor<'tcx> for @id<'tcx>{
    type NestedFilter=nested_filter::All;
    fn maybe_tcx(&mut self)->Self::MaybeTyCtxt{self.tcx}
    fn visit_attribute(&mut self,attr:&'tcx Attribute){
      if let Some((feature,stable,span))=self.@extract(attr){self.@collect(feature,stable,span);}
    }
  }`,methods);
  const fn=read(query,`fn @fn(tcx:TyCtxt<'_>,LocalCrate:LocalCrate)->LibFeatures{
    if !tcx.features().@gate(){return LibFeatures::default();}
    let mut @var=@id::new(tcx);
    tcx.hir_walk_attributes(&mut @var);
    @var.lib_features
  }`,visit);
  const args=read(provider,`pub(crate) fn @provide(@dst:&mut Providers){@dst.@fn=@fn;}`,fn);
  const values=Object.fromEntries(Object.entries(messages).map(([k,[t]])=>{
    need(/^"[^"\\@]*"$/.test(t),"diagnostic literal");
    return [k,t];
  }));
  libraryInputs(ctx,args.fn[0],args.gate[0],args.release[0],names);
  const api=localModule(s,"api");
  const docs=(i:number)=>m.items[i].docs;
  return [...m.header,
    'import {Attribute,AttributeKind,StabilityLevel,StableSince,Visitor,nested_filter,FeatureStability,LibFeatures,LocalCrate,Providers,TyCtxt,Span,Symbol,sym,FeaturePreviouslyDeclared,FeatureStableTwice,Option,Some,None,format} from "'+api+'"',
    "",...docs(0),...docs(1),print(args,`class @id implements Visitor{
    constructor(public tcx:TyCtxt,public lib_features:LibFeatures){}
    static new(tcx:TyCtxt):@id{
        return new @id(tcx,LibFeatures.default())
    }
    @extract(@attr:Attribute):Option<[Symbol,FeatureStability,Span]>{
        let feature,level,span,v
        ${attrArms.join("else ")}else return None
        let feature_stability
        switch(level.tag){
            case StabilityLevel.Unstable:{
                const {old_name,internal}=level
                feature_stability=FeatureStability.Unstable({old_name,internal})
                break
            }
            case StabilityLevel.Stable:{
                const {since}=level
                if(since.tag===StableSince.Err)return None
                feature_stability=FeatureStability.AcceptedSince(
                    "Version" in since ? Symbol.intern(format(since.Version)) : sym.@release)
            }
        }
        return Some([feature,feature_stability,span])
    }
    ${m.items[1].comments.join("\n    ")}
    @collect(feature:Symbol,stability:FeatureStability,span:Span){
        const self=this,@existing=self.lib_features.stability.get(feature),prev=@existing?.[0]
        if(!prev){
            self.lib_features.stability.set(feature,[stability,span])
        }else if(FeatureStability.isAcceptedSince(stability)&&"since" in prev){
            const since=stability.since,prev_since=prev.since
            if(prev_since!=since){
                self.tcx.dcx().emit_err(FeatureStableTwice({span,feature,since,prev_since,}))
            }
        }else if(FeatureStability.isAcceptedSince(stability)&&FeatureStability.isUnstable(prev)){
            self.tcx.dcx().emit_err(FeaturePreviouslyDeclared({span,feature,declared:${values.a},prev_declared:${values.b},}))
        }else if(FeatureStability.isUnstable(stability)&&FeatureStability.isAcceptedSince(prev)){
            self.tcx.dcx().emit_err(FeaturePreviouslyDeclared({span,feature,declared:${values.c},prev_declared:${values.d},}))
        }else if(FeatureStability.isUnstable(stability)&&"internal" in prev){
            const {internal}=stability,{internal:prev_internal}=prev
            if(prev_internal!=internal){
                self.tcx.dcx().emit_err(FeaturePreviouslyDeclared({
                    span,feature,declared:internal?${values.e}:${values.f},
                    prev_declared:prev_internal?${values.g}:${values.h},
                }))
            }
        }
    }`),
    ...docs(2),print(args,`    NestedFilter=nested_filter.All
    maybe_tcx(){return this.tcx}
    visit_attribute(attr:Attribute){
        const self=this,v=self.@extract(attr)
        if(v){
            const {0:feature,1:stable,2:span}=v
            self.@collect(feature,stable,span)
        }
    }
}`),"",...docs(3),print(args,`function @fn(tcx:TyCtxt,LocalCrate:LocalCrate):LibFeatures{
    ${m.items[3].comments.join("\n    ")}
    if(!tcx.features().@gate()){
        return LibFeatures.default()
    }
    const @var=@id.new(tcx)
    tcx.hir_walk_attributes(@var)
    return @var.lib_features
}`),...docs(4),print(args,`export function @provide(@dst:Providers){
    @dst.@fn=@fn
}`),...m.footer,""].join("\n");
}
