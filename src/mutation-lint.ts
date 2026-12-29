// Follow an assignment into its rvalue, carrying only a plain local
// receiver. Recovery of reborrows uses the same read-only MIR records.
import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {mutationInputs} from "./mutation-inputs";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

export function mutationLint(tokens:Row,get:()=>RecordIndex){
  if(!["visit_rvalue","visit_statement","emit_node_span_lint","unwrap_crate_local","ConstRef"].every(k=>tokens.includes(k)))return;
  const {a,d,notes,emit}=visitorSource(tokens,row=>({a:read(row,`pub(super) struct @pass;
impl<'@tcx> crate::MirLint<'@tcx> for @pass {
    fn run_lint(&self, @tcx: TyCtxt<'@tcx>, @body: &Body<'@tcx>) {
        let mut @checker = @check { @body, @tcx, @target: None };
        @checker.visit_body(@body);
    }
}
struct @check<'a, '@tcx> {
    @body: &'a Body<'@tcx>,
    @tcx: TyCtxt<'@tcx>,
    @target: Option<Local>,
}
impl<'@tcx> @check<'_, '@tcx> {
    fn @resolve(&self, @local: Local) -> Option<DefId> {
        if let LocalInfo::ConstRef { def_id } = *self.@body.local_decls[@local].local_info() {
            Some(def_id)
        } else {
            None
        }
    }
    fn @noDrop(&self, @local: Local) -> Option<DefId> {
        let def_id = self.@resolve(@local)?;
        let ty = self.@tcx.type_of(def_id).instantiate_identity().skip_norm_wip();
        if ty.has_param() {
            return Some(def_id);
        }
        let @env = ty::TypingEnv::non_body_analysis(self.@tcx, def_id);
        if ty.needs_drop(self.@tcx, @env) { None } else { Some(def_id) }
    }
    fn @usage(
        &self,
        place: &Place<'@tcx>,
        @itemId: DefId,
        @location: Location,
    ) -> Option<(HirId, Span, Span)> {
        if !place.projection.iter().any(|p| matches!(p, PlaceElem::Deref)) {
            let source_info = self.@body.source_info(@location);
            let lint_root = self.@body.source_scopes[source_info.scope].local_data.as_ref().unwrap_crate_local().lint_root;
            Some((lint_root, source_info.span, self.@tcx.def_span(@itemId)))
        } else {
            None
        }
    }
}
impl<'@tcx> Visitor<'@tcx> for @check<'_, '@tcx> {
    fn visit_statement(&mut self, @statement: &Statement<'@tcx>, @loc: Location) {
        if let StatementKind::Assign((lhs, _)) = &@statement.kind {
            if !lhs.projection.is_empty()
                && let Some(def_id) = self.@noDrop(lhs.local)
                && let Some((lint_root, span, item)) =
                    self.@usage(lhs, def_id, @loc)
            {
                self.@tcx.emit_node_span_lint(
                    @lint,
                    lint_root,
                    span,
                    diagnostics::@diagnostic::Modify { konst: item },
                );
            }
            self.@target = lhs.as_local();
        }
        self.super_statement(@statement, @loc);
        self.@target = None;
    }
    fn visit_rvalue(&mut self, @rvalue: &Rvalue<'@tcx>, @loc: Location) {
        if let Rvalue::Ref(_, BorrowKind::Mut {..}, place) = @rvalue {
            let @local = place.local;
            if let Some(def_id) = self.@resolve(@local) {
                let @method = self.@target.and_then(|@target| {
                    @lookup(self.@tcx, self.@body, @target, @loc.block)
                });
                let @site =
                    if @method.is_some() { self.@body.terminator_loc(@loc.block) } else { @loc };
                let method_call = if let Some((@method, _)) = @method {
                    Some(self.@tcx.def_span(@method))
                } else {
                    None
                };
                if let Some((lint_root, span, item)) =
                    self.@usage(place, def_id, @site)
                {
                    self.@tcx.emit_node_span_lint(
                        @lint,
                        lint_root,
                        span,
                        diagnostics::@diagnostic::MutBorrow { method_call, konst: item },
                    );
                }
            }
        }
        self.super_rvalue(@rvalue, @loc);
    }
}`)}));
  for(const [key,value] of Object.entries(a))need(typeName(value[0])===value[0],"invalid visitor name "+key);
  const {api,base}=mutationInputs(get(),d.uses,a.lint[0],a.lookup[0],a.diagnostic[0]);
  return emit`import {HirId,@lint,Visitor,Body,Local,LocalInfo,Location,Place,PlaceElem,Statement,StatementKind,Rvalue,BorrowKind,TyCtxt,Span,DefId,Option,Some,None,@lookup,iter,and_then,diagnostics} from "${api}";
import * as crate from "${base}";

${notes(0,"pub")}export class @pass<@tcx> extends crate.MirLint<TyCtxt<@tcx>,Body<@tcx>> {
    readonly type_name = "@pass";
    run_lint(@tcx:TyCtxt<@tcx>,@body:Body<@tcx>) {
        let @checker = new @check(@body,@tcx,None);
        @checker.visit_body(@body);
    }
}
${notes(0,"struct","check")}class @check<a,@tcx> extends Visitor<@tcx>{
    constructor(public @body:Body<@tcx>,public @tcx:TyCtxt<@tcx>,public @target:Option<Local>) {super();}
${notes(4,"fn","resolve")}    @resolve(@local:Local):Option<DefId>{
        let self = this;
        let info = self.@body.local_decls[@local >>> 0].local_info();
        if (info.tag === LocalInfo.ConstRef) {
            return Some(info.def_id)
        }else{
            return None
        }
    }
${notes(4,"fn","noDrop")}    @noDrop(@local:Local):Option<DefId>{
        let self = this;
        let def_id = self.@resolve(@local);
        if (def_id === None)return None;
${notes(8,"let","ty")}        let t = self.@tcx.type_of(def_id).instantiate_identity().skip_norm_wip();
${notes(8,"if","ty")}        if (t.has_param()) {
            return Some(def_id);
        }
        let {ty} = self.@tcx;
        let @env = ty.TypingEnv.non_body_analysis(self.@tcx,def_id);
        return t.needs_drop(self.@tcx,@env)?None:Some(def_id)
    }
${notes(4,"fn","usage")}    @usage(
        place:Place<@tcx>,@itemId:DefId,@location:Location,
    ):Option<[HirId,Span,Span]>{
        let self = this;
${notes(8,"if","!")}        if (!iter(place.projection).any(p=>p.kind === PlaceElem.Deref)) {
            let source_info = self.@body.source_info(@location);
            let lint_root = self.@body.source_scopes[source_info.scope >>> 0].local_data.as_ref().unwrap_crate_local().lint_root;
            return Some([lint_root,source_info.span,self.@tcx.def_span(@itemId)])
        }else{
            return None
        }
    }
${notes(4,"fn","visit_statement")}    visit_statement(@statement:Statement<@tcx>,@loc:Location) {
        let self = this;
        if (@statement.kind.kind === StatementKind.Assign && "Assign" in @statement.kind) {
            let {lhs} = @statement.kind.Assign;
            if (lhs.projection.length) {
                let def_id = self.@noDrop(lhs.local);
                if (def_id !== None) {
                    let usage = self.@usage(lhs,def_id,@loc);
                    if (usage) {
                        let [lint_root,span,item] = usage;
                        self.@tcx.emit_node_span_lint(@lint,lint_root,span,diagnostics.@diagnostic.Modify({konst:item}));
                    }
                }
            }
${notes(12,"self",".","target")}            self.@target = lhs.as_local();
        }
        self.super_statement(@statement,@loc);
        self.@target = None;
    }
${notes(4,"fn","visit_rvalue")}    visit_rvalue(@rvalue:Rvalue<@tcx>,@loc:Location) {
        let self = this;
        if (@rvalue.kind === Rvalue.Ref && "Ref" in @rvalue && @rvalue.Ref[1].tag === BorrowKind.Mut) {
            let {2:place} = @rvalue.Ref;
            let @local = place.local;
            let def_id = self.@resolve(@local);
            if (def_id !== None) {
${notes(16,"let","method")}                let @method = and_then(self.@target,@target=>@lookup(self.@tcx,self.@body,@target,@loc.block));
${notes(16,"let","site")}                let @site = @method !== None?self.@body.terminator_loc(@loc.block):@loc;
${notes(16,"let","method_call")}                let method_call:Option<Span> = None;
                if (@method !== None) {
                    let [method] = @method;
                    method_call = Some(self.@tcx.def_span(method));
                }
                let usage = self.@usage(place,def_id,@site);
                if (usage) {
                    let [lint_root,span,item] = usage;
                    self.@tcx.emit_node_span_lint(@lint,lint_root,span,diagnostics.@diagnostic.MutBorrow({method_call,konst:item}));
                }
            }
        }
        self.super_rvalue(@rvalue,@loc);
    }
}
`+notes(0);
}
