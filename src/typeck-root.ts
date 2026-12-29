import {basename} from "node:path";
import {bodyResults,bodyMode} from "./body-results";
import {FieldTypes,recordInit,BorrowSlots} from "./default-fields";
import {visitorSource} from "./visitor-source";
import {read,print} from "./choice-head";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import {find} from "./query-contract";
import {engineInputs} from "./bound-engine";
import {need} from "./traversal-model";
import {signature} from "./lint-handler";
import {definition,distinct} from "./expansion-bridge";
import {contextInputs} from "./typeck-context";

const imports=[
    "std::cell::Cell","std::cell::RefCell","std::ops::Deref",
    "rustc_hir::def_id::LocalDefId","rustc_hir","rustc_hir::HirId","rustc_hir::HirIdMap",
    ...["InferCtxt","InferOk","OpaqueTypeStorageEntries","TyCtxtInferExt"].map(n=>"rustc_infer::infer::"+n),
    "rustc_middle::ty",...["Ty","TyCtxt","TyVid","TypeVisitableExt","TypingMode"].map(n=>"rustc_middle::ty::"+n),
    "rustc_span::def_id::LocalDefIdMap","rustc_span::def_id::LocalModId","rustc_span::Span","rustc_span::span_bug",
    "rustc_trait_selection::traits",...["FulfillmentEngine","FulfillmentError","TraitEngine"].map(n=>"rustc_trait_selection::traits::"+n),
    "tracing::instrument","super::callee::DeferredCallResolution",
];

