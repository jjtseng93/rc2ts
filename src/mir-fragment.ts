import {resolve} from "node:path";
import {irTypes,ty,fields} from "./ir-types";
import {groups,item,matchArms,parts} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";
import {select} from "./projection";

async function fragment(path:string,names:string[],extra:string[],input?:string){
  const file=resolve(import.meta.dir,"../compiler",path+".rs");
  const target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const source=macroUses(t,names);
  const out=['import { '+names.concat(extra).join(", ")+' } from "'+modulePath(target,resolve(import.meta.dir,path.endsWith("cfg")?"mir-cfg":"mir"))+'";',""];
  function finish(){
    const ts=out.join("\n");
    return {target,ts,report:checkSimilarity(path+".rs 片段",source.join("\n"),ts)};
  }
  return {t,source,out,finish};
}

export async function mirSyntax(input?:string){
  const {t,source,out,finish}=await fragment("rustc_middle/src/mir/syntax",
    ["UnrollAttr","Span","Spanned","ThinVec","BasicBlock","Const","Local","List","UserTypeAnnotationIndex","IndexVec","FieldIdx"],["Option","Box","PlaceElem","arms","SwitchTargets","bool","Ty"],input);
  const {record,enumeration}=irTypes(t,source,out);
  function units(name:string){
    const def=item(t,"enum",name);
    if(parts(def.body).some(v=>v.length!==1))throw SyntaxError(name);
    source.push(def.tokens.join(" "));
    out.push("export enum "+name+" { "+parts(def.body).flat().join(", ")+" }","");
  }
  enumeration("StatementKind",["Assign","StorageLive","StorageDead"]);
  units("WithRetag");
  units("CallSource");
  units("UnwindTerminateReason");
  enumeration("TerminatorKind",["Goto","SwitchInt","Return","Unreachable","Call","Assert"]);
  enumeration("UnwindAction",["Continue","Unreachable","Terminate","Cleanup"]);
  enumeration("AssertKind",["Overflow","OverflowNeg","DivisionByZero","RemainderByZero"],{Overflow:["op","lhs","rhs"]});
  source.push(select(t,"pub type AssertMessage<'tcx>=AssertKind<Operand<'tcx>>;").join(" "));
  out.push("export type AssertMessage<tcx> = AssertKind<Operand<tcx>>;","");
  record("Place");
  enumeration("Operand",["Copy","Move","Constant"]);
  record("ConstOperand");
  enumeration("Rvalue",["Use","Cast","BinaryOp","UnaryOp","Aggregate"],{
    Use:["operand","retag"],Cast:["kind","operand","ty"],BinaryOp:["op","operands"],UnaryOp:["op","operand"],Aggregate:["kind","operands"]
  });
  enumeration("CastKind",["IntToInt"]);
  enumeration("AggregateKind",["Tuple"]);
  units("UnOp");
  units("BinOp");
  units("AssignOp");
  const conversion=groups(t,"impl","From").find(v=>v.head.join("")==="implFrom<AssignOp>forBinOp")!;
  const from=item(conversion.body,"fn","from");
  if(from.body.slice(0,3).join("")!=="matchop{")throw SyntaxError("AssignOp");
  source.push(conversion.tokens.join(" "));
  out.push("export const from_assign_op = arms<AssignOp, BinOp>([");
  for(const {pattern,value} of matchArms(from.body.slice(3,-1))){
    if(pattern[0]!=="AssignOp" || value[0]!=="BinOp" || pattern.length!==3 || value.length!==3)throw SyntaxError("AssignOp conversion");
    out.push("    [[AssignOp."+pattern[2]+"], BinOp."+value[2]+"],");
  }
  out.push("]);","");
  return finish();
}

function signature(head:string[],generic=""){
  const start=head.indexOf("("),end=groupEnd(head,start);
  const params=parts(head.slice(start+1,end-1)).filter(p=>!p.includes("self"));
  const sig=head[start-1]+generic+"("+fields(params.flatMap(p=>[...p,","])).join(", ")+")";
  if(head.length===end)return sig;
  if(head[end]!=="->")throw SyntaxError(head.join(" "));
  const result=ty(head.slice(end+1).filter(x=>x!=="&" && x!=="mut"));
  return sig+": "+result;
}

export async function mirBlocks(input?:string){
  const {t,source,out,finish}=await fragment("rustc_middle/src/mir/mod",["Span","ThinVec"],
    ["SourceScope","OUTERMOST_SOURCE_SCOPE","Statement","StmtDebugInfos","Terminator","bool"],input);
  const {record}=irTypes(t,source,out);
  for(const name of ["SourceInfo","BasicBlockData"]){
    record(name);
    const impl=item(t,"impl",name);
    source.push(impl.head.join(" ")+" {");
    out.push("export const "+name+" = {");
    for(const method of name==="SourceInfo"?["outermost"]:["new","new_stmts"]){
      const fn=item(impl.body,"fn",method);
      source.push(fn.tokens.join(" "));
      const body=fn.body.join("");
      if(!body.startsWith(name+"{") && !body.startsWith(name+"::new_stmts("))throw SyntaxError(body);
      const expr=body.replace(name+"{","{").replaceAll("::",".").replaceAll(",",", ").replaceAll(/:(?!:)/g,": ");
      out.push("    "+signature(fn.head,name==="SourceInfo"?"":"<tcx>").replace(": Self",": "+name)+" {",
        "        return "+expr+";","    },");
    }
    source.push("}");
    out.push("};","");
  }
  return finish();
}

