import {select} from "./projection";

export function scalarArms(body:string[]){
  const logical=select(body,
    "ExprKind::LogicalOp{op,lhs,rhs}=>{let condition_scope=this.local_scope();let source_info=this.source_info(expr.span);let(true_block,false_block)=",
    "this.lower_if_condition(block,lhs,LowerIfCondArgs{temp_scope_override:Some(condition_scope),variable_source_info:source_info,declare_let_bindings:DeclareLetBindings::LetNotPermitted,},)",";",
    "let(short_circuit_block,short_circuit_value,continue_block)=match op{LogicalOp::And=>(false_block,false,true_block),LogicalOp::Or=>(true_block,true,false_block),};",
    "this.cfg.push_assign_constant(short_circuit_block,source_info,destination,ConstOperand{span:expr.span,user_ty:None,const_:Const::from_bool(this.tcx,short_circuit_value),},);",
    "let mut rhs_block=this.expr_into_dest(destination,continue_block,rhs).into_block();","let join_block=this.cfg.start_new_block();this.cfg.goto(rhs_block,source_info,join_block);this.cfg.goto(short_circuit_block,source_info,join_block);join_block.unit()}");
  const values=select(body,
    "ExprKind::Assign{..}|ExprKind::AssignOp{..}=>{block=this.stmt_expr(block,expr_id,None).into_block();","block.unit()}",
    "ExprKind::VarRef{..}","=>{","let place=unpack!(block=this.as_place(block,expr_id));let rvalue=Rvalue::Use(this.consume_by_copy_or_move(place),WithRetag::Yes);this.cfg.push_assign(block,source_info,destination,rvalue);block.unit()}",
    "ExprKind::Unary{..}|ExprKind::Binary{..}","|ExprKind::Tuple{..}","|ExprKind::Literal{..}","|ExprKind::ZstLiteral{..}","=>{",
    "let rvalue=unpack!(block=this.as_local_rvalue(block,expr_id));this.cfg.push_assign(block,source_info,destination,rvalue);block.unit()}");
  return {logical,values};
}

export const logicalCase=`            case "LogicalOp": {
                let {op, lhs, rhs} = expr.kind;
                let condition_scope = this.local_scope();
                let source_info = this.source_info(expr.span);
                let [true_block, false_block] = this.lower_if_condition(block, lhs, {
                    temp_scope_override: condition_scope,
                    variable_source_info: source_info,
                    declare_let_bindings: DeclareLetBindings.LetNotPermitted,
                });
                let [short_circuit_block, short_circuit_value, continue_block] = op === LogicalOp.And
                    ? [false_block, false, true_block] as const
                    : [true_block, true, false_block] as const;
                this.cfg.push_assign_constant(short_circuit_block, source_info, destination, {
                    span: expr.span, user_ty: null, const_: {ty: "bool", value: String(short_circuit_value)},
                });
                let rhs_block = this.expr_into_dest(destination, continue_block, rhs).block;
                let join_block = this.cfg.start_new_block();
                this.cfg.goto(rhs_block, source_info, join_block);
                this.cfg.goto(short_circuit_block, source_info, join_block);
                return BlockAnd.unit(join_block);
            }`;

export const valueCases=`            case "Assign": case "AssignOp": {
                block = this.stmt_expr(block, expr_id, null).block;
                return BlockAnd.unit(block);
            }
            case "VarRef": {
                let left = this.as_place(block, expr_id);
                block = left.block;
                let place = left.value;
                let rvalue = Rvalue.Use(this.consume_by_copy_or_move(place), WithRetag.Yes);
                this.cfg.push_assign(block, source_info, destination, rvalue);
                return BlockAnd.unit(block);
            }
            case "Unary": case "Binary": case "Tuple": case "Literal": case "ZstLiteral": {
                let rvalue = unpack(b => block = b, this.as_local_rvalue(block, expr_id));
                this.cfg.push_assign(block, source_info, destination, rvalue);
                return BlockAnd.unit(block);
            }`;

export const ifCase=`            case "If": {
                let {cond, then, else_opt} = expr.kind;
                let then_span = this.thir.exprs.get(then).span;
                let condition_scope = this.local_scope();
                let [true_block, false_block] = this.lower_if_condition(block, cond, {
                    temp_scope_override: condition_scope,
                    variable_source_info: this.source_info(then_span),
                    declare_let_bindings: DeclareLetBindings.LetNotPermitted,
                });
                true_block = this.expr_into_dest(destination, true_block, then).block;
                if (else_opt !== null) {
                    let else_expr = else_opt;
                    false_block = this.expr_into_dest(destination, false_block, else_expr).block;
                }
                let join_block = this.cfg.start_new_block();
                this.cfg.goto(true_block, source_info, join_block);
                this.cfg.goto(false_block, source_info, join_block);
                return BlockAnd.unit(join_block);
            }`;
export const loopCase=`            case "Loop": {
                let {body} = expr.kind;
                let loop_block = this.cfg.start_new_block();
                this.cfg.goto(block, source_info, loop_block);
                let body_block = this.cfg.start_new_block();
                this.cfg.goto(loop_block, source_info, body_block);
                let exit = this.cfg.start_new_block();
                this.enterLoop(loop_block, exit, destination);
                let tmp = this.temp("()", expr_span);
                let body_block_end = this.expr_into_dest(tmp, body_block, body).block;
                this.cfg.goto(body_block_end, source_info, loop_block);
                this.leaveLoop();
                return BlockAnd.unit(exit);
            }
`;
