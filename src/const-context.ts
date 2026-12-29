import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {readDirective,type Directives} from "./use";
import {contextInputs} from "./const-context-inputs";

// A const checking context with a field and an inherent method of the
// same name. Keep receiver calls intact and move the stored value to _.
export function constContext(tokens:Row,get:()=>RecordIndex){
  if(!["hir_body_const_context","staged_api","lookup_const_stability","as_closure"].every(t=>tokens.includes(t)))return;
  const {a,d,notes,emit,modules}=visitorSource(tokens,row=>{
    const modules:Directives={uses:[],modules:[]};
    let i=0;
    while(i<row.length){
      const end=readDirective(row,i,modules);
      if(end<=i)break;
      i=end;
    }
    return {modules,a:read(row.slice(i),`
pub struct @ConstCx<'mir, 'tcx> {
    pub body: &'mir mir::Body<'tcx>,
    pub tcx: TyCtxt<'tcx>,
    pub typing_env: ty::TypingEnv<'tcx>,
    pub const_kind: Option<hir::ConstContext>,
}
impl<'mir, 'tcx> @ConstCx<'mir, 'tcx> {
    pub fn new(tcx: TyCtxt<'tcx>, body: &'mir mir::Body<'tcx>) -> Self {
        let typing_env = body.typing_env(tcx);
        let const_kind = tcx.hir_body_const_context(body.source.def_id().expect_local());
        @ConstCx { body, tcx, typing_env, const_kind }
    }
    pub(crate) fn dcx(&self) -> DiagCtxtHandle<'tcx> {
        self.tcx.dcx()
    }
    pub fn def_id(&self) -> LocalDefId {
        self.body.source.def_id().expect_local()
    }
    pub fn const_kind(&self) -> hir::ConstContext {
        self.const_kind.expect("\`const_kind\` must not be called on a non-const fn")
    }
    pub fn @enforce_recursive_const_stability(&self) -> bool {
        self.const_kind == Some(hir::ConstContext::ConstFn)
            && (self.tcx.features().staged_api()
                || self.tcx.sess.opts.unstable_opts.force_unstable_if_unmarked)
            && @is_fn_or_trait_safe_to_expose_on_stable(self.tcx, self.def_id().to_def_id())
    }
    fn is_async(&self) -> bool {
        self.tcx.asyncness(self.def_id()).is_async()
    }
    pub fn fn_sig(&self) -> PolyFnSig<'tcx> {
        let @did = self.def_id().to_def_id();
        if self.tcx.is_closure_like(@did) {
            let ty = self.tcx.type_of(@did).instantiate_identity().skip_norm_wip();
            let ty::Closure(_, args) = ty.kind() else { bug!("type_of closure not ty::Closure") };
            args.as_closure().sig()
        } else {
            self.tcx.fn_sig(@did).instantiate_identity().skip_norm_wip()
        }
    }
}
pub fn @rustc_allow_const_fn_unstable(
    tcx: TyCtxt<'_>,
    def_id: LocalDefId,
    @feature_gate: Symbol,
) -> bool {
    find_attr!(tcx, def_id, RustcAllowConstFnUnstable(@syms, _) if @syms.contains(&@feature_gate))
}
pub fn @is_fn_or_trait_safe_to_expose_on_stable(tcx: TyCtxt<'_>, def_id: DefId) -> bool {
    if let Some(@trait_id) = tcx.trait_of_assoc(def_id)
        && tcx.is_const_trait(@trait_id)
    {
        return @is_fn_or_trait_safe_to_expose_on_stable(tcx, @trait_id);
    }
    match tcx.lookup_const_stability(def_id) {
        None => {
            def_id.is_local() && tcx.features().staged_api()
        }
        Some(@stab) => {
            @stab.is_const_stable()
                || @stab.const_stable_indirect
                || tcx.intrinsic(def_id).is_some_and(|i| i.const_stable_indirect)
        }
    }
}
`)};
  });
  const {api,qualif,trait}=contextInputs(get(),a,d,modules);
  return emit`import {find_data_attr,RustcAllowConstFnUnstable,DiagCtxtHandle,hir,DefId,LocalDefId,mir,ty,PolyFnSig,TyCtxt,Symbol,bug,expect,Option,bool} from "${api}";
export type {${trait}} from "${qualif}";

${notes(0,"pub","struct")}export class @ConstCx<mir,tcx>{
    constructor(
        readonly body:mir.Body<tcx>,
        readonly tcx:TyCtxt<tcx>,
        readonly typing_env:ty.TypingEnv<tcx>,
        readonly const_kind_:Option<hir.ConstContext>,
    ){}
    static new<mir,tcx>(tcx:TyCtxt<tcx>,body:mir.Body<tcx>):@ConstCx<mir,tcx>{
        let typing_env=body.typing_env(tcx);
        let const_kind=tcx.hir_body_const_context(body.source.def_id().expect_local());
        return new @ConstCx(body,tcx,typing_env,const_kind);
    }
    dcx():DiagCtxtHandle<tcx>{
        return this.tcx.dcx();
    }
    def_id():LocalDefId{
        return this.body.source.def_id().expect_local();
    }
${notes(4,"fn","const_kind")}    const_kind():hir.ConstContext{
        return expect(this.const_kind_,"\`const_kind\` must not be called on a non-const fn");
    }
    @enforce_recursive_const_stability():bool{
${notes(8,"self",".","const_kind","==")}        return this.const_kind_===hir.ConstContext.ConstFn
            &&(this.tcx.features().staged_api()
                ||this.tcx.sess.opts.unstable_opts.force_unstable_if_unmarked)
            &&@is_fn_or_trait_safe_to_expose_on_stable(this.tcx,this.def_id().to_def_id());
    }
    private is_async():bool{
        return this.tcx.asyncness(this.def_id()).is_async();
    }
    fn_sig():PolyFnSig<tcx>{
        let @did=this.def_id().to_def_id();
        if(this.tcx.is_closure_like(@did)){
            let ty=this.tcx.type_of(@did).instantiate_identity().skip_norm_wip();
            let kind=ty.kind();
            if(kind.tag!=="Closure")return bug("type_of closure not ty::Closure");
            return kind.args.as_closure().sig();
        }else{
            return this.tcx.fn_sig(@did).instantiate_identity().skip_norm_wip();
        }
    }
}
export function @rustc_allow_const_fn_unstable<tcx>(
    tcx:TyCtxt<tcx>,
    def_id:LocalDefId,
    @feature_gate:Symbol,
):bool{
    return find_data_attr(tcx,def_id,attr=>attr.tag===RustcAllowConstFnUnstable&&"v0" in attr&&attr.v0.as_slice().includes(@feature_gate));
}
${notes(0,"pub","fn","is_fn_or_trait_safe_to_expose_on_stable")}export function @is_fn_or_trait_safe_to_expose_on_stable<tcx>(tcx:TyCtxt<tcx>,def_id:DefId):bool{
${notes(4,"if","let","Some")}    let @trait_id=tcx.trait_of_assoc(def_id);
    if(@trait_id!==null&&tcx.is_const_trait(@trait_id)){
        return @is_fn_or_trait_safe_to_expose_on_stable(tcx,@trait_id);
    }
    let @stab=tcx.lookup_const_stability(def_id);
    if(@stab===null){
${notes(8,"def_id",".","is_local")}        return def_id.is_local()&&tcx.features().staged_api();
    }
${notes(4,"stab",".","is_const_stable")}    return @stab.is_const_stable()
        ||@stab.const_stable_indirect
        ||tcx.intrinsic(def_id)?.const_stable_indirect===true;
}
`+notes(0);
}
