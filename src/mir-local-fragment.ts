import {binaryMethod,negation,negationCase} from "./mir-checked-fragment";
import {item} from "./fragment";
import {macroUses} from "./mbe-fragment";
import {methods,projection,select,upstream,writeFragments} from "./projection";

export async function builderProjection(name:string,base:string,imports:string[],types:string,input?:string){
  const file="rustc_mir_build/src/builder/"+name;
  const t=await upstream(file,input);
  const impl=item(t,"impl","Builder");
  const source=macroUses(t,imports);
  source.push(select(t,"use rustc_middle::mir::*;","use rustc_middle::thir::*;").join(" "),impl.head.join(" ")+" {");
  const root=name.includes("/")?"../../../../../":"../../../../";
  const out=['import { '+types+' } from "'+root+'src/mir-builder";','import { Builder as Base } from "'+base+'.partial";',"",
    "export abstract class Builder<tcx> extends Base<tcx> {"];
  return {file,source,out,method:methods(impl.body,source,out)};
}

export async function asPlaceFragment(input?:string){
  const {file,source,out,method}=await builderProjection("expr/as_place","./as_operand",
    ["OutsideGuard","LintLevel","BlockAnd","BlockAndExtension","Builder"],
    "OutsideGuard, LintLevel, BlockAnd, BasicBlock, ExprId, Place, PlaceBuilder, Mutability, unpack",input);
  for(const read of ["","read_only_"]){
    const name="as_"+read+"place",mode=read?"Not":"Mut";
    method(name,"(block: BasicBlock, expr_id: ExprId): BlockAnd<Place<tcx>>",[
      `let place_builder=unpack!(block=self.${name}_builder(block,expr_id));block.and(place_builder.to_place(self))`
    ],`let place_builder = unpack(b => block = b, self.${name}_builder(block, expr_id));
${read?"":"if (!(place_builder instanceof PlaceBuilder)) throw Error();\n"}return BlockAnd.and(block, place_builder.to_place(self));`);
    method(name+"_builder","(block: BasicBlock, expr_id: ExprId): BlockAnd<PlaceBuilder<tcx>>",[
      `self.expr_as_place(block,expr_id,Mutability::${mode},None)`
    ],`return self.expr_as_place(block, expr_id, Mutability.${mode}, null);`);
  }
  method("expr_as_place","(block: BasicBlock, expr_id: ExprId, mutability: Mutability, fake_borrow_temps: null): BlockAnd<PlaceBuilder<tcx>>",[
    "let expr=&self.thir[expr_id];","let this=self;let expr_span=expr.span;let source_info=this.source_info(expr_span);match expr.kind{",
    "ExprKind::Scope{region_scope,hir_id,value}=>{this.in_scope((region_scope,source_info),LintLevel::Explicit(hir_id),|this|{this.push_coverage_point_for_expr(block,source_info,hir_id);this.expr_as_place(block,value,mutability,fake_borrow_temps)})}",
    "ExprKind::VarRef{id}=>{let place_builder=","{let index=this.var_local_id(id,OutsideGuard);PlaceBuilder::from(index)};block.and(place_builder)}","}"
  ],`let expr = self.thir.exprs.get(expr_id);
let expr_span = expr.span;
let source_info = this.source_info(expr_span);
switch (expr.kind.tag) {
    case "Scope": {
        let {region_scope, hir_id, value} = expr.kind;
        return this.in_place_scope({region_scope, source_info}, LintLevel.Explicit(hir_id), () => {
            this.push_coverage_point_for_expr(block, source_info, hir_id);
            return this.expr_as_place(block, value, mutability, fake_borrow_temps);
        });
    }
    case "VarRef": {
        let index = this.var_local_id(expr.kind.id, OutsideGuard);
        let place_builder = PlaceBuilder.from(index);
        return BlockAnd.and(block, place_builder);
    }
    default: throw SyntaxError("expected place");
}`);
  source.push("}");
  out.push("}");
  return projection(file,source,out);
}

