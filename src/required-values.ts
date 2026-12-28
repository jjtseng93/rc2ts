import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {visitorSource} from "./visitor-source";
import {need} from "./traversal-model";
import {requiredInputs} from "./required-inputs";

// Visit reachable blocks before feature-gated predicates. An escaping bound
// variable suppresses just the current alias, not recursion into its children.
function parse(row:Row){
  const a=read(row,`
pub(super) struct @RequiredConstsVisitor<'@life> {
    required_consts: Vec<ConstOperand<'@life>>,
}

impl<'@life> @RequiredConstsVisitor<'@life> {
    pub(super) fn @compute_required_consts(tcx: TyCtxt<'@life>, body: &mut Body<'@life>) {
        let mut @visitor = @RequiredConstsVisitor { required_consts: Vec::new() };
        for (@bb, @bb_data) in traversal::reverse_postorder(&body) {
            @visitor.visit_basic_block_data(@bb, @bb_data);
        }
        @visitor.@add_where_clause_consts(tcx, body);
        body.set_required_consts(@visitor.required_consts);
    }

    fn @add_where_clause_consts(&mut self, tcx: TyCtxt<'@life>, body: &Body<'@life>) {
        if !tcx.features().gca_const_items() {
            return;
        }
        let @def_id = body.source.def_id();
        for (@clause, span) in tcx.clauses_of(@def_id).instantiate_identity(tcx) {
            let mut @collector =
                @WhereClauseConstCollector { tcx, span, required_consts: Vec::new() };
            @clause.visit_with(&mut @collector);
            self.required_consts.extend(@collector.required_consts);
        }
    }
}

impl<'@life> Visitor<'@life> for @RequiredConstsVisitor<'@life> {
    fn visit_const_operand(&mut self, @constant: &ConstOperand<'@life>, _: Location) {
        if @constant.const_.is_required_const() {
            self.required_consts.push(*@constant);
        }
    }
}

struct @WhereClauseConstCollector<'@life> {
    tcx: TyCtxt<'@life>,
    span: Span,
    required_consts: Vec<ConstOperand<'@life>>,
}

impl<'@life> TypeVisitor<TyCtxt<'@life>> for @WhereClauseConstCollector<'@life> {
    fn visit_const(&mut self, @ct: ty::Const<'@life>) {
        if !@ct.has_escaping_bound_vars()
            && let ty::ConstKind::Alias(_, @alias) = @ct.kind()
        {
            let ty = @alias.type_of(self.tcx).skip_normalization();
            self.required_consts.push(ConstOperand {
                span: self.span,
                user_ty: None,
                const_: Const::Ty(ty, @ct),
            });
        }
        @ct.super_visit_with(self);
    }
}
`);
  const seen=new Set("self tcx body required_consts span item kind ty traversal TypeVisitor Visitor Const".split(" "));
  for(const [key,[name]] of Object.entries(a)){
    need(typeName(name)===name,"escaped binding");
    if(key==="life")continue;
    need(!seen.has(name),"overlapping collector binding "+name);
    seen.add(name);
  }
  return {a};
}

export function requiredValues(tokens:Row,get:()=>RecordIndex){
  if(!["set_required_consts","Visitor","visit_const_operand","TypeVisitor","reverse_postorder"].every(t=>tokens.includes(t)))return;
  const {d,emit,notes}=visitorSource(tokens,parse);
  const api=requiredInputs(get(),d);
  return notes(0,"use")+emit`import {Visitor,Body,Const,ConstOperand,Location,InputConstOperand,traversal,ty,TyCtxt,TypeVisitor,Span} from "${api}";

export class @RequiredConstsVisitor<@life> extends Visitor<@life> {
    required_consts:ConstOperand<@life>[]=[];
${notes(4,"fn","compute_required_consts")}    static @compute_required_consts<@life>(tcx:TyCtxt<@life>,body:Body<@life>){
        let @visitor=new @RequiredConstsVisitor<@life>();
        for(let [@bb,@bb_data] of traversal.reverse_postorder(body)){
            @visitor.visit_basic_block_data(@bb,@bb_data);
        }
        @visitor.@add_where_clause_consts(tcx,body);
        body.set_required_consts(@visitor.required_consts);
    }
${notes(4,"fn","add_where_clause_consts")}    @add_where_clause_consts(tcx:TyCtxt<@life>,body:Body<@life>){
        if(!tcx.features().gca_const_items())return;
        let self=this;
        let @def_id=body.source.def_id();
        for(let [@clause,span] of tcx.clauses_of(@def_id).instantiate_identity(tcx)){
            let @collector=new @WhereClauseConstCollector(tcx,span);
            @clause.visit_with(@collector);
            for(let item of @collector.required_consts)self.required_consts.push(item);
        }
    }
${notes(4,"fn","visit_const_operand")}    visit_const_operand(@constant:InputConstOperand<@life>,_:Location){
        if(@constant.const_.is_required_const()){
            this.required_consts.push(ConstOperand.copy(@constant));
        }
    }
}
class @WhereClauseConstCollector<@life> extends TypeVisitor<TyCtxt<@life>>{
    constructor(readonly tcx:TyCtxt<@life>,readonly span:Span){super();}
    required_consts:ConstOperand<@life>[]=[];
${notes(4,"fn","visit_const")}    visit_const(@ct:ty.Const<@life>){
        let self=this;
        if(!@ct.has_escaping_bound_vars()){
            let kind=@ct.kind();
            if(kind.tag===ty.ConstKind.Alias){
                let [,@alias]=kind.Alias;
                let ty=@alias.type_of(self.tcx).skip_normalization();
                self.required_consts.push({span:self.span,user_ty:null,const_:Const.Ty(ty,@ct)});
            }
        }
        @ct.super_visit_with(self);
    }
}
`+notes(0);
}