export function typeckRoot(tokens:Row,get:()=>RecordIndex){
    if(!["TypeckResults","register_predicate_obligation","infer_ctxt","FulfillmentEngine","parent_module_from_def_id"].every(x=>tokens.includes(x)))return;
    const {a,d,notes}=visitorSource(tokens,items=>({a:read(items,`
        pub(crate) struct @name<'@l> @@fields
        impl<'@l> Deref for @name<'@l>{
            type Target=InferCtxt<'@l>;
            fn deref(&self)->&Self::Target{&self.@infer}
        }
        impl<'@l> @name<'@l>{
            pub(crate) fn @make(@tcx:TyCtxt<'@l>,@id:LocalDefId)->Self{
                let @modid=@tcx.parent_module_from_def_id(@id);
                let @owner=@tcx.local_def_id_to_hir_id(@id).owner;
                let @infer=@tcx.infer_ctxt().ignoring_regions().in_hir_typeck().build(TypingMode::typeck_for_body(@tcx,@id));
                let @results=RefCell::new(ty::TypeckResults::new(@owner));
                let @engine=RefCell::new(FulfillmentEngine::new(&@infer));
                @name @@values
            }
            #[instrument(level="debug",skip(self))]
            pub(super) fn @register(&self,@obligation:traits::PredicateObligation<'@l>){
                if @obligation.has_escaping_bound_vars(){
                    span_bug!(@obligation.cause.span,@@message,@obligation);
                }
                self.@engine.borrow_mut().register_predicate_obligation(self,@obligation);
            }
            pub(super) fn @many<@I>(&self,@obligations:@I)
            where @I:IntoIterator<Item=traits::PredicateObligation<'@l>>,{
                for @item in @obligations{self.@register(@item);}
            }
            pub(super) fn @ok<@T>(&self,@result:InferOk<'@l,@T>)->@T{
                self.@many(@result.obligations);
                @result.value
            }
        }
    `)}));
    const remaining=new Set(imports);
    for(const u of d.uses)need(!u.extern&&!u.glob&&!u.vis&&
        u.local===(u.path.length===1?"hir":u.path.at(-1))&&remaining.delete(u.path.join("::")),"typeck imports");
    need(!remaining.size&&!d.modules.length,"missing typeck imports");
    const pre=notes(0,"use"),doc=notes(0,"struct","name"),l=a.l[0],name=a.name[0];
    const slots=new BorrowSlots(),types=new FieldTypes(l,slots);
    const model=types.model(name,a.fields,notes);
    const ctx=get(),scope=ctx.scope;
    for(const field of model.fields.values())need(field.vis==="super","typeck record visibility");
    for(const type of types.types){
        if(["Option","Vec","Cell","RefCell"].includes(type))continue;
        need(scope.find(type.split("::")),"missing typeck field type "+type);
    }
    const local=(key:string)=>a[key][0];
    distinct([local("tcx"),local("id"),local("owner"),local("modid"),local("infer"),local("results"),local("engine")]);
    distinct([local("obligation"),"guard"]);
    const labels=[...model.fields.keys(),"deref","constructor",local("register"),local("many"),local("ok")];
    need(new Set(labels).size===labels.length,"shadowed record member");
    // The engine provider doesn't expose its error parameter. Validate it
    // here, before lowering the specialized reference cells.
    for(const [key,expected] of [
        ["infer","InferCtxt<'@l>"],["modid","LocalModId"],
        ["results","RefCell<ty::TypeckResults<'@l>>"],
        ["engine","RefCell<FulfillmentEngine<'@l,FulfillmentError<'@l>>>"]
    ])read(model.fields.get(local(key))?.type??[],expected,a);
    const resultSlot=slots.bind("ty.TypeckResults"),engineSlot=slots.bind("FulfillmentEngine");
    const init=recordInit(a.values,model.fields,new Set(["infer","modid","engine","results"].map(local)),({type},row)=>{
        const inner=type[2];
        if(type[0]==="Cell"&&inner==="Option"){
            read(row,"Cell::new(None)");
            return "Cell.new(None)";
        }
        need(type[0]==="RefCell","expected cell field");
        const value=read(row,"RefCell::new(@@@value)").value.join("");
        need(value==="Default::default()"||value==="Vec::new()"&&inner==="Vec","unresolved cell value");
        if(inner==="Vec")return slots.bind(inner)+".new([])";
        if(inner==="HirIdMap")return slots.bind(inner)+".new(HirIdMap.default())";
        need(inner==="LocalDefIdMap","non-default storage "+inner);
        return slots.bind(inner)+".new(new LocalDefIdMap())";
    });
    const infer=definition(scope,"InferCtxt","struct","rustc_infer::infer");
    for(const sig of ["fn infer_ctxt(self)->InferCtxtBuilder<'tcx>","pub fn ignoring_regions(mut self)->Self",
        "pub fn in_hir_typeck(mut self)->Self","pub fn build(&mut self,typing_mode:TypingMode<'tcx>)->InferCtxt<'tcx>"])signature(infer,sig);
    signature(infer,"pub struct InferOk<'tcx,T>{pub value:T,pub obligations:PredicateObligations<'tcx>,}");
    const defs=definition(scope,"LocalModId","struct","rustc_span::def_id");
    signature(defs,"pub struct LocalModId(LocalDefId);");
    signature(defs,"pub struct LocalDefId{pub local_def_index:DefIndex,}");
    const predicates=find(scope,"traits::PredicateObligation").owner;
    signature(predicates,"pub type PredicateObligations<'tcx>=ThinVec<PredicateObligation<'tcx>>;");
    signature(predicates,"pub type PredicateObligation<'tcx>=Obligation<'tcx,ty::Predicate<'tcx>>;");
    const tcx=definition(scope,"TyCtxt","struct","rustc_middle::ty::context");
    const hir=tcx.parent?.()?.parent?.()?.child("hir");
    signature(hir,"pub fn parent_module_from_def_id(self,mut id:LocalDefId)->LocalModId");
    signature(hir?.child("map"),"pub fn local_def_id_to_hir_id(self,def_id:impl IntoQueryKey<LocalDefId>)->HirId");
    signature(find(scope,"TypeVisitableExt").owner,"fn has_escaping_bound_vars(&self)->bool");
    const mode=bodyMode(ctx),data=bodyResults(ctx);
    const engine=engineInputs(ctx,find(scope,"FulfillmentEngine").owner);
    ctx.provide(scope,"api",contextInputs(data,engine.spec)+slots.emit());
    const api="./"+basename(scope.file,".rs")+".api";
    const tail=notes(0);
    const message=a.message[0];
    need(/^"[^"\\{}]*\{:\?\}[^"\\{}]*"$/.test(message),"invalid predicate diagnostic");
    return pre+`import {Cell,${slots.names.join(",")},
    LocalDefId,hir,HirId,HirIdMap,InferCtxt,InferOk,OpaqueTypeStorageEntries,
    ty,Ty,TyCtxt,TyVid,LocalDefIdMap,LocalModId,Span,span_bug,traits,FulfillmentError,FulfillmentEngine,
    DeferredCallResolution,cast,Vec,Option,None} from "${api}";
import * as TypingMode from "${mode}";

${doc}${model.ts}
`+print(a,`export class @name<@l>{
    private constructor(){}
    deref():InferCtxt<@l>{
        return this.@infer;
    }

    static @make<@l>(@tcx:TyCtxt<@l>,@id:LocalDefId):@name<@l>{
        let @modid=@tcx.parent_module_from_def_id(@id);
        let @owner=@tcx.local_def_id_to_hir_id(@id).owner;
        let @infer=@tcx.infer_ctxt()
            .ignoring_regions()
            .in_hir_typeck()
            .build(TypingMode.typeck_for_body(@tcx,@id));
        let @results=${resultSlot}.new(ty.TypeckResults.new<@l>(@owner));
        let @engine=${engineSlot}.new(FulfillmentEngine.new(@infer));
        return Object.assign(new @name<@l>(), {
${init}
        } satisfies Omit<@name<@l>, "deref"|"@register"|"@many"|"@ok">);
    }

    @register(@obligation:traits.PredicateObligation<@l>){
        if(@obligation.has_escaping_bound_vars()){
            span_bug(@obligation.cause.span,${message.replaceAll("@","\\x40")},@obligation);
        }
        using guard=this.@engine.borrow_mut();
        guard.value.register_predicate_obligation(this.deref(),@obligation);
    }

    @many<@I extends Iterable<traits.PredicateObligation<@l>>>(@obligations:@I){
        for(const @item of @obligations){
            this.@register(@item);
        }
    }

    @ok<@T>(@result:InferOk<@l,@T>):@T{
        this.@many(@result.obligations);
        return @result.value;
    }
}
`)+tail;
}
