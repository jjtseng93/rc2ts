import {select} from "./projection";
import {ifCase,loopCase,scalarArms,logicalCase,valueCases} from "./mir-into";
import {resolve} from "node:path";
import {item,top,parts} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {modulePath} from "./modules";
import {macroUses} from "./mbe-fragment";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok{
  if(!ok)throw SyntaxError("不支援的 MIR 運算式 "+t.slice(0,55).join(" "));
}
function arm(body:Tokens,name:string,pattern:string){
  for(let i=0;i<body.length;i++){
    if(["{","(","["].includes(body[i])){i=groupEnd(body,i)-1;continue;}
    if(body[i]!=="ExprKind" || body[i+2]!==name || body[i+3]!=="{")continue;
    const end=groupEnd(body,i+3);
    if(body[end]!=="=>" || body[end+1]!=="{" || body.slice(i+4,end-1).join("")!==pattern)continue;
    const stop=groupEnd(body,end+1);
    return {tokens:body.slice(i,stop),body:body.slice(end+2,stop-1)};
  }
  throw SyntaxError(name);
}
function into(t:Tokens,source:string[]){
  const impl=item(t,"impl","Builder"),fn=item(impl.body,"fn","expr_into_dest");
  const b=fn.body,head=b.slice(0,b.indexOf("let",b.indexOf("source_info")));
  check(head.join("")==="letthis=self;letexpr=&this.thir[expr_id];letexpr_span=expr.span;letsource_info=this.source_info(expr_span);",head);
  const start=top(b,"match"),body=b.slice(start+5,groupEnd(b,start+4)-1);
  const scope=arm(body,"Scope","region_scope,hir_id,value"),block=arm(body,"Block","block:ast_block");
  const branches=select(body,
    "ExprKind::If {cond,then,else_opt,if_then_scope}=>{let then_span=this.thir[then].span;", "let condition_scope=this.local_scope();",
    "let (true_block,false_block)=", "this.lower_if_condition(block,cond,LowerIfCondArgs{temp_scope_override:Some(condition_scope),variable_source_info:source_info,declare_let_bindings:DeclareLetBindings::Yes,},).into_block();",
    "this.expr_into_dest(destination,true_block,then)",
    "if let Some(else_expr)=else_opt{false_block=this.expr_into_dest(destination,false_block,else_expr).into_block();}",
    "let join_block=this.cfg.start_new_block();this.cfg.goto(true_block,source_info,join_block);this.cfg.goto(false_block,source_info,join_block);join_block.unit()}");
  const loop=select(body,"ExprKind::Loop{body}=>{let loop_block=this.cfg.start_new_block();this.cfg.goto(block,source_info,loop_block);",
    "let body_block=this.cfg.start_new_block();","let tmp=this.get_unit_temp();let body_block_end=this.expr_into_dest(tmp,body_block,body).into_block();",
    "this.cfg.goto_with_hints(body_block_end,source_info,loop_block,loop_hint_attrs,);","}");
  const {logical,values}=scalarArms(body);
  const call=arm(body,"Call","ty:_,fun,refargs,from_hir_call,fn_span");
  check(scope.body.join("")==="letregion_scope=(region_scope,source_info);this.in_scope(region_scope,LintLevel::Explicit(hir_id),|this|{this.push_coverage_point_for_expr(block,source_info,hir_id);this.expr_into_dest(destination,block,value)})",scope.body);
  check(block.body.join("")==="this.ast_block(destination,block,ast_block,source_info)",block.body);
  check(b.slice(start,start+5).join("")==="matchexpr.kind{",b);
  const steps=parts(call.body,";").filter(p=>p[0]!=="debug");
  const [fun,args,success,moved,terminate,diverge,unit]=steps.map(p=>p.join(""));
  check(steps.length===7 && fun==="letfun=unpack!(block=this.as_local_operand(block,fun))" &&
    args==="letargs:Box<[_]>=args.into_iter().copied().map(|arg|Spanned{node:unpack!(block=this.as_local_call_operand(block,arg)),span:this.thir.exprs[arg].span,}).collect()" &&
    success==="letsuccess=this.cfg.start_new_block()" && moved==="this.record_operands_moved(&args)" &&
    diverge==="this.diverge_from(block)" && unit==="success.unit()",call.body);
  const fields=terminate.match(/^this\.cfg\.terminate\(block,source_info,TerminatorKind::Call\{func:fun,args,unwind:UnwindAction::(Continue|Unreachable),destination,target:Some\(success\),call_source:iffrom_hir_call\{CallSource::(\w+)\}else\{CallSource::(\w+)\},fn_span,\},\)$/);
  check(fields,call.body);
  source.push([...impl.head,"{",...fn.head,"{",...head,...b.slice(start,start+5),...scope.tokens,...block.tokens,...branches,...logical,...loop,
    ...call.tokens.slice(0,call.tokens.length-call.body.length-1),...steps.flatMap((p,i)=>i===steps.length-1?p:[...p,";"]),"}",...values,"} } }"].join(" "));
  return `export class Builder<tcx> extends Base<tcx> {
    expr_into_dest(destination: Place<tcx>, block: BasicBlock, expr_id: ExprId): BlockAnd<void> {
        let self = this;
        let expr = self.thir.exprs.get(expr_id);
        let expr_span = expr.span;
        let source_info = this.source_info(expr_span);
        switch (expr.kind.tag) {
            case "Scope": {
                let { region_scope, hir_id, value } = expr.kind;
                let region = { region_scope, source_info };
                return this.in_scope(region, LintLevel.Explicit(hir_id), () => {
                    this.push_coverage_point_for_expr(block, source_info, hir_id);
                    return this.expr_into_dest(destination, block, value);
                });
            }
            case "Block": {
                let { block: ast_block } = expr.kind;
                return this.ast_block(destination, block, ast_block, source_info);
            }
${ifCase}
${logicalCase}
${loopCase}
            case "Return": case "Continue": case "Break":
                return this.exitScope(expr.kind, block, source_info);
            case "Call": {
                let { fun, args, from_hir_call, fn_span } = expr.kind;
                if (expr.kind.ty === "$unreachable") return this.unreachable(block, source_info);
                let func = unpack(b => block = b, this.as_local_operand(block, fun));
                let operands = args.map(arg => new Argument(
                    unpack(b => block = b, this.as_local_call_operand(block, arg)),
                    this.thir.exprs.get(arg).span,
                ));
                let success = this.cfg.start_new_block();
                this.record_operands_moved(operands);
                this.cfg.terminate(block, source_info, TerminatorKind.Call({
                    func, args: operands,
                    unwind: { tag: "${fields[1]}" },
                    destination, target: success,
                    call_source: from_hir_call ? CallSource.${fields[2]} : CallSource.${fields[3]},
                    fn_span,
                }));
                this.diverge_from(block);
                return BlockAnd.unit(success);
            }
${valueCases}
        }
    }
}`;
}

