import {item,matchArms} from "./fragment";
import {select} from "./projection";

export function operationArms(b:string[]){
  const assignments=select(b,
    "hir::ExprKind::Assign(lhs,rhs,_)=>{ExprKind::Assign{lhs:self.mirror_expr(lhs),rhs:self.mirror_expr(rhs)}}",
    "hir::ExprKind::AssignOp(op,lhs,rhs)=>{","ExprKind::AssignOp{op:assign_op(op.node),lhs:self.mirror_expr(lhs),rhs:self.mirror_expr(rhs),}","}");
  const operations=select(b,
    "hir::ExprKind::Binary(op,lhs,rhs)=>{","match op.node{hir::BinOpKind::And=>ExprKind::LogicalOp{op:LogicalOp::And,lhs:self.mirror_expr(lhs),rhs:self.mirror_expr(rhs),},",
    "hir::BinOpKind::Or=>ExprKind::LogicalOp{op:LogicalOp::Or,lhs:self.mirror_expr(lhs),rhs:self.mirror_expr(rhs),},",
    "_=>{let op=bin_op(op.node);ExprKind::Binary{op,lhs:self.mirror_expr(lhs),rhs:self.mirror_expr(rhs),}}}","}",
    "hir::ExprKind::Unary(hir::UnOp::Not,arg)=>{","ExprKind::Unary{op:UnOp::Not,arg:self.mirror_expr(arg)}","}",
    "hir::ExprKind::Unary(hir::UnOp::Neg,arg)=>{","if let hir::ExprKind::Lit(lit)=arg.kind{ExprKind::Literal{lit,neg:true}}else{ExprKind::Unary{op:UnOp::Neg,arg:self.mirror_expr(arg)}}}");
  const tuple=select(b,"hir::ExprKind::Tup(fields)=>ExprKind::Tuple{fields:self.mirror_exprs(fields)},");
  return {assignments,operations,tuple};
}

// MIR has distinct discriminants for operators including checked and
// unchecked arithmetic. Resolve by the actual HIR -> MIR match in rustc.
export function operatorTables(t:string[],source:string[]){
  const out:string[]=[];
  for(const [fn,op] of [["bin_op","BinOp"],["assign_op","AssignOp"]]){
    const f=item(t,"fn",fn);
    select(f.body,"match op {");
    source.push(f.tokens.join(" "));
    out.push("export const "+fn+" = arms<hir."+op+"Kind, "+op+">([");
    for(const {pattern,value} of matchArms(f.body.slice(3,-1))){
      if(pattern[0]==="_" && value[0]==="bug")continue;
      if(pattern.length!==5 || pattern[0]!=="hir" || pattern[2]!==op+"Kind" || value.length!==3 || value[0]!==op)
        throw SyntaxError("THIR "+fn);
      out.push("    [[hir."+op+"Kind."+pattern[4]+"], "+op+"."+value[2]+"],");
    }
    out.push("]);","");
  }
  return out.join("\n").trimEnd();
}

export const assignmentCases=`            case "Assign": {
                let {lhs, rhs} = expr.kind;
                kind = ExprKind.Assign({ lhs: self.mirror_expr(lhs), rhs: self.mirror_expr(rhs) });
                break;
            }
            case "AssignOp": {
                let {op, lhs, rhs} = expr.kind;
                kind = ExprKind.AssignOp({
                    op: assign_op(op.node), lhs: self.mirror_expr(lhs), rhs: self.mirror_expr(rhs),
                });
                break;
            }`;
export const operationCases=`            case "Binary": {
                let {op, lhs, rhs} = expr.kind;
                switch (op.node) {
                    case hir.BinOpKind.And:
                        kind = ExprKind.LogicalOp({
                            op: LogicalOp.And, lhs: self.mirror_expr(lhs), rhs: self.mirror_expr(rhs),
                        });
                        break;
                    case hir.BinOpKind.Or:
                        kind = ExprKind.LogicalOp({
                            op: LogicalOp.Or, lhs: self.mirror_expr(lhs), rhs: self.mirror_expr(rhs),
                        });
                        break;
                    default:
                        kind = ExprKind.Binary({
                            op: bin_op(op.node), lhs: self.mirror_expr(lhs), rhs: self.mirror_expr(rhs),
                        });
                }
                break;
            }
            case "Unary": {
                let arg = expr.kind.operand;
                switch (expr.kind.unop) {
                    case hir.UnOp.Not:
                        kind = ExprKind.Unary({ op: UnOp.Not, arg: self.mirror_expr(arg) });
                        break;
                    case hir.UnOp.Neg:
                        if (arg.kind.tag === "Lit") {
                            kind = ExprKind.Literal({ lit: arg.kind.literal, neg: true });
                        } else {
                            kind = ExprKind.Unary({ op: UnOp.Neg, arg: self.mirror_expr(arg) });
                        }
                        break;
                    default: throw SyntaxError("unsupported unary operation");
                }
                break;
            }`;
