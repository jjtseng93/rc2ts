import {basename} from "node:path";
import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {remapInputs} from "./remap-inputs";
import {itemEnd} from "./rust";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

// An interner maps a packed generic argument to another argument of
// the same kind. Mismatched payloads are panics; no binding is a separate
// case and must run that arm's original error handling.
function grammar(t:Row){
  const lookup=(v:string,tag:string,b:string,desc:string)=>`match self.map.get(&${v}.into()).map(|arg|arg.kind()){
    Some(GenericArgKind::${tag}(${b}))=>${b},
    Some(u)=>panic!("${desc} mapped to unexpected kind: {u:?}"),`;
  const end=t.indexOf("Param")-2;
  const start=t.indexOf("{",t.indexOf("match",t.indexOf("fold_ty")))+1;
  need(start>0&&end>start,"missing nominal constructor arms");
  const ctors=t.slice(start,end);
  const a=read([...t.slice(0,start),...t.slice(end)],`pub type @alias<'@lt> = rustc_type_ir::OpaqueTypeKey<TyCtxt<'@lt>>;
pub(super) struct @mapper<'@lt> {
    tcx: TyCtxt<'@lt>,
    map: FxHashMap<GenericArg<'@lt>, GenericArg<'@lt>>,
    do_not_error: bool,
    span: Span,
}
impl<'@lt> @mapper<'@lt> {
    pub(super) fn new(
        tcx: TyCtxt<'@lt>,
        map: FxHashMap<GenericArg<'@lt>, GenericArg<'@lt>>,
        span: Span,
    ) -> Self {
        Self { tcx, map, do_not_error: false, span }
    }
    fn @quiet(&mut self, kind: GenericArg<'@lt>) -> GenericArg<'@lt> {
        assert!(!self.do_not_error);
        self.do_not_error = true;
        let kind = kind.fold_with(self);
        self.do_not_error = false;
        kind
    }
    fn @normal(&mut self, kind: GenericArg<'@lt>) -> GenericArg<'@lt> {
        assert!(!self.do_not_error);
        kind.fold_with(self)
    }
    fn @closure(
        &mut self,
        def_id: DefId,
        args: ty::GenericArgs<'@lt>,
    ) -> ty::GenericArgs<'@lt> {
        let generics = self.tcx.generics_of(def_id);
        self.tcx.mk_args_from_iter(args.iter().enumerate().map(|(index, kind)| {
            if index < generics.parent_count {
                self.@quiet(kind)
            } else {
                self.@normal(kind)
            }
        }))
    }
}
impl<'@lt> TypeFolder<TyCtxt<'@lt>> for @mapper<'@lt> {
    fn cx(&self) -> TyCtxt<'@lt> {
        self.tcx
    }
    #[instrument(skip(self), level = "debug")]
    fn fold_region(&mut self, r: ty::Region<'@lt>) -> ty::Region<'@lt> {
        match r.kind() {
            ty::ReBound(..) | ty::ReStatic => return r,
            ty::ReErased => return r,
            ty::ReError(_) => return r,
            ty::ReEarlyParam(_) | ty::ReLateParam(_) => {}
            ty::RePlaceholder(_) | ty::ReVar(_) => {
                bug!("unexpected region kind in opaque type: {:?}", r);
            }
        }
        ${lookup("r","Lifetime","r1","region")}
            None if self.do_not_error => self.tcx.lifetimes.re_static,
            None => {
                let guar = self.tcx.dcx()
                    .struct_span_err(self.span, @@error)
                    .with_span_label(
                        self.span,
                        format!(@@lifetime,),
                    )
                    .emit_err();
                ty::Region::new_error(self.cx(), guar)
            }
        }
    }
    fn fold_ty(&mut self, ty: Ty<'@lt>) -> Ty<'@lt> {
        match ty.kind() {
            ty::Param(param) => {
                ${lookup("ty","Type","t1","type")}
                    None => {
                        debug!(?param, ?self.map);
                        let guar = self.tcx.dcx()
                            .struct_span_err(
                                self.span,
                                format!(@@param),
                            )
                            .emit_err();
                        Ty::new_error(self.tcx, guar)
                    }
                }
            }
            _ => ty.super_fold_with(self),
        }
    }
    fn fold_const(&mut self, ct: ty::Const<'@lt>) -> ty::Const<'@lt> {
        trace!("checking const {:?}", ct);
        match ct.kind() {
            ty::ConstKind::Param(..) => {
                ${lookup("ct","Const","c1","const")}
                    None => {
                        let guar = self.tcx.dcx().emit_err(@diag {
                            ct: ct.to_string(),
                            span: self.span,
                        });
                        ty::Const::new_error(self.tcx, guar)
                    }
                }
            }
            _ => ct,
        }
    }
}`);
  const constructors:{variant:string;method:string}[]=[];
  const seen=new Set<string>();
  for(let pos=0;pos<ctors.length;){
    const end=itemEnd(ctors,pos);
    const {variant,method}=read(ctors.slice(pos,end),`ty::@variant(def_id,args)=>{
        let args=self.@closure(def_id,args);
        Ty::@method(self.tcx,def_id,args)
    }`,a);
    need(!seen.has(variant[0]),"duplicate constructor arm");
    seen.add(variant[0]);
    constructors.push({variant:variant[0],method:method[0]});
    pos=end;
  }
  return {a,constructors};
}