export async function mirExprFragment(name:"into"|"as_operand",input?:string){
  const path="rustc_mir_build/src/builder/expr/"+name;
  const target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(resolve(import.meta.dir,"../compiler",path+".rs")).text());
  const source=macroUses(t,name==="into"?["Spanned","BlockAnd","Builder","LintLevel"]:["TempLifetime","BlockAnd","Builder","NeedsTemporary","Category","LintLevel"]);
  for(const mod of ["mir","thir"]){
    const use="use rustc_middle::"+mod+"::*;";
    check(t.join("").includes(use.replace(" ","")),t);
    source.push(use);
  }
  const types=name==="into"?"Argument, BlockAnd, LintLevel, unpack, Place, BasicBlock, ExprId, CallSource, TerminatorKind, LogicalOp, DeclareLetBindings, Rvalue, WithRetag":"TempLifetime, BlockAnd, LintLevel, BasicBlock, ExprId, Operand, Category, LocalInfo, NeedsTemporary, Mutability, Place";
  const ts='import { '+types+' } from "'+modulePath(target,resolve(import.meta.dir,"mir-builder"))+'";\n'+
    (name==="into"?'import { Builder as Base } from "../block.partial";\n\n'+into(t,source):'import { Builder as Base } from "../scope.partial";\n\n'+operand(t,source))+"\n";
  return {ts,target,report:checkSimilarity(path+".rs 片段",source.join("\n"),ts)};
}
if(import.meta.main){
  for(const name of ["into","as_operand"] as const){
    const {target,ts,report}=await mirExprFragment(name);
    console.log(report);
    await Bun.write(target,ts);
  }
}