export async function asRvalueFragment(input?:string){
  const {file,source,out,method}=await builderProjection("expr/as_rvalue","./as_place",
    ["FieldIdx","IndexVec","TempLifetime","Ty","Span","LintLevel","BlockAnd","BlockAndExtension","Builder","NeedsTemporary"],
    "IndexVec, FieldIdx, TempLifetime, Span, LintLevel, BlockAnd, NeedsTemporary, BasicBlock, ExprId, Operand, Rvalue, LocalInfo, WithRetag, BinOp, AggregateKind, unpack, UnOp, CastKind, Place, Ty, scalarType, operand_ty, to_copy, AssertKind, wrapping_to_overflowing",input);
  method("as_local_rvalue","(block: BasicBlock, expr_id: ExprId): BlockAnd<Rvalue<tcx>>",[
    "self.as_rvalue(block,self.local_temp_lifetime(),expr_id)"
  ],"return self.as_rvalue(block, self.local_temp_lifetime(), expr_id);");
  method("as_rvalue","(block: BasicBlock, scope: TempLifetime, expr_id: ExprId): BlockAnd<Rvalue<tcx>>",[
    "let this=self;let expr=&this.thir[expr_id];","let expr_span=expr.span;let source_info=this.source_info(expr_span);match expr.kind{",
    "ExprKind::Scope{region_scope,hir_id,value}=>{let region_scope=(region_scope,source_info);this.in_scope(region_scope,LintLevel::Explicit(hir_id),|this|{this.push_coverage_point_for_expr(block,source_info,hir_id);this.as_rvalue(block,scope,value)})}",
    "ExprKind::Binary{op,lhs,rhs}=>{let lhs=unpack!(block=this.as_operand(block,scope,lhs,LocalInfo::Boring,NeedsTemporary::Maybe));let rhs=unpack!(block=this.as_operand(block,scope,rhs,LocalInfo::Boring,NeedsTemporary::No));this.build_binary_op(block,op,expr_span,expr.ty,lhs,rhs)}",
    "ExprKind::Unary{op,arg}=>{let arg=unpack!(block=this.as_operand(block,scope,arg,LocalInfo::Boring,NeedsTemporary::No));",
    negation,
    "block.and(Rvalue::UnaryOp(op,arg))}",
    "ExprKind::Tuple{ref fields}=>{let fields:IndexVec<FieldIdx,_>=fields.into_iter().copied().map(|f|{unpack!(block=this.as_operand(block,scope,f,LocalInfo::Boring,NeedsTemporary::Maybe))}).collect();block.and(Rvalue::Aggregate(Box::new(AggregateKind::Tuple),fields))}",
    "ExprKind::Literal{..}","|ExprKind::ZstLiteral{..}","=>{let constant=this.as_constant(expr);block.and(Rvalue::Use(Operand::Constant(Box::new(constant)),WithRetag::Yes))}",
    "ExprKind::Block{..}","|ExprKind::If{..}","|ExprKind::Loop{..}","|ExprKind::LogicalOp{..}|ExprKind::Call{..}","|ExprKind::VarRef{..}","|ExprKind::Break{..}|ExprKind::Continue{..}","|ExprKind::Return{..}","=>{",
    "let operand=unpack!(block=this.as_operand(block,scope,expr_id,LocalInfo::Boring,NeedsTemporary::No,));block.and(Rvalue::Use(operand,WithRetag::Yes))}","}"
  ],`let expr = this.thir.exprs.get(expr_id);
let expr_span = expr.span;
let source_info = this.source_info(expr_span);
switch (expr.kind.tag) {
    case "Scope": {
        let {region_scope, hir_id, value} = expr.kind;
        let region = {region_scope, source_info};
        return this.in_rvalue_scope(region, LintLevel.Explicit(hir_id), () => {
            this.push_coverage_point_for_expr(block, source_info, hir_id);
            return this.as_rvalue(block, scope, value);
        });
    }
    case "Binary": {
        let {op, lhs, rhs} = expr.kind;
        let left = unpack(b => block = b, this.as_operand(block, scope, lhs, LocalInfo.Boring, NeedsTemporary.Maybe));
        let right = unpack(b => block = b, this.as_operand(block, scope, rhs, LocalInfo.Boring, NeedsTemporary.No));
        return this.build_binary_op(block, op, expr_span, expr.ty, left, right);
    }
    case "Unary": {
        let {op, arg} = expr.kind;
        let value = unpack(b => block = b, this.as_operand(block, scope, arg, LocalInfo.Boring, NeedsTemporary.No));
        ${negationCase}
        return BlockAnd.and(block, Rvalue.UnaryOp(op, value));
    }
    case "Tuple": {
        let fields = new IndexVec<FieldIdx, Operand<tcx>>();
        for (let f of expr.kind.fields) {
            this.record_tuple_borrow(expr.ty, f);
            fields.push(unpack(b => block = b, this.as_operand(block, scope, f, LocalInfo.Boring, NeedsTemporary.Maybe)));
        }
        return BlockAnd.and(block, Rvalue.Aggregate(AggregateKind.Tuple, fields));
    }
    case "Literal": case "ZstLiteral": {
        let constant = this.as_constant(expr);
        return BlockAnd.and(block, Rvalue.Use(Operand.Constant(constant), WithRetag.Yes));
    }
    case "Block": case "If": case "Loop": case "Break": case "Continue": case "Return": case "LogicalOp": case "Call": case "VarRef": {
        let operand = unpack(b => block = b, this.as_operand(block, scope, expr_id, LocalInfo.Boring, NeedsTemporary.No));
        return BlockAnd.and(block, Rvalue.Use(operand, WithRetag.Yes));
    }
    default: throw SyntaxError("unsupported rvalue");
}`);
  binaryMethod(method);
  source.push("}");
  out.push("}");
  return projection(file,source,out);
}

if(import.meta.main)await writeFragments([await asPlaceFragment(),await asRvalueFragment()]);
