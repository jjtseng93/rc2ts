import {inside,read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {relationInputs} from "./alias-relations-api";
import type {Row} from "./item-syntax";
import {arms} from "./query-patterns";
import {stringToken} from "./record-code";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

// A payload-free selection still has to be total. Allow alternatives
// to move between arms, but never discard a variant, guard or binding.
function selection(names:Set<string>){
  return (cases:Row,str:boolean)=>{
    const pending=new Set(names),lines=["    switch(self.tag){"];
    for(const {patterns,body} of arms(inside(cases))){
      for(const p of patterns){
        const key=read(p,"AliasTermKind::@k{..}").k[0];
        need(pending.delete(key),"undeclared or duplicated kind "+key);
        lines.push("        case AliasTermKind."+key+":");
      }
      const value=str?JSON.stringify(stringToken(body[0])):body[0];
      need(body.length===1&&value&&(str||["true","false"].includes(value)),"alias selector result");
      lines[lines.length-1]+="return "+value;
    }
    need(!pending.size,"incomplete alias selector");
    return lines.join("\n")+"\n    }";
  };
}

function grammar(t:Row){
  return {a:read(t,`#[derive_where(Clone, Copy, PartialEq, Debug; I: Interner)]
#[derive(GenericTypeVisitable)]
#[derive(Decodable_NoContext, Encodable_NoContext, StableHash_NoContext)]
pub enum TermKind<I: Interner> {
    Ty(I::Ty),
    Const(Const<I>),
}
impl<I: Interner> Eq for TermKind<I> {}
#[derive_where(Clone, Copy, PartialEq, Eq, Hash, Debug; I: Interner)]
#[derive(TypeVisitable_Generic, TypeFoldable_Generic, Lift_Generic, GenericTypeVisitable)]
#[derive(Encodable_NoContext, Decodable_NoContext, StableHash_NoContext)]
pub enum AliasTermKind<I: Interner> {
    @ProjectionTy { def_id: I::TraitAssocTyId },
    @InherentTy { def_id: I::InherentAssocTyId },
    @OpaqueTy { def_id: I::OpaqueTyId },
    @FreeTy { def_id: I::FreeTyAliasId },
    @AnonConst { def_id: I::AnonConstId },
    @ProjectionConst { def_id: I::TraitAssocConstId },
    @FreeConst { def_id: I::FreeConstAliasId },
    @InherentConstSelf { def_id: I::InherentAssocConstId },
    @InherentConstImpl { def_id: I::InherentAssocConstId },
}
impl<I: Interner> AliasTermKind<I> {
    pub fn @descr(self) -> &'static str {
        match self @@cases0
    }
    pub fn @is_type(self) -> bool {
        match self @@cases1
    }
    pub fn @is_trait_projection(self) -> bool {
        match self @@cases2
    }
}
impl<I: Interner> From<ty::AliasTyKind<I>> for AliasTermKind<I> {
    fn from(value: ty::AliasTyKind<I>) -> Self {
        match value {
            ty::Projection { def_id } => AliasTermKind::@ProjectionTy { def_id },
            ty::Opaque { def_id } => AliasTermKind::@OpaqueTy { def_id },
            ty::Free { def_id } => AliasTermKind::@FreeTy { def_id },
            ty::Inherent { def_id } => AliasTermKind::@InherentTy { def_id },
        }
    }
}
impl<I: Interner> From<ty::AliasConstKind<I>> for AliasTermKind<I> {
    fn from(value: ty::AliasConstKind<I>) -> Self {
        match value {
            ty::AliasConstKind::Projection { def_id } => AliasTermKind::@ProjectionConst { def_id },
            ty::AliasConstKind::InherentSelf { def_id } => {
                AliasTermKind::@InherentConstSelf { def_id }
            }
            ty::AliasConstKind::InherentImpl { def_id } => {
                AliasTermKind::@InherentConstImpl { def_id }
            }
            ty::AliasConstKind::Free { def_id } => AliasTermKind::@FreeConst { def_id },
            ty::AliasConstKind::Anon { def_id } => AliasTermKind::@AnonConst { def_id },
        }
    }
}
impl<I: Interner> AliasTerm<I> {
    pub fn new_from_args(
        interner: I,
        kind: AliasTermKind<I>,
        args: I::GenericArgs,
    ) -> AliasTerm<I> {
        if cfg!(debug_assertions) {
            interner.debug_assert_alias_term_args_compatible(kind, args);
        }
        AliasTerm { kind, args, _use_alias_new_instead: () }
    }
    pub fn new(
        interner: I,
        kind: AliasTermKind<I>,
        args: impl IntoIterator<Item: Into<I::GenericArg>>,
    ) -> AliasTerm<I> {
        let args = interner.mk_args_from_iter(args.into_iter().map(Into::into));
        Self::new_from_args(interner, kind, args)
    }
    pub fn @expect_ty(self) -> ty::AliasTy<I> {
        let kind = match self.kind {
            AliasTermKind::@ProjectionTy { def_id } => ty::AliasTyKind::Projection { def_id },
            AliasTermKind::@InherentTy { def_id } => ty::AliasTyKind::Inherent { def_id },
            AliasTermKind::@OpaqueTy { def_id } => ty::AliasTyKind::Opaque { def_id },
            AliasTermKind::@FreeTy { def_id } => ty::AliasTyKind::Free { def_id },
            kind @@binder (AliasTermKind::@InherentConstSelf { .. }
            | AliasTermKind::@InherentConstImpl { .. }
            | AliasTermKind::@FreeConst { .. }
            | AliasTermKind::@AnonConst { .. }
            | AliasTermKind::@ProjectionConst { .. }) => {
                panic!("Cannot turn \`{}\` into \`AliasTy\`", kind.@descr())
            }
        };
        ty::AliasTy { kind, args: self.args, _use_alias_new_instead: () }
    }
    pub fn @expect_ct(self) -> ty::AliasConst<I> {
        let kind = match self.kind {
            AliasTermKind::@InherentConstSelf { def_id } => {
                ty::AliasConstKind::InherentSelf { def_id }
            }
            AliasTermKind::@InherentConstImpl { def_id } => {
                ty::AliasConstKind::InherentImpl { def_id }
            }
            AliasTermKind::@FreeConst { def_id } => ty::AliasConstKind::Free { def_id },
            AliasTermKind::@AnonConst { def_id } => ty::AliasConstKind::Anon { def_id },
            AliasTermKind::@ProjectionConst { def_id } => ty::AliasConstKind::Projection { def_id },
            kind @@binder (AliasTermKind::@ProjectionTy { .. }
            | AliasTermKind::@InherentTy { .. }
            | AliasTermKind::@OpaqueTy { .. }
            | AliasTermKind::@FreeTy { .. }) => {
                panic!("Cannot turn \`{}\` into \`AliasConst\`", kind.@descr())
            }
        };
        ty::AliasConst { kind, args: self.args, _use_alias_new_instead: () }
    }
    pub fn @to_term(self, interner: I, is_rigid: ty::IsRigid) -> I::Term {
        let @alias_ty = |kind| {
            Ty::new_alias(interner, is_rigid, ty::AliasTy::new_from_args(interner, kind, self.args))
                .into()
        };
        let @alias_const = |kind| {
            Const::new_alias(interner, is_rigid, ty::AliasConst::new(interner, kind, self.args))
                .into()
        };
        match self.kind {
            AliasTermKind::@FreeConst { def_id } => @alias_const(ty::AliasConstKind::Free { def_id }),
            AliasTermKind::@InherentConstSelf { def_id } => {
                @alias_const(ty::AliasConstKind::InherentSelf { def_id })
            }
            AliasTermKind::@InherentConstImpl { def_id } => {
                @alias_const(ty::AliasConstKind::InherentImpl { def_id })
            }
            AliasTermKind::@AnonConst { def_id } => @alias_const(ty::AliasConstKind::Anon { def_id }),
            AliasTermKind::@ProjectionConst { def_id } => {
                @alias_const(ty::AliasConstKind::Projection { def_id })
            }
            AliasTermKind::@ProjectionTy { def_id } => @alias_ty(ty::Projection { def_id }),
            AliasTermKind::@InherentTy { def_id } => @alias_ty(ty::Inherent { def_id }),
            AliasTermKind::@OpaqueTy { def_id } => @alias_ty(ty::Opaque { def_id }),
            AliasTermKind::@FreeTy { def_id } => @alias_ty(ty::Free { def_id }),
        }
    }
    pub fn @with_args(self, interner: I, args: I::GenericArgs) -> Self {
        Self::new_from_args(interner, self.kind, args)
    }
    pub fn @expect_projection_ty_def_id(self) -> I::TraitAssocTyId {
        match self.kind {
            AliasTermKind::@ProjectionTy { def_id } => def_id,
            kind => panic!("expected projection ty, found {kind:?}"),
        }
    }
    pub fn @expect_opaque_ty_def_id(self) -> I::OpaqueTyId {
        match self.kind {
            AliasTermKind::@OpaqueTy { def_id } => def_id,
            kind => panic!("expected opaque ty, found {kind:?}"),
        }
    }
}
impl<I: Interner> AliasTerm<I> {
    fn @debug_assert_has_self(self) {
        debug_assert_matches!(
            self.kind,
            AliasTermKind::@ProjectionTy { .. }
                | AliasTermKind::@ProjectionConst { .. }
                | AliasTermKind::@InherentTy { .. }
                | AliasTermKind::@InherentConstSelf { .. },
            "AliasTerm::self_ty is only valid on projection and inherent aliases"
        );
    }
    pub fn @self_ty(self) -> I::Ty {
        self.@debug_assert_has_self();
        self.args.type_at(0)
    }
    pub fn @with_replaced_self_ty(self, interner: I, @self_ty: I::Ty) -> Self {
        self.@debug_assert_has_self();
        AliasTerm::new(
            interner,
            self.kind,
            [@self_ty.into()].into_iter().chain(self.args.iter().skip(1)),
        )
    }
    pub fn @expect_projection_def_id(self) -> I::TraitAssocTermId {
        match self.kind {
            AliasTermKind::@ProjectionTy { def_id } => def_id.into(),
            AliasTermKind::@ProjectionConst { def_id } => def_id.into(),
            kind => panic!("expected projection alias, found {kind:?}"),
        }
    }
    pub fn @trait_def_id(self, interner: I) -> I::TraitId {
        interner.projection_parent(self.@expect_projection_def_id())
    }
    pub fn @trait_ref_and_own_args<'a>(
        &'a self,
        interner: I,
    ) -> (ty::TraitRef<I>, I::GenericArgsSlice<'a>)
    where
        I: 'a,
    {
        interner.trait_ref_and_own_args_for_alias(self.@expect_projection_def_id(), &self.args)
    }
    pub fn @trait_ref(self, interner: I) -> ty::TraitRef<I> {
        self.@trait_ref_and_own_args(interner).0
    }
    pub fn @own_args<'a>(&'a self, interner: I) -> I::GenericArgsSlice<'a> {
        self.@trait_ref_and_own_args(interner).1
    }
}
impl<I: Interner> AliasTerm<I> {
    pub fn @expect_inherent_def_id(self) -> I::InherentAssocTermId {
        match self.kind {
            AliasTermKind::@InherentTy { def_id } => def_id.into(),
            AliasTermKind::@InherentConstSelf { def_id } => def_id.into(),
            AliasTermKind::@InherentConstImpl { def_id } => def_id.into(),
            kind => panic!("expected inherent alias, found {kind:?}"),
        }
    }
    pub fn @rebase_inherent_args_onto_impl(
        self,
        impl_args: I::GenericArgs,
        interner: I,
    ) -> I::GenericArgs {
        debug_assert!(matches!(
            self.kind,
            AliasTermKind::@InherentTy { .. } | AliasTermKind::@InherentConstSelf { .. }
        ));
        interner.mk_args_from_iter(impl_args.iter().chain(self.args.iter().skip(1)))
    }
}
impl<I: Interner> AliasTerm<I> {
    pub fn @expect_free_def_id(self) -> I::FreeTermAliasId {
        match self.kind {
            AliasTermKind::@FreeTy { def_id } => def_id.into(),
            AliasTermKind::@FreeConst { def_id } => def_id.into(),
            kind => panic!("expected free alias, found {kind:?}"),
        }
    }
}
impl<I: Interner> From<ty::AliasTy<I>> for AliasTerm<I> {
    fn from(ty: ty::AliasTy<I>) -> Self {
        AliasTerm { args: ty.args, kind: AliasTermKind::from(ty.kind), _use_alias_new_instead: () }
    }
}
impl<I: Interner> From<ty::AliasConst<I>> for AliasTerm<I> {
    fn from(ty: ty::AliasConst<I>) -> Self {
        AliasTerm { args: ty.args, kind: AliasTermKind::from(ty.kind), _use_alias_new_instead: () }
    }
}`)};
}

export function aliasRelations(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["AliasTermKind","AliasTyKind","AliasConstKind","TermKind","debug_assert_matches","GenericTypeVisitable","IntoIterator","projection_parent"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit}=visitorSource(tokens,grammar),ctx=resolve.recordIndex();
  need(a.binder[0]==="@","expected pattern binder");
  distinct([...Object.keys(a).filter(k=>!k.startsWith("cases")&&k!=="binder").map(k=>a[k][0]),
    "prototype","then","AliasTerm","AliasTermKind","TermKind","Ty","ty","Const","I","Interner","def_id","kind","tag","fromTy","fromConst","new_from_args","constructor","interner","args","value","self","impl_args","is_rigid","debug_assert_matches","Into"]);
  const {inputs,api}=relationInputs(ctx,resolve,d);
  const names=new Set(["ProjectionTy","InherentTy","OpaqueTy","FreeTy","AnonConst","ProjectionConst","FreeConst","InherentConstSelf","InherentConstImpl"].map(k=>a[k][0]));
  const select=selection(names);
  return emit`${notes(0,"use")}import {debug_assert_matches,panic,ty,Const,Interner,Into,debug_assertions} from "${inputs}"
import {AliasKind,alias} from "${api}"
export const AliasTermKind={
${[...names].map(t=>"    "+t+":"+JSON.stringify(t)).join(",\n")}
} as const

${notes(0,"enum","TermKind")}export type TermKind<I extends Interner> =
${notes(4,"Ty","(")}    |{tag:"Ty",value:I["Ty"]}
${notes(4,"Const","(")}    |{tag:"Const",value:Const<I>}
${notes(0,"enum","AliasTermKind")}export type AliasTermKind<I extends Interner> = AliasKind<I,{
    @ProjectionTy:{def_id:I["TraitAssocTyId"]},
    @InherentTy:{def_id:I["InherentAssocTyId"]},
    @OpaqueTy:{def_id:I["OpaqueTyId"]},
    @FreeTy:{def_id:I["FreeTyAliasId"]},
    @AnonConst:{def_id:I["AnonConstId"]},
    @ProjectionConst:{def_id:I["TraitAssocConstId"]},
    @FreeConst:{def_id:I["FreeConstAliasId"]},
    @InherentConstSelf:{def_id:I["InherentAssocConstId"]},
    @InherentConstImpl:{def_id:I["InherentAssocConstId"]},
}>
${notes(0,"fn","descr")}export function @descr<I extends Interner>(self:AliasTermKind<I>):string{
${select(a.cases0,true)}
}
${notes(0,"fn","is_type")}export function @is_type<I extends Interner>(self:AliasTermKind<I>):boolean{
${select(a.cases1,false)}
}
${notes(0,"fn","is_trait_projection")}export function @is_trait_projection<I extends Interner>(self:AliasTermKind<I>):boolean{
${select(a.cases2,false)}
}
${notes(0,"fn","from")}export function fromTy<I extends Interner>(value:ty.AliasTyKind<I>):AliasTermKind<I>{
    const {tag,def_id}=value
    switch(tag){
        case ty.Projection:return alias<I>({tag:AliasTermKind.@ProjectionTy,def_id})
        case ty.Opaque:return alias<I>({tag:AliasTermKind.@OpaqueTy,def_id})
        case ty.Free:return alias<I>({tag:AliasTermKind.@FreeTy,def_id})
        case ty.Inherent:return alias<I>({tag:AliasTermKind.@InherentTy,def_id})
    }
}
${notes(0,"fn","from")}export function fromConst<I extends Interner>(value:ty.AliasConstKind<I>):AliasTermKind<I>{
    const {tag,def_id}=value
    switch(tag){
        case ty.AliasConstKind.Projection:return alias<I>({tag:AliasTermKind.@ProjectionConst,def_id})
        case ty.AliasConstKind.InherentSelf:return alias<I>({tag:AliasTermKind.@InherentConstSelf,def_id})
        case ty.AliasConstKind.InherentImpl:return alias<I>({tag:AliasTermKind.@InherentConstImpl,def_id})
        case ty.AliasConstKind.Free:return alias<I>({tag:AliasTermKind.@FreeConst,def_id})
        case ty.AliasConstKind.Anon:return alias<I>({tag:AliasTermKind.@AnonConst,def_id})
    }
}
${notes(0,"impl")}export class AliasTerm<I extends Interner> extends ty.AliasTerm<I>{
${notes(4,"fn","new_from_args")}    static new_from_args<I extends Interner>(
        interner:I,
        kind:AliasTermKind<I>,
        args:I["GenericArgs"],
    ):AliasTerm<I>{
        if(debug_assertions)interner.debug_assert_alias_term_args_compatible(kind,args)
        return new AliasTerm<I>({kind,args,_use_alias_new_instead:undefined})
    }
${notes(4,"fn","new")}    static new<I extends Interner>(interner:I,kind:AliasTermKind<I>,args:Iterable<Into<I["GenericArg"]>>):AliasTerm<I>{
        let values=interner.mk_args_from_iter(Into.map(args))
        return AliasTerm.new_from_args(interner,kind,values)
    }
${notes(4,"fn","expect_ty")}    @expect_ty():ty.AliasTy<I>{
        const self=this,{tag,def_id}=self.kind
        let kind:ty.AliasTyKind<I>
        switch(tag){
            case AliasTermKind.@ProjectionTy:kind={tag:ty.AliasTyKind.Projection,def_id};break
            case AliasTermKind.@InherentTy:kind={tag:ty.AliasTyKind.Inherent,def_id};break
            case AliasTermKind.@OpaqueTy:kind={tag:ty.AliasTyKind.Opaque,def_id};break
            case AliasTermKind.@FreeTy:kind={tag:ty.AliasTyKind.Free,def_id};break
            case AliasTermKind.@InherentConstSelf:
            case AliasTermKind.@InherentConstImpl:
            case AliasTermKind.@FreeConst:
            case AliasTermKind.@AnonConst:
            case AliasTermKind.@ProjectionConst:
                return panic("Cannot turn \`{}\` into \`AliasTy\`",@descr(self.kind))
        }
        return {kind,args:self.args,_use_alias_new_instead:undefined}
    }
${notes(4,"fn","expect_ct")}    @expect_ct():ty.AliasConst<I>{
        const self=this,{tag,def_id}=self.kind
        let kind:ty.AliasConstKind<I>
        switch(tag){
            case AliasTermKind.@InherentConstSelf:kind={tag:ty.AliasConstKind.InherentSelf,def_id};break
            case AliasTermKind.@InherentConstImpl:kind={tag:ty.AliasConstKind.InherentImpl,def_id};break
            case AliasTermKind.@FreeConst:kind={tag:ty.AliasConstKind.Free,def_id};break
            case AliasTermKind.@AnonConst:kind={tag:ty.AliasConstKind.Anon,def_id};break
            case AliasTermKind.@ProjectionConst:kind={tag:ty.AliasConstKind.Projection,def_id};break
            case AliasTermKind.@ProjectionTy:
            case AliasTermKind.@InherentTy:
            case AliasTermKind.@OpaqueTy:
            case AliasTermKind.@FreeTy:
                return panic("Cannot turn \`{}\` into \`AliasConst\`",@descr(self.kind))
        }
        return {kind,args:self.args,_use_alias_new_instead:undefined}
    }
${notes(4,"fn","to_term")}    @to_term(interner:I,is_rigid:ty.IsRigid):I["Term"]{
        const self=this,{tag,def_id}=self.kind
        const {Ty}=interner.types
        let @alias_ty=(kind:ty.AliasTyKind<I>)=>Ty.new_alias(interner,is_rigid,ty.AliasTy.new_from_args(interner,kind,self.args,fromTy)).into()
        let @alias_const=(kind:ty.AliasConstKind<I>)=>Const.new_alias(interner,is_rigid,ty.AliasConst.new(interner,kind,self.args,fromConst)).into()
        switch(tag){
            case AliasTermKind.@FreeConst:return @alias_const({tag:ty.AliasConstKind.Free,def_id})
            case AliasTermKind.@InherentConstSelf:return @alias_const({tag:ty.AliasConstKind.InherentSelf,def_id})
            case AliasTermKind.@InherentConstImpl:return @alias_const({tag:ty.AliasConstKind.InherentImpl,def_id})
            case AliasTermKind.@AnonConst:return @alias_const({tag:ty.AliasConstKind.Anon,def_id})
            case AliasTermKind.@ProjectionConst:return @alias_const({tag:ty.AliasConstKind.Projection,def_id})
            case AliasTermKind.@ProjectionTy:return @alias_ty({tag:ty.Projection,def_id})
            case AliasTermKind.@InherentTy:return @alias_ty({tag:ty.Inherent,def_id})
            case AliasTermKind.@OpaqueTy:return @alias_ty({tag:ty.Opaque,def_id})
            case AliasTermKind.@FreeTy:return @alias_ty({tag:ty.Free,def_id})
        }
    }
${notes(4,"fn","with_args")}    @with_args(interner:I,args:I["GenericArgs"]){return AliasTerm.new_from_args(interner,this.kind,args)}
${notes(4,"fn","expect_projection_ty_def_id")}    @expect_projection_ty_def_id():I["TraitAssocTyId"]{
        switch(this.kind.tag){
            case AliasTermKind.@ProjectionTy:return this.kind.def_id
            default:return panic("expected projection ty, found {kind:?}",this.kind)
        }
    }
${notes(4,"fn","expect_opaque_ty_def_id")}    @expect_opaque_ty_def_id():I["OpaqueTyId"]{
        switch(this.kind.tag){
            case AliasTermKind.@OpaqueTy:return this.kind.def_id
            default:return panic("expected opaque ty, found {kind:?}",this.kind)
        }
    }
${notes(4,"fn","debug_assert_has_self")}    @debug_assert_has_self(){
        debug_assert_matches(this.kind,[AliasTermKind.@ProjectionTy,AliasTermKind.@ProjectionConst,AliasTermKind.@InherentTy,AliasTermKind.@InherentConstSelf],
            "AliasTerm::self_ty is only valid on projection and inherent aliases")
    }
${notes(4,"fn","self_ty")}    @self_ty():I["Ty"]{
        this.@debug_assert_has_self()
        return this.args.type_at(0)
    }
${notes(4,"fn","with_replaced_self_ty")}    @with_replaced_self_ty(interner:I,@self_ty:I["Ty"]){
        this.@debug_assert_has_self()
        return AliasTerm.new(interner,this.kind,Into.chain([@self_ty.into_arg()],this.args.iter().skip(1)))
    }
${notes(4,"fn","expect_projection_def_id")}    @expect_projection_def_id():I["TraitAssocTermId"]{
        switch(this.kind.tag){
            case AliasTermKind.@ProjectionTy:return this.kind.def_id.into()
            case AliasTermKind.@ProjectionConst:return this.kind.def_id.into()
            default:return panic("expected projection alias, found {kind:?}",this.kind)
        }
    }
${notes(4,"fn","trait_def_id")}    @trait_def_id(interner:I):I["TraitId"]{
        return interner.projection_parent(this.@expect_projection_def_id())
    }
${notes(4,"fn","trait_ref_and_own_args")}    @trait_ref_and_own_args(interner:I):[ty.TraitRef<I>,I["GenericArgsSlice"]]{
        return interner.trait_ref_and_own_args_for_alias(this.@expect_projection_def_id(),this.args)
    }
${notes(4,"fn","trait_ref")}    @trait_ref(interner:I):ty.TraitRef<I>{
        return this.@trait_ref_and_own_args(interner)[0]
    }
${notes(4,"fn","own_args")}    @own_args(interner:I):I["GenericArgsSlice"]{
        return this.@trait_ref_and_own_args(interner)[1]
    }
${notes(4,"fn","expect_inherent_def_id")}    @expect_inherent_def_id():I["InherentAssocTermId"]{
        switch(this.kind.tag){
            case AliasTermKind.@InherentTy:return this.kind.def_id.into()
            case AliasTermKind.@InherentConstSelf:return this.kind.def_id.into()
            case AliasTermKind.@InherentConstImpl:return this.kind.def_id.into()
            default:return panic("expected inherent alias, found {kind:?}",this.kind)
        }
    }
${notes(4,"fn","rebase_inherent_args_onto_impl")}    @rebase_inherent_args_onto_impl(impl_args:I["GenericArgs"],interner:I):I["GenericArgs"]{
        debug_assert_matches(this.kind,[AliasTermKind.@InherentTy,AliasTermKind.@InherentConstSelf])
        return interner.mk_args_from_iter(impl_args.iter().chain(this.args.iter().skip(1)))
    }
${notes(4,"fn","expect_free_def_id")}    @expect_free_def_id():I["FreeTermAliasId"]{
        switch(this.kind.tag){
            case AliasTermKind.@FreeTy:return this.kind.def_id.into()
            case AliasTermKind.@FreeConst:return this.kind.def_id.into()
            default:return panic("expected free alias, found {kind:?}",this.kind)
        }
    }
${notes(4,"fn","from")}    static fromTy<I extends Interner>(ty:ty.AliasTy<I>):AliasTerm<I>{
        return new AliasTerm<I>({args:ty.args,kind:fromTy(ty.kind),_use_alias_new_instead:undefined})
    }
${notes(4,"fn","from")}    static fromConst<I extends Interner>(ty:ty.AliasConst<I>):AliasTerm<I>{
        return new AliasTerm<I>({args:ty.args,kind:fromConst(ty.kind),_use_alias_new_instead:undefined})
    }
}
${notes(0)}`;
}