function operand(t:Tokens,source:string[]){
  const impl=item(t,"impl","Builder");
  source.push(impl.head.join(" ")+" {");
  const out=["export abstract class Builder<tcx> extends Base<tcx> {"];
  for(const name of ["local_temp_lifetime","as_local_operand","as_local_call_operand","as_operand","as_call_operand"]){
    const fn=item(impl.body,"fn",name),b=fn.body,s=b.join("");
    source.push(fn.head.join(" ")+" {");
    if(name==="local_temp_lifetime"){
      check(s==="letlocal_scope=self.local_scope();TempLifetime{temp_lifetime:Some(local_scope),backwards_incompatible:None}",b);
      source.push(b.join(" "));
      out.push(`    local_temp_lifetime(): TempLifetime {
        let local_scope = this.local_scope();
        return { temp_lifetime: local_scope, backwards_incompatible: null };
    }`);
    }else if(name.startsWith("as_local")){
      const params=parts(fn.head.slice(3,groupEnd(fn.head,2)-1));
      const id=params[2][0];
      check(/^self\.as_(call_)?operand\(block,self\.local_temp_lifetime\(\),expr(_id)?(,LocalInfo::Boring,NeedsTemporary::Maybe,)?\)$/.test(s),b);
      source.push(b.join(" "));
      out.push(`    ${name}(block: BasicBlock, ${id}: ExprId): BlockAnd<Operand<tcx>> {
        return ${s.replace(",)",")").replaceAll("self.","this.").replaceAll("::",".").replaceAll(",",", ")};
    }`);
    }else{
      const start=top(b,"if"),open=top(b,"{",start+6),end=groupEnd(b,open);
      const scope=b.slice(start,end);
      const recur=scope.join("").match(/this\.(as_(?:call_)?operand\(block,scope,value(?:,local_info,needs_temporary)?\))\}\);\}$/);
      check(recur && recur[1].startsWith(name+"(") && scope.join("").startsWith(
        "ifletExprKind::Scope{region_scope,hir_id,value}=expr.kind{letsource_info=this.source_info(expr.span);letregion_scope=(region_scope,source_info);returnthis.in_scope(region_scope,LintLevel::Explicit(hir_id),|this|{this.push_coverage_point_for_expr(block,source_info,hir_id);"),scope);
      source.push(b.slice(0,b.indexOf("]",b.indexOf("thir"))+2).join(" "),scope.join(" "));
      const call=name==="as_call_operand";
      out.push(`    ${name}(block: BasicBlock, scope: TempLifetime, expr_id: ExprId${call?"":", local_info: LocalInfo<tcx>, needs_temporary: NeedsTemporary"}): BlockAnd<Operand<tcx>> {
        let expr = this.thir.exprs.get(expr_id);
        if (expr.kind.tag === "Scope") {
            let { region_scope, hir_id, value } = expr.kind;
            let source_info = this.source_info(expr.span);
            let region = { region_scope, source_info };
            return this.in_${name}_scope(region, LintLevel.Explicit(hir_id), () => {
                this.push_coverage_point_for_expr(block, source_info, hir_id);
                return this.${recur[1].replaceAll(",",", ")};
            });
        }`);
      if(call){
        const last=b.slice(b.lastIndexOf("this"));
        check(last.join("")==="this.as_operand(block,scope,expr_id,LocalInfo::Boring,NeedsTemporary::Maybe)",last);
        source.push(last.join(" "));
        out.push("        return "+last.join("").replaceAll("::",".").replaceAll(",",", ")+";");
      }else{
        const match=top(b,"match",end),rest=b.slice(match+3,-1);
        const condition=rest.join("").match(/Mutability::(Mut|Not)\)\);if!matches!/);
        check(condition && rest.join("").includes("block.and(Operand::Constant(Box::new(constant)))") &&
          rest.join("").endsWith("block.and(Operand::Move(Place::from(operand)))}"),rest);
        const pos=rest.indexOf("if",rest.indexOf("as_temp"));
        check(pos>0 && rest.slice(0,pos).join("")==="Category::Constantifmatches!(needs_temporary,NeedsTemporary::No)||!expr.ty.needs_drop(this.tcx,this.typing_env())=>{letconstant=this.as_constant(expr);block.and(Operand::Constant(Box::new(constant)))}Category::Constant|Category::Place|Category::Rvalue(..)=>{letoperand=unpack!(block=this.as_temp(block,scope,expr_id,Mutability::"+condition[1]+"));",rest);
        source.push(b.slice(end,top(b,";",end)+1).join(" "),b.slice(match,match+3).join(" "),
          rest.slice(0,pos).join(" "),rest.slice(rest.lastIndexOf("block")).join(" "),"}");
        out.push(`        let category = Category.of(expr.kind);
        if (category === Category.Constant) {
            let constant = this.as_constant(expr);
            return BlockAnd.and(block, Operand.Constant(constant));
        }
        let temp = this.as_temp(block, scope, expr_id, Mutability.${condition[1]});
        block = temp.block;
        let operand = temp.value;
        return BlockAnd.and(block, Operand.Move(Place.from(operand)));`);
      }
      out.push("    }");
    }
    source.push("}");
  }
  source.push("}");
  return out.join("\n")+"\n}";
}
