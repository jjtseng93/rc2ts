import {implMethods,item} from "./fragment";
import {macroUses} from "./mbe-fragment";
import {methods,projection,select,upstream,writeFragments} from "./projection";

export async function knownPanicsFragment(input?:string){
  const file="rustc_mir_transform/src/known_panics_lint",t=await upstream(file,input);
  const source=macroUses(t,["ImmTy","InterpCx","TyCtxt","IndexVec","DenseBitSet","PlaceContext","Visitor","ConstInt","AssertLintKind"]);
  source.push(select(t,"use rustc_middle::mir::*;").join(" "));
  const out=['import { Constant, Move, Copy, LocalPlace, MirFields, ImmTy, InterpCx, TyCtxt, IndexVec, DenseBitSet, PlaceContext, Visitor, ConstInt, AssertLintKind, PlaceVisitor, Body, BasicBlock, BasicBlockData, Statement, Terminator, Place, Local, Location, Operand, ConstOperand, Rvalue, AssertMessage, BinOp, UnOp, Value, AssertKind, SourceInfo, START_BLOCK, Option, None, bool, operand_ty, successors, wrapping_to_overflowing, is_overflowing } from "../../../src/known-panics";',""];
  const run=methods(implMethods(t,"KnownPanicsLint","run_lint"),source,out);
  source.push(select(t,"struct KnownPanicsLint;impl<'tcx> crate::MirLint<'tcx> for KnownPanicsLint{").join(" "));
  out.push("export class KnownPanicsLint<tcx> {");
  run("run_lint","(tcx: TyCtxt<tcx>, body: Body<tcx>)",["let mut linter=ConstPropagator::new(body,tcx);linter.visit_body(body);"],`
let linter = new ConstPropagator(body, tcx);
linter.visit_body(body);`,false);
  out.push("}","");
  source.push("}");
  const fields=item(t,"struct","ConstPropagator");
  source.push(fields.head.join(" ")+" { "+select(fields.body,
    "ecx:InterpCx<'tcx,DummyMachine>,tcx:TyCtxt<'tcx>,",
    "worklist:Vec<BasicBlock>,visited_blocks:DenseBitSet<BasicBlock>,locals:IndexVec<Local,Value<'tcx>>,body:&'mir Body<'tcx>,written_only_inside_own_block_locals:FxHashSet<Local>,can_const_prop:IndexVec<Local,ConstPropMode>,").join(" ")+" }");
  out.push(`export class ConstPropagator<tcx> extends Visitor<tcx> {
    ecx: InterpCx;
    tcx: TyCtxt<tcx>;
    worklist: BasicBlock[];
    visited_blocks: DenseBitSet<BasicBlock>;
    locals: IndexVec<Local, Value>;
    body: Body<tcx>;
    written_only_inside_own_block_locals: DenseBitSet<Local>;
    can_const_prop: IndexVec<Local, ConstPropMode>;
`);
  const impl=implMethods(t,"ConstPropagator","check_rvalue");
  const method=methods(impl,source,out);
  const create=item(impl,"fn","new");
  source.push(create.head.join(" ")+" { "+select(create.body,
    "let can_const_prop=CanConstProp::check(tcx,typing_env,body);let ecx=InterpCx::new(tcx,tcx.def_span(def_id),typing_env,DummyMachine);",
    "ConstPropagator{ecx,tcx,","worklist:vec![START_BLOCK],visited_blocks:DenseBitSet::new_empty(body.basic_blocks.len()),locals:IndexVec::from_elem_n(Value::Uninit,body.local_decls.len()),body,can_const_prop,written_only_inside_own_block_locals:Default::default(),}").join(" ")+" }");
  out.push(`    constructor(body: Body<tcx>, tcx: TyCtxt<tcx>) {
        super();
        let can_const_prop = CanConstProp.check(tcx, body);
        let ecx = new InterpCx();
        this.ecx = ecx;
        this.tcx = tcx;
        this.worklist = [START_BLOCK];
        this.visited_blocks = DenseBitSet.new_empty(body.basic_blocks.raw.length);
        this.locals = IndexVec.from_elem_n(Value.Uninit, body.local_decls.length);
        this.body = body;
        this.can_const_prop = can_const_prop;
        this.written_only_inside_own_block_locals = new DenseBitSet();
    }
`);
  method("local_decls","()",["&self.body.local_decls"],"return self.body.local_decls;");
  method("get_const","(place: Place<tcx>): Value",[
    "self.locals[place.local].project(&place.projection,self)"],"if (!(place instanceof LocalPlace)) throw TypeError();\nreturn self.locals.get(place.local).project(place.projection);");
  method("remove_const","(local: Local)",["self.locals[local]=Value::Uninit;self.written_only_inside_own_block_locals.remove(&local);"],`
self.locals.set(local, Value.Uninit);
self.written_only_inside_own_block_locals.remove(local);`);
  method("access_mut","(place: Place<tcx>): Option<Local>",[
    "match self.can_const_prop[place.local]{ConstPropMode::NoPropagation=>return None,ConstPropMode::OnlyInsideOwnBlock=>{self.written_only_inside_own_block_locals.insert(place.local);}ConstPropMode::FullConstProp=>{}}self.locals[place.local].project_mut(place.projection)"],`
switch (self.can_const_prop.get(place.local)) {
    case ConstPropMode.NoPropagation: return None;
    case ConstPropMode.OnlyInsideOwnBlock: {
        self.written_only_inside_own_block_locals.insert(place.local);
        break;
    }
    case ConstPropMode.FullConstProp: break;
}
return place.projection.length ? None : place.local;`);
  method("lint_root","(source_info: SourceInfo)",[
    "source_info.scope.lint_root(&self.body.source_scopes)"],`
return source_info.scope.lint_root(self.body.source_scopes);`);
  method("eval_constant","(c: ConstOperand<tcx>): Option<ImmTy>",[
    "let val=self.tcx.try_normalize_erasing_regions(self.typing_env,Unnormalized::new_wip(c.const_)).ok()?;","this.ecx.eval_mir_constant(&val,c.span,None)"],`
let val = self.tcx.try_normalize_erasing_regions(c.const_);
if (!val) return None;
return self.ecx.eval_mir_constant(val, c.span, None);`);
  method("eval_place","(place: Place<tcx>): Option<ImmTy>",[
    "match self.get_const(place)?{Value::Immediate(imm)=>Some(imm.clone()),Value::Aggregate{..}=>None,Value::Uninit=>None,}"],`
let value = self.get_const(place);
switch (value.tag) {
    case "Immediate": return value.imm;
    case "Aggregate": return None;
    case "Uninit": return None;
}`);
  method("eval_operand","(op: Operand<tcx>): Option<ImmTy>",[
    "match *op{","Operand::Constant(ref c)=>self.eval_constant(c),Operand::Move(place)|Operand::Copy(place)=>self.eval_place(place),}"],`
if (op instanceof Constant) return self.eval_constant(op.data);
if (op instanceof Move) return self.eval_place(op.data);
if (op instanceof Copy) return self.eval_place(op.data);
return None;`);
  method("report_assert_as_lint","(location: Location, lint_kind: AssertLintKind, assert_kind: AssertKind)",[
    "let source_info=self.body.source_info(location);if let Some(lint_root)=self.lint_root(*source_info){let span=source_info.span;self.tcx.emit_node_span_lint(lint_kind.lint(),lint_root,span,AssertLint{span,assert_kind,lint_kind},);}"],`
let source_info = self.body.source_info(location);
let lint_root = self.lint_root(source_info);
if (lint_root) {
    let span = source_info.span;
    self.tcx.emit_node_span_lint(
        lint_kind, lint_root, span, {span, assert_kind, lint_kind},
    );
}`);
  method("check_unary_op","(op: UnOp, operand: Operand<tcx>, location: Location)",[
    "let arg=self.eval_operand(arg)?;if op==UnOp::Neg&&arg.layout.ty.is_integral(){",
    "let (_res,overflow)=this.ecx.binary_op(BinOp::SubWithOverflow,&ImmTy::from_int(0,arg.layout),&arg)?.to_scalar_pair();",
    "if overflow{self.report_assert_as_lint(location,AssertLintKind::ArithmeticOverflow,AssertKind::OverflowNeg(arg.to_const_int()),);","}}"],`
let arg = self.eval_operand(operand);
if (arg && op === UnOp.Neg && arg.layout.ty.integer()) {
    let overflow = self.ecx.binary_op(BinOp.SubWithOverflow, ImmTy.from_int(0n, arg.layout), arg)?.overflow;
    if (overflow) {
        self.report_assert_as_lint(
            location, AssertLintKind.ArithmeticOverflow,
            AssertKind.OverflowNeg(arg.to_const_int()),
        );
    }
}`);
  method("check_binary_op","(op: BinOp, left: Operand<tcx>, right: Operand<tcx>, location: Location)",[
    "let r=self.eval_operand(right)","let l=self.eval_operand(left)",
    "if matches!(op,BinOp::Shr|BinOp::Shl){let r=r.clone()?;let left_ty=left.ty(self.local_decls(),self.tcx);let left_size=self.ecx.layout_of(left_ty).ok()?.size;let right_size=r.layout.size;let r_bits=r.to_scalar().to_bits(right_size).discard_err();if r_bits.is_some_and(|b|b>=left_size.bits()as u128){",
    "let panic=AssertKind::Overflow(op,","r.to_const_int(),);self.report_assert_as_lint(location,AssertLintKind::ArithmeticOverflow,panic);return None;}}",
    "let op=op.wrapping_to_overflowing().unwrap_or(op);if let (Some(l),Some(r))=(l,r)&&l.layout.ty.is_integral()&&op.is_overflowing()&&",
    "this.ecx.binary_op(op,&l,&r)?.to_scalar_pair();overflow.to_bool()","{self.report_assert_as_lint(location,AssertLintKind::ArithmeticOverflow,AssertKind::Overflow(op,l.to_const_int(),r.to_const_int()),);","}"],`
let r = self.eval_operand(right);
let l = self.eval_operand(left);
if (op === BinOp.Shr || op === BinOp.Shl) {
    if (!r) return;
    let left_ty = operand_ty(left, self.local_decls());
    let left_size = self.ecx.layout_of(left_ty).size;
    let right_size = r.layout.size;
    let r_bits = r.to_scalar().to_bits(right_size);
    if (r_bits >= BigInt(left_size.bits())) {
        let panic = AssertKind.Overflow(op, "1", r.to_const_int());
        self.report_assert_as_lint(location, AssertLintKind.ArithmeticOverflow, panic);
    }
}
op = wrapping_to_overflowing(op) ?? op;
if (l && r && l.layout.ty.integer() && is_overflowing(op) &&
    self.ecx.binary_op(op, l, r)?.overflow) {
    self.report_assert_as_lint(
        location, AssertLintKind.ArithmeticOverflow,
        AssertKind.Overflow(op, l.to_const_int(), r.to_const_int()),
    );
}`);
  method("check_rvalue","(rvalue: Rvalue<tcx>, location: Location)",[
    "match rvalue{Rvalue::UnaryOp(op,arg)=>{","self.check_unary_op(*op,arg,location)?;}Rvalue::BinaryOp(op,(left,right))=>{","self.check_binary_op(*op,left,right,location)?;}","}"],`
switch (rvalue.tag) {
    case "UnaryOp": {
        let {op, operand: arg} = rvalue;
        self.check_unary_op(op, arg, location);
        break;
    }
    case "BinaryOp": {
        let {op, operands: [left, right]} = rvalue;
        self.check_binary_op(op, left, right, location);
    }
}`);
  method("check_assertion","(expected: bool, msg: AssertMessage<tcx>, cond: Operand<tcx>, location: Location)",[
    "let Some(value)=&self.eval_operand(cond)else{return};",
    "let Some(value_const)=","this.ecx.read_scalar(value)","else{return};if expected!=value_const{if let Some(place)=cond.place(){self.remove_const(place.local);}",
    "let mut eval_to_int=|op|{self.eval_operand(op).and_then(|op|self.ecx.read_immediate(&op).discard_err()).map_or(DbgVal::Underscore,|op|DbgVal::Val(op.to_const_int()))};",
    "let msg=match msg{AssertKind::DivisionByZero(op)=>AssertKind::DivisionByZero(eval_to_int(op)),AssertKind::RemainderByZero(op)=>AssertKind::RemainderByZero(eval_to_int(op)),AssertKind::Overflow(bin_op@(BinOp::Div|BinOp::Rem),op1,op2)=>{AssertKind::Overflow(*bin_op,eval_to_int(op1),eval_to_int(op2))}",
    "AssertKind::Overflow(..)|AssertKind::OverflowNeg(_)=>return,","};self.report_assert_as_lint(location,AssertLintKind::UnconditionalPanic,msg);}"],`
let value = self.eval_operand(cond);
if (!value) return;
let value_const = self.ecx.read_scalar(value).to_bool();
if (expected !== value_const) {
    if (cond.tag !== "Constant") self.remove_const(cond.data.local);
    let eval_to_int = (op: Operand<tcx>): ConstInt => {
        let value = self.eval_operand(op);
        return self.ecx.read_immediate(value)?.to_const_int() ?? "_";
    };
    let kind: AssertKind;
    switch (msg.tag) {
        case "DivisionByZero": kind = AssertKind.DivisionByZero(eval_to_int(msg.data)); break;
        case "RemainderByZero": kind = AssertKind.RemainderByZero(eval_to_int(msg.data)); break;
        case "Overflow": {
            let {op, lhs, rhs} = msg;
            if (op !== BinOp.Div && op !== BinOp.Rem) return;
            kind = AssertKind.Overflow(op, eval_to_int(lhs), eval_to_int(rhs));
            break;
        }
        case "OverflowNeg": return;
    }
    self.report_assert_as_lint(location, AssertLintKind.UnconditionalPanic, kind);
}`);
  method("ensure_not_propagated","(local: Local)",[
    "if cfg!(debug_assertions){let val=self.get_const(local.into());assert!(matches!(val,Some(Value::Uninit))","\"failed to remove values for `{local:?}`, value={val:?}\",)}" ],`
if (self.tcx.debug_assertions) {
    let val = self.get_const(Place.from(local));
    if (val !== Value.Uninit) throw Error("failed to remove values for " + local + ", value=" + val.tag);
}`);
  method("eval_rvalue","(rvalue: Rvalue<tcx>, dest: Place<tcx>): bool",[
    "if !dest.projection.is_empty(){return None;}","let val:Value<'_>=match *rvalue{","Use(ref operand,_)","=>{self.eval_operand(operand)?.into()}",
    "BinaryOp(bin_op,(ref left,ref right))=>{let left=self.eval_operand(left)?;","let right=self.eval_operand(right)?;","let val=","this.ecx.binary_op(bin_op,&left,&right)",";","if matches!(val.layout.backend_repr,BackendRepr::ScalarPair{..}){let(val,overflow)=val.to_pair(&self.ecx);Value::Aggregate{variant:VariantIdx::ZERO,fields:[val.into(),overflow.into()].into_iter().collect(),}}else{val.into()}}",
    "UnaryOp(un_op,ref operand)=>{let operand=self.eval_operand(operand)?;","let val=","this.ecx.unary_op(un_op,&val)",";val.into()}",
    "Aggregate(ref kind,ref fields)=>Value::Aggregate{fields:fields.iter().map(|field|self.eval_operand(field).map_or(Value::Uninit,Value::Immediate)).collect(),variant:match **kind{","AggregateKind::Tuple","=>VariantIdx::ZERO,},},",
    "Cast(ref kind,ref value,to)=>match kind{CastKind::IntToInt","=>{let value=self.eval_operand(value)?;","let to=self.ecx.layout_of(to).ok()?;let res=self.ecx.int_to_int_or_float(&value,to).discard_err()?;res.into()}","},",
    "};","*self.access_mut(dest)?=val;Some(())"],`
if (dest.projection.length) return false;
let out: Value;
switch (rvalue.tag) {
    case "Use": {
        out = Value.Immediate(self.eval_operand(rvalue.operand));
        break;
    }
    case "BinaryOp": {
        let {op: bin_op, operands: [lhs, rhs]} = rvalue;
        let left = self.eval_operand(lhs);
        let right = self.eval_operand(rhs);
        if (!left || !right) return false;
        let val = self.ecx.binary_op(bin_op, left, right);
        if (!val) return false;
        if (val.overflow !== null) {
            let [value, overflow] = val.to_pair();
            out = Value.Aggregate({variant: 0, fields: [Value.Immediate(value), Value.Immediate(overflow)]});
        } else {
            out = Value.Immediate(val);
        }
        break;
    }
    case "UnaryOp": {
        let {op: un_op, operand: arg} = rvalue;
        let operand = self.eval_operand(arg);
        if (!operand) return false;
        let val = self.ecx.unary_op(un_op, operand);
        out = Value.Immediate(val);
        break;
    }
    case "Aggregate": {
        let {operands: fields} = rvalue;
        if (!(fields instanceof MirFields)) throw TypeError();
        out = Value.Aggregate({
            fields: fields.raw.map(field => Value.Immediate(self.eval_operand(field))),
            variant: 0,
        });
        break;
    }
    case "Cast": {
        let value = self.eval_operand(rvalue.operand);
        if (!value) return false;
        let to = self.ecx.layout_of(rvalue.ty);
        let res = self.ecx.int_to_int_or_float(value, to);
        out = Value.Immediate(res);
        break;
    }
}
let local = self.access_mut(dest);
if (local === None) return false;
self.locals.set(local, out);
return true;`);
  const visit=methods(implMethods(t,"ConstPropagator","visit_body"),source,out);
  visit("visit_body","(body: Body<tcx>)",[
    "while let Some(bb)=self.worklist.pop(){if !self.visited_blocks.insert(bb){continue;}let data=&body.basic_blocks[bb];self.visit_basic_block_data(bb,data);}"],`
while (self.worklist.length) {
    let bb = self.worklist.pop()!;
    if (!self.visited_blocks.insert(bb)) continue;
    let data = body.basic_blocks.get(bb);
    self.visit_basic_block_data(bb, data);
}`);
  visit("visit_operand","(operand: Operand<tcx>, location: Location)",[
    "self.super_operand(operand,location);"],"self.super_operand(operand, location);");
  visit("visit_const_operand","(constant: ConstOperand<tcx>, location: Location)",[
    "self.eval_constant(constant);"],`
self.eval_constant(constant);`);
  visit("visit_assign","(place: Place<tcx>, rvalue: Rvalue<tcx>, location: Location)",[
    "self.super_assign(place,rvalue,location);","self.check_rvalue(rvalue,location)","match self.can_const_prop[place.local]{","ConstPropMode::NoPropagation=>self.ensure_not_propagated(place.local),","ConstPropMode::OnlyInsideOwnBlock|ConstPropMode::FullConstProp=>{if self.eval_rvalue(rvalue,place).is_none(){","self.remove_const(place.local);}}}"],`
self.super_assign(place, rvalue, location);
self.check_rvalue(rvalue, location);
switch (self.can_const_prop.get(place.local)) {
    case ConstPropMode.NoPropagation: return self.ensure_not_propagated(place.local);
    case ConstPropMode.OnlyInsideOwnBlock:
    case ConstPropMode.FullConstProp: {
        if (!self.eval_rvalue(rvalue, place)) {
            self.remove_const(place.local);
        }
    }
}`);
  visit("visit_statement","(statement: Statement<tcx>, location: Location)",[
    "self.super_statement(statement,location);match statement.kind{",
    "StatementKind::StorageLive(local)=>{self.remove_const(local);}StatementKind::StorageDead(local)=>{self.remove_const(local);}_=>{}}"],`
self.super_statement(statement, location);
switch (statement.kind.tag) {
    case "StorageLive": self.remove_const(Number(statement.kind.data)); break;
    case "StorageDead": self.remove_const(Number(statement.kind.data)); break;
}`);
  visit("visit_terminator","(terminator: Terminator<tcx>, location: Location)",[
    "self.super_terminator(terminator,location);match &terminator.kind{TerminatorKind::Assert{expected,msg,cond,..}=>{self.check_assertion(*expected,msg,cond,location);}TerminatorKind::SwitchInt{discr,targets}=>{if let Some(ref value)=self.eval_operand(discr)",
    "&&let Some(value_const)=","this.ecx.read_scalar(value)","&&let Some(constant)=value_const.to_bits(value_const.size()).discard_err(){let target=targets.target_for_value(constant);self.worklist.push(target);return;}}",
    "}self.worklist.extend(terminator.successors());"],`
self.super_terminator(terminator, location);
switch (terminator.kind.tag) {
    case "Assert": {
        let {expected, msg, cond} = terminator.kind;
        self.check_assertion(expected, msg, cond, location);
        break;
    }
    case "SwitchInt": {
        let {discr, targets} = terminator.kind;
        let value = self.eval_operand(discr);
        if (value) {
            let value_const = self.ecx.read_scalar(value);
            let constant = value_const.to_bits(value.layout.size);
            let target = targets.target_for_value(constant);
            self.worklist.push(target);
            return;
        }
    }
}
for (let target of successors(terminator)) self.worklist.push(target);`);
  visit("visit_basic_block_data","(block: BasicBlock, data: BasicBlockData<tcx>)",[
    "self.super_basic_block_data(block,data);let mut written_only_inside_own_block_locals=std::mem::take(&mut self.written_only_inside_own_block_locals);","for local in written_only_inside_own_block_locals.drain(){debug_assert_eq!(self.can_const_prop[local],ConstPropMode::OnlyInsideOwnBlock);",
    "self.remove_const(local);}",
    "if cfg!(debug_assertions){for (local,&mode) in self.can_const_prop.iter_enumerated(){match mode{ConstPropMode::FullConstProp=>{}ConstPropMode::NoPropagation|ConstPropMode::OnlyInsideOwnBlock=>{self.ensure_not_propagated(local);}}}}"],`
self.super_basic_block_data(block, data);
let written_only_inside_own_block_locals = self.written_only_inside_own_block_locals;
for (let local of written_only_inside_own_block_locals.drain()) {
    self.tcx.debug_assert_eq(self.can_const_prop.get(local), ConstPropMode.OnlyInsideOwnBlock);
    self.remove_const(local);
}
if (self.tcx.debug_assertions) {
    for (let [local, mode] of self.can_const_prop.iter_enumerated()) {
        switch (mode) {
            case ConstPropMode.FullConstProp: break;
            case ConstPropMode.NoPropagation:
            case ConstPropMode.OnlyInsideOwnBlock: {
                self.ensure_not_propagated(Number(local));
            }
        }
    }
}`);
  out.push("}","");
  const limit=select(t,"const MAX_ALLOC_LIMIT:u64=1024;");
  source.push(limit.join(" "));
  out.push("const MAX_ALLOC_LIMIT = "+limit.at(-2)+";","");
  const mode=item(t,"enum","ConstPropMode");
  select(mode.body,"FullConstProp,OnlyInsideOwnBlock,NoPropagation,");
  source.push(mode.tokens.join(" "),item(t,"struct","CanConstProp").tokens.join(" "));
  out.push(`export enum ConstPropMode { FullConstProp, OnlyInsideOwnBlock, NoPropagation }

class CanConstProp<tcx> extends PlaceVisitor<tcx> {
    constructor(
        readonly can_const_prop: IndexVec<Local, ConstPropMode>,
        readonly found_assignment: DenseBitSet<Local>,
    ) { super(); }`);
  const check=item(implMethods(t,"CanConstProp","check"),"fn","check");
  source.push(check.head.join(" ")+" { "+select(check.body,
    "let mut cpv=CanConstProp{can_const_prop:IndexVec::from_elem(ConstPropMode::FullConstProp,&body.local_decls),found_assignment:DenseBitSet::new_empty(body.local_decls.len()),};",
    "for(local,val)in cpv.can_const_prop.iter_enumerated_mut(){let ty=body.local_decls[local].ty;",
    "match tcx.layout_of(typing_env.as_query_input(ty)){Ok(layout)if layout.size<Size::from_bytes(MAX_ALLOC_LIMIT)=>{}_=>{*val=ConstPropMode::NoPropagation;continue;}}","}",
    "for arg in body.args_iter(){cpv.found_assignment.insert(arg);}cpv.visit_body(body);cpv.can_const_prop").join(" ")+" }");
  out.push(`    static check<tcx>(tcx: TyCtxt<tcx>, body: Body<tcx>): IndexVec<Local, ConstPropMode> {
        let cpv = new CanConstProp<tcx>(
            IndexVec.from_elem(ConstPropMode.FullConstProp, body.local_decls),
            DenseBitSet.new_empty(body.local_decls.length),
        );
        for (let local = 0; local < body.local_decls.length; local++) {
            let ty = body.local_decls[local];
            let layout = tcx.layout_of(ty);
            if (!layout || layout.size >= MAX_ALLOC_LIMIT) {
                cpv.can_const_prop.set(local, ConstPropMode.NoPropagation);
                continue;
            }
        }
        for (let arg of body.args_iter()) {
            cpv.found_assignment.insert(arg);
        }
        cpv.visit_body(body);
        return cpv.can_const_prop;
    }`);
  const can=methods(implMethods(t,"CanConstProp","visit_local"),source,out);
  can("visit_place","(place: LocalPlace<tcx>, context: PlaceContext, loc: Location)",[
    "self.visit_local(place.local,context,loc);"],`
self.visit_local(place.index(), context, loc);`);
  can("visit_local","(local: Local, context: PlaceContext, _: Location)",[
    "match context{|MutatingUse(MutatingUseContext::Call)","|MutatingUse(MutatingUseContext::Store)","=>{if !self.found_assignment.insert(local){match &mut self.can_const_prop[local]{ConstPropMode::OnlyInsideOwnBlock=>{}ConstPropMode::NoPropagation=>{}other@ConstPropMode::FullConstProp=>{","*other=ConstPropMode::OnlyInsideOwnBlock;}}}}",
    "NonMutatingUse(NonMutatingUseContext::SharedBorrow)","=>{","self.can_const_prop[local]=ConstPropMode::NoPropagation;}","}"],`
switch (context) {
    case PlaceContext.Call:
    case PlaceContext.Store: {
        if (!self.found_assignment.insert(local)) {
            switch (self.can_const_prop.get(local)) {
                case ConstPropMode.OnlyInsideOwnBlock: break;
                case ConstPropMode.NoPropagation: break;
                case ConstPropMode.FullConstProp: {
                    self.can_const_prop.set(local, ConstPropMode.OnlyInsideOwnBlock);
                }
            }
        }
        break;
    }
    case PlaceContext.SharedBorrow: {
        self.can_const_prop.set(local, ConstPropMode.NoPropagation);
    }
}`);
  out.push("}");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await knownPanicsFragment()]);
