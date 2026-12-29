import {basename} from "node:path";
import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {freshInputs} from "./fresh-inputs";
import type {Row} from "./item-syntax";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

const ordinary="ty::ConstKind::Param(_)|ty::ConstKind::Value(_)|ty::ConstKind::Alias(..)|ty::ConstKind::Expr(..)|ty::ConstKind::Error(_)";
const erased="ty::ReEarlyParam(..)|ty::ReLateParam(_)|ty::ReVar(_)|ty::RePlaceholder(..)|ty::ReStatic|ty::ReErased";
function cases(pattern:string,owner:string){
  return pattern.split("|").map(m=>"case "+owner+"."+m.split("::").at(-1)!.split("(")[0]+":").join("");
}

function grammar(t:Row){
  const debug=t.includes("debug_assertions")?'#[cfg(debug_assertions)] ty::Placeholder(..)|ty::Bound(..)=>bug!("unexpected type {:?}",t),':
    t.includes('"unexpected type {:?}"')?'ty::Placeholder(..)|ty::Bound(..)=>bug!("unexpected type {:?}",t),':"";
  const factory=(key:string,out:string,input:string,fn:string,v:string,expr:string)=>`
    fn @by_${key}<F>(&mut self,input:${input},${fn}:F)->${out}
    where F:FnOnce(u32)->${key==="ty"?out:input}, {
        match self.@${key==="ty"?"types":"consts"}.entry(input) {
            Entry::Occupied(entry)=>*entry.get(),
            Entry::Vacant(entry)=>{
                let index=self.@${key==="ty"?"type":"const"}_count;
                self.@${key==="ty"?"type":"const"}_count+=1;
                let ${v}=${expr};
                entry.insert(${v});
                ${v}
            }
        }
    }`;
  const numeric=(kind:string,variant:string,key:string,other:string)=>`
    ty::${kind}Var(v)=>{
        let mut inner=self.infcx.inner.borrow_mut();
        let value=inner.${key}_unification_table().probe_value(v);
        match value{
            ty::${kind}VarValue::${variant}(ty)=>Ty::new_${key}(self.infcx.tcx,ty),
            ${other}
            ty::${kind}VarValue::Unknown=>{
                let input=ty::${kind}Var(inner.${key}_unification_table().find(v));
                self.@by_ty(input,|n|Ty::new_fresh_${key}(self.infcx.tcx,n))
            }
        }
    }`;
  return {a:read(t,`pub struct @Folder<'@a, '@lt> {
    infcx: &'@a InferCtxt<'@lt>,
    @type_count: u32,
    @const_count: u32,
    @types: FxHashMap<ty::InferTy, Ty<'@lt>>,
    @consts: FxHashMap<ty::InferConst, ty::Const<'@lt>>,
}
impl<'@a, '@lt> @Folder<'@a, '@lt> {
    pub fn new(infcx: &'@a InferCtxt<'@lt>) -> @Folder<'@a, '@lt> {
        @Folder {
            infcx,
            @type_count: 0,
            @const_count: 0,
            @types: Default::default(),
            @consts: Default::default(),
        }
    }
    ${factory("ty","Ty<'@lt>","ty::InferTy","mk_fresh","t","mk_fresh(index)")}
    ${factory("const","ty::Const<'@lt>","ty::InferConst","freshener","ct","ty::Const::new_infer(self.infcx.tcx,freshener(index))")}
}
impl<'@a, '@lt> TypeFolder<TyCtxt<'@lt>> for @Folder<'@a, '@lt> {
    fn cx(&self) -> TyCtxt<'@lt> {
        self.infcx.tcx
    }
    fn fold_region(&mut self, r: ty::Region<'@lt>) -> ty::Region<'@lt> {
        match r.kind() {
            ty::ReBound(..) => r,
            ty::ReError(_) => r,
            ${erased} => self.cx().lifetimes.re_erased,
        }
    }
    #[inline]
    fn fold_ty(&mut self, t: Ty<'@lt>) -> Ty<'@lt> {
        if !t.has_infer() && !t.has_erasable_regions() {
            t
        } else {
            match t.kind() {
                ty::Infer(v) => self.@infer(v),
                ${debug}
                _ => t.super_fold_with(self),
            }
        }
    }
    fn fold_const(&mut self, ct: ty::Const<'@lt>) -> ty::Const<'@lt> {
        match ct.kind() {
            ty::ConstKind::Infer(ty::InferConst::Var(v)) => {
                let mut inner = self.infcx.inner.borrow_mut();
                match inner.const_unification_table().probe_value(v).known() {
                    Some(const_) => {
                        drop(inner);
                        const_.fold_with(self)
                    }
                    None => {
                        let input =
                            ty::InferConst::Var(inner.const_unification_table().find(v).vid);
                        self.@by_const(input, ty::InferConst::Fresh)
                    }
                }
            }
            ty::ConstKind::Infer(ty::InferConst::Fresh(_)) => {
                bug!("trying to freshen already-freshened const {ct:?}");
            }
            ty::ConstKind::Bound(..) | ty::ConstKind::Placeholder(_) => {
                bug!("unexpected const {ct:?}")
            }
            ${ordinary} => ct.super_fold_with(self),
        }
    }
}
impl<'@a, '@lt> @Folder<'@a, '@lt> {
    #[inline(never)]
    fn @infer(&mut self, ty: ty::InferTy) -> Ty<'@lt> {
        match ty {
            ty::TyVar(v) => {
                let mut inner = self.infcx.inner.borrow_mut();
                match inner.type_variables().probe(v).known() {
                    Some(ty) => {
                        drop(inner);
                        ty.fold_with(self)
                    }
                    None => {
                        let input = ty::TyVar(inner.type_variables().root_var(v));
                        self.@by_ty(input, |n| Ty::new_fresh(self.infcx.tcx, n))
                    }
                }
            }
            ${numeric("Int","IntType","int","ty::IntVarValue::UintType(ty)=>Ty::new_uint(self.infcx.tcx,ty),")}
            ${numeric("Float","Known","float","")}
            ty::FreshTy(_) | ty::FreshIntTy(_) | ty::FreshFloatTy(_) => {
                bug!("trying to freshen already-freshened type {ty:?}");
            }
        }
    }
}`),hasDebug:!!debug};
}