function message(token:string,key:string){
  const value=stringToken(token);
  need(value&&value.split("{"+key+"}").length===2&&!/[{}]/.test(value.replace("{"+key+"}","")),"display argument");
  return value.split("{"+key+"}").map(v=>JSON.stringify(v)).join("+"+key+".to_string()+");
}

export function remapFolders(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["TypeFolder","GenericArgKind","ReStatic","parent_count","mk_args_from_iter","OpaqueTypeKey"].every(n=>tokens.includes(n)))return;
  const {a,constructors,d,notes,emit}=visitorSource(tokens,grammar);
  const ctx=resolve.recordIndex(),api="./"+basename(ctx.scope.file,".rs")+".remap";
  const key=remapInputs(ctx,d,constructors,a.diag[0],resolve.cfg?.has("debug_assertions")??true);
  distinct([a.mapper[0],a.alias[0],...d.uses.map(u=>u.local),"panic","assert","Tag"]);
  distinct([a.quiet[0],a.normal[0],a.closure[0],"constructor","fold_ty","fold_const","fold_region","map","span","do_not_error","tcx","cx"]);
  const error=stringToken(a.error[0]);
  need(error!==undefined,"diagnostic text");
  const lookup=(v:string,tag:string,index:number,desc:string,depth:number)=>{
    const indent=" ".repeat(depth);
    return `${notes(depth,"match","self")}${indent}let u=self.map.get(${v}.into())?.kind()
${notes(depth,"Some","(","GenericArgKind")}${indent}if(u?.tag===GenericArgKind.${tag})return u.v${index}
${indent}if(u)panic("${desc} mapped to unexpected kind: "+u.debug())`;
  };
  return emit`import {FxHashMap,DefId,Span,bug,debug,instrument,trace,@diag,ty,GenericArg,GenericArgKind,Ty,Tag,TyCtxt,TypeFoldable,TypeFolder,TypeSuperFoldable,assert,panic} from "${api}"
${notes(0,"type","alias")}export type @alias=import("${key}").OpaqueTypeKey<TyCtxt>
${notes(0,"struct","mapper")}export class @mapper extends TypeFolder<TyCtxt>{
    private constructor(
        public tcx:TyCtxt,
        public map:FxHashMap<GenericArg,GenericArg>,
${notes(8,"do_not_error",":")}        public do_not_error:boolean,
${notes(8,"span",":")}        public span:Span
    ){super()}
${notes(4,"fn","new")}    static new(tcx:TyCtxt,map:FxHashMap<GenericArg,GenericArg>,span:Span):@mapper{
        return new @mapper(tcx,map,false,span)
    }
${notes(4,"fn","quiet")}    @quiet(kind:GenericArg):GenericArg{
        let self=this
        assert(!self.do_not_error);
        self.do_not_error=true;
        kind=kind.fold_with(self);
        self.do_not_error=false;
        return kind
    }
${notes(4,"fn","normal")}    @normal(kind:GenericArg):GenericArg{
        let self=this
        assert(!self.do_not_error);
        return kind.fold_with(self)
    }
${notes(4,"fn","closure")}    @closure(def_id:DefId,args:ty.GenericArgs):ty.GenericArgs{
        let self=this
${notes(8,"let","generics")}        let generics=self.tcx.generics_of(def_id);
        return self.tcx.mk_args_from_iter(args.iter().map((kind,index)=>{
${notes(12,"if","index")}            if(index<generics.parent_count){
${notes(16,"self",".","quiet")}                return self.@quiet(kind)
            }else{
${notes(16,"self",".","normal")}                return self.@normal(kind)
            }
        }))
    }
${notes(4,"fn","cx")}    cx():TyCtxt{return this.tcx}
${notes(4,"fn","fold_region")}    fold_region(r:ty.Region):ty.Region{
        let self=this,exit=instrument("fold_region",{r});
        try{
            switch(r.kind().tag){
${notes(16,"ty","::","ReBound")}                case ty.ReBound:case ty.ReStatic:return r;
${notes(16,"ty","::","ReErased")}                case ty.ReErased:return r;
                case ty.ReError:return r;
${notes(16,"ty","::","ReEarlyParam")}                case ty.ReEarlyParam:case ty.ReLateParam:break;
                case ty.RePlaceholder:case ty.ReVar:
${notes(20,"bug","!")}                    return bug("unexpected region kind in opaque type: "+r.debug());
            }
${lookup("r","Lifetime",0,"region",12)}
            if(self.do_not_error)return self.tcx.lifetimes.re_static;
            let guar=self.tcx.dcx().struct_span_err(self.span,${JSON.stringify(error)})
                .with_span_label(self.span,${message(a.lifetime[0],"r")})
                .emit_err();
            return ty.Region.new_error(self.cx(),guar)
        }finally{exit()}
    }
${notes(4,"fn","fold_ty")}    fold_ty(ty:Ty):Ty{
        let self=this
        let kind=ty.kind();
        switch(kind.tag){
${constructors.map(({variant,method})=>emit`${notes(12,"ty","::",variant)}            case Tag.${variant}:{
                let {def_id,args}=kind;
                args=self.@closure(def_id,args);
                return Ty.${method}(self.tcx,def_id,args)
            }`).join("\n")}
${notes(12,"ty","::","Param")}            case Tag.Param:{
${lookup("ty","Type",1,"type",16)}
                debug("?param, ?self.map")?.({param:kind.param,map:self.map});
                let guar=self.tcx.dcx().struct_span_err(self.span,${message(a.param[0],"ty")}).emit_err();
                return Ty.new_error(self.tcx,guar)
            }
            default:return ty.super_fold_with(self)
        }
    }
${notes(4,"fn","fold_const")}    fold_const(ct:ty.Const):ty.Const{
        let self=this
        trace("checking const {:?}")?.(ct);
${notes(8,"match","ct")}        switch(ct.kind().tag){
            case ty.ConstKind.Param:{
${lookup("ct","Const",2,"const",16)}
                let guar=self.tcx.dcx().emit_err(@diag(ct.to_string(),self.span));
                return ty.Const.new_error(self.tcx,guar)
            }
            default:return ct
        }
    }
}`+"\n"+notes(0);
}