function cfgExpression(tokens:string[]){
  const expr=tokens.join("").replace(".unwrap()","").replace(/^&(?:mut)?/,"").replace(/^self\./,"this.")
    .replaceAll("::",".").replaceAll(",",", ").replaceAll(/\[(\w+)\]/g,".get($1)")
    .replace(/TerminatorKind\.Goto\{(.+)\}/,"TerminatorKind.Goto({ $1 })");
  if(!/^this\.[\w.(),: "{}]+$/.test(expr))throw SyntaxError(expr);
  return expr;
}
export async function mirCfg(input?:string){
  const {t,source,out,finish}=await fragment("rustc_mir_build/src/builder/cfg",
    ["Either","UnrollAttr","ThinVec","IndexVec","CFGBlock","UnterminatedBlockData"],
    ["BasicBlock","BlockVec","FinalVec","BasicBlockData","SourceInfo","Terminator","TerminatorKind","Statement","StatementKind","Place","Rvalue","WithRetag","Constant","ConstOperand"],input);
  source.push(select(t,"use rustc_middle::mir::*;").join(" "));
  const impl=item(t,"impl","CFG");
  source.push(impl.head.join(" ")+" {");
  out.push("export class CFG<tcx> {","    basic_blocks = new BlockVec<BasicBlock, CFGBlock<tcx>>();","");
  for(const method of ["block_data","block_data_mut","assert_terminator","assert_terminator_mut",
    "statements_mut","into_basic_blocks","start_new_block","start_new_cleanup_block","push","push_assign","push_assign_constant","terminate","goto","goto_with_hints"]){
    const fn=item(impl.body,"fn",method);
    const body=method==="terminate"?fn.body.slice(fn.body.indexOf("let")):method==="push"?select(fn.body,"self.statements_mut(block).push(statement);"):fn.body;
    source.push([...fn.head,"{",...body,"}"].join(" "));
    out.push("    "+signature(fn.head)+" {");
    if(method==="statements_mut"){
      select(body,"match &mut self.basic_blocks[blk]{CFGBlock::Left(bb)=>&mut bb.statements,CFGBlock::Right(bb)=>&mut bb.statements,}");
      out.push("        let bb = this.basic_blocks.get(blk);",
        "        return bb.is_left() ? bb.left().statements : bb.right().statements;");
    }else if(method==="push"){
      out.push("        this.statements_mut(block).push(statement);");
    }else if(method==="push_assign"){
      select(body,"self.push(block,Statement::new(source_info,StatementKind::Assign(Box::new((place,rvalue)))),);");
      out.push("        this.push(block, Statement.new(source_info, StatementKind.Assign([place, rvalue])));");
    }else if(method==="push_assign_constant"){
      select(body,"self.push_assign(block,source_info,temp,Rvalue::Use(Operand::Constant(Box::new(constant)),WithRetag::Yes),);");
      out.push("        this.push_assign(block, source_info, temp, Rvalue.Use(new Constant(constant), WithRetag.Yes));");
    }else if(method==="terminate"){
      const [take,set,ret]=parts(body,";");
      if(take.join("")!=="letUnterminatedBlockData{statements,is_cleanup}=self.block_data_mut(block).as_mut().right().unwrap()" ||
        set.join("")!=="*self.block_data_mut(block)=Either::Left(BasicBlockData::new_stmts(std::mem::take(statements),Terminator{source_info,kind},*is_cleanup,))")
        throw SyntaxError(body.join(" "));
      out.push("        let { statements, is_cleanup } = "+cfgExpression(take.slice(take.indexOf("=")+1))+";",
        "        this.block_data_mut(block).replace(Either.Left(BasicBlockData.new_stmts<tcx>(",
        "            statements, { source_info, kind }, is_cleanup,","        )));","        return "+cfgExpression(ret)+";");
    }else if(method==="into_basic_blocks"){
      if(body.join("")!=="self.basic_blocks.into_iter().map(|bb|bb.left().unwrap()).collect()")throw SyntaxError(method);
      out.push("        const blocks = new FinalVec<BasicBlock, BasicBlockData<tcx>>();",
        "        for (const bb of this.basic_blocks.raw) blocks.push(bb.left());","        return blocks;");
    }else out.push("        return "+cfgExpression(body)+";");
    out.push("    }","");
  }
  source.push("}");
  out.push("}","");
  return finish();
}

if(import.meta.main){
  for(const generate of [mirSyntax,mirBlocks,mirCfg]){
    const {target,ts,report}=await generate();
    console.log(report);
    await Bun.write(target,ts);
  }
}