export function freshFolders(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["InferConst","TypeFolder","IntVarValue","FloatVarValue","FxHashMap","borrow_mut"].every(k=>tokens.includes(k)))return;
  const {a,emit,d,notes,hasDebug}=visitorSource(tokens,grammar);
  const checked=resolve.cfg?.has("debug_assertions")??true;
  if(checked&&!hasDebug)throw SyntaxError("missing debug assertion arm");
  distinct([a.Folder[0],...d.uses.map(u=>u.local),"Default","drop","Debug"]);
  distinct([a.by_const[0],a.by_ty[0],a.infer[0],a.type_count[0],a.const_count[0],a.types[0],a.consts[0],
    "infcx","cx","fold_ty","fold_const","fold_region","constructor"]);
  const ctx=resolve.recordIndex();
  freshInputs(ctx,d);
  const plus=checked?"u32(index+1)":"(index+1)>>>0";
  const emitNumber=(kind:string,key:string,variant:string,other:string)=>emit`            case ty.V.${kind}Var:{
                using inner=self.infcx.inner.borrow_mut();
                let value=inner.${key}_unification_table().probe_value(v)
                switch(value.tag){
                    case ty.${kind}VarValue.${variant}:return Ty.new_${key}(self.infcx.tcx,value.ty)
${other}
                    case ty.${kind}VarValue.Unknown:{
                        let input=ty.${kind}Var(inner.${key}_unification_table().find(v))
                        return self.@by_ty(input,{${key[0]}:n=>Ty.new_fresh_${key}(self.infcx.tcx,n)})
                    }
                }
            }`;
  return emit`${notes(0,"use")}import {Entry,FxHashMap,ty,Ty,TyCtxt,TypeFoldable,TypeFolder,TypeSuperFoldable,TypeVisitableExt,bug,InferCtxt,u32,drop,Default,Debug,FnOnce} from "./${basename(ctx.scope.file,".rs")}.inputs"
export class @Folder extends TypeFolder<TyCtxt>{
    private constructor(){super()}
    infcx!:InferCtxt
    @type_count!:u32
    @const_count!:u32
    @types!:FxHashMap<ty.InferTy,Ty>
    @consts!:FxHashMap<ty.InferConst,ty.Const>
    static new(infcx:InferCtxt):@Folder{
        return Object.assign(new @Folder,{
            infcx,
            @type_count:0,
            @const_count:0,
            @types:Default.default(),
            @consts:Default.default(),
        })
    }
    @by_ty(input:ty.InferTy,mk_fresh:FnOnce<Ty>):Ty{
        let self=this
        let entry=self.@types.entry(input)
        if(entry.tag===Entry.Occupied)return entry.get()
        let index=self.@type_count;
        self.@type_count=${plus};
        let t=FnOnce(mk_fresh,index);
        entry.insert(t);
        return t
    }
    @by_const(input:ty.InferConst,freshener:(n:u32)=>ty.InferConst):ty.Const{
        let self=this
        let entry=self.@consts.entry(input)
        if(entry.tag===Entry.Occupied)return entry.get()
        let index=self.@const_count;
        self.@const_count=${plus};
        let ct=ty.Const.new_infer(self.infcx.tcx,freshener(index));
        entry.insert(ct);
        return ct
    }
    cx():TyCtxt{return this.infcx.tcx}
    fold_region(r:ty.Region):ty.Region{
        let self=this
        switch(r.kind().tag){
${notes(12,"ty","::","ReBound")}            case ty.ReBound:return r
${notes(12,"ty","::","ReError")}            case ty.ReError:return r
            ${cases(erased,"ty")}return self.cx().lifetimes.re_erased
        }
    }
${notes(4,"fn","fold_ty")}    fold_ty(t:Ty):Ty{
        let self=this
        if (!t.has_infer()&&!t.has_erasable_regions()){
            return t
        }else{
            let k=t.kind()
            switch(k.tag){
                case ty.Infer:return self.@infer(k.value)
${notes(16,"_","=>","t")}${checked?'                case ty.Placeholder:case ty.Bound:return bug("unexpected type "+t.debug())':""}
                default:return t.super_fold_with(self)
            }
        }
    }
${notes(4,"fn","fold_const")}    fold_const(ct:ty.Const):ty.Const{
        let self=this
        let k=ct.kind()
        switch(k.tag){
            case ty.ConstKind.Infer:{
                if(k.value.tag===ty.ConstVar){
                    let v=k.value.vid
                    using inner=self.infcx.inner.borrow_mut();
                    let const_=inner.const_unification_table().probe_value(v).known()
                    if(const_){
                        drop(inner);
                        return const_.fold_with(self)
                    }else{
                        let input=ty.InferConst.Var(inner.const_unification_table().find(v).vid);
                        return self.@by_const(input,ty.InferConst.Fresh)
                    }
                }
                return bug("trying to freshen already-freshened const "+ct.debug())
            }
            case ty.ConstKind.Bound:case ty.ConstKind.Placeholder:
            return bug("unexpected const "+ct.debug())
            ${cases(ordinary,"ty.ConstKind")}return ct.super_fold_with(self)
        }
    }
${notes(4,"fn","infer")}    @infer(input:ty.InferTy&Debug):Ty{
        let self=this
        let v=input.vid
        switch(input.tag){
            case ty.V.TyVar:{
                using inner=self.infcx.inner.borrow_mut();
                let ty_=inner.type_variables().probe(v).known()
                if(ty_){
                    drop(inner)
                    return ty_.fold_with(self)
                }else{
                    let input=ty.TyVar(inner.type_variables().root_var(v))
                    return self.@by_ty(input,{t:n=>Ty.new_fresh(self.infcx.tcx,n)})
                }
            }
${emitNumber("Int","int","IntType","                    case ty.IntVarValue.UintType:return Ty.new_uint(self.infcx.tcx,value.ty)")}
${emitNumber("Float","float","Known","")}
            case ty.FreshTy:case ty.FreshIntTy:case ty.FreshFloatTy:
            return bug("trying to freshen already-freshened type "+input.debug())
        }
    }
}
`+notes(0);
}
