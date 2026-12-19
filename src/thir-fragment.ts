import {select} from "./projection";
import {irTypes,fields,ty} from "./ir-types";
import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok{
  if(!ok)throw SyntaxError("不支援的 THIR 定義 "+t.slice(0,50).join(" "));
}
export async function thirFragment(input?:string){
  const path="rustc_middle/src/thir",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const source=macroUses(t,["hir","IndexVec","UnrollAttr","HirId","Span","region","FnSig","Ty","FxIndexMap","ThinVec","CanonicalUserType","BinOp","UnOp","AssignOp","BindingMode","Symbol","CanonicalUserTypeAnnotation"]);
  const out=['import { hir, ExprVec, StmtVec, IndexVec, UnrollAttr, HirId, Span, region, FnSig, Ty, FxIndexMap, ThinVec, CanonicalUserType, Option, Box, CanonicalUserTypeAnnotation, ty, Vec, BindingMode, Symbol, BinOp, UnOp, AssignOp, bool, Id } from "'+modulePath(target,resolve(import.meta.dir,"thir"))+'";',""];
  const macro=item(t,"macro_rules","!"),rule=macro.body;
  check(macro.head.includes("thir_with_elements"),macro.head);
  const expansion=rule.slice(rule.indexOf("=>",groupEnd(rule,0))+2,-1);
  const args=parts(item(t,"thir_with_elements","!").body);
  const entries=args.map(a=>{
    check(a[1]===":" && a[3]==="=>" && a.at(-2)==="=>",a);
    return {name:a[0],id:a[2],value:a.slice(4,-2)};
  });
  // Expand the two repetitions used in the struct and its constructor.
  function expand(body:Tokens){
    const at=body.indexOf("$"),end=groupEnd(body,at+1);
    check(at>=0 && body[end]==="*",body);
    const pattern=body.slice(at+2,end-1);
    const expanded=entries.flatMap(({name,id,value})=>pattern.flatMap((token,i)=>{
      if(token==="$")return [];
      if(pattern[i-1]!=="$")return [token];
      if(token==="name")return [name];
      if(token==="id")return [id];
      check(token==="value",pattern);
      return value;
    }));
    return [...body.slice(0,at),...expanded,...body.slice(end+1)];
  }
  for(const {id} of entries){
    source.push("pub struct "+id+" {}");
    out.push("export type "+id+' = Id<"'+id+'">;');
  }
  const def=item(expansion,"struct","Thir"),impl=item(expansion,"impl","Thir"),init=item(impl.body,"fn","new");
  const data=expand(def.body),newBody=expand(init.body);
  source.push([...def.head,"{",...data,"}",...impl.head,"{",...init.head,"{",...newBody,"} }"].join(" "));
  const values=parts(newBody.slice(2,-1));
  check(values.length===entries.length+2 && values[0].join("")==="body_type",newBody);
  out.push("","export interface Thir<tcx> {",...fields(data).map(f=>"    "+f+","),"}","",
    "export const Thir = {","    new<tcx>(body_type: BodyTy<tcx>): Thir<tcx> {","        return {");
  for(const value of values){
    check(value.length===1 || /^\w+:(FxIndexMap::default|IndexVec::new)\(\)$/.test(value.join("")),value);
    const init=value.join("").replace(":",": ").replace("::",".");
    out.push("            "+(value[0]==="exprs"?init.replace("IndexVec.new","ExprVec.new"):value[0]==="stmts"?init.replace("IndexVec.new","StmtVec.new"):init)+",");
  }
  out.push("        };","    }","};","");
  const {record,enumeration}=irTypes(t,source,out);
  enumeration("BodyTy",["Const","Fn","GlobalAsm"]);
  record("Param");
  record("Block");
  enumeration("BlockSafety",["Safe","BuiltinUnsafe","ExplicitUnsafe"]);
  record("Stmt");
  enumeration("StmtKind",["Expr","Let"]);
  source.push(select(t,"pub struct LocalVarId(pub HirId);").join(" "));
  out.push("export type LocalVarId = HirId;","");
  record("Expr");
  enumeration("ExprKind",["Scope","If","Loop","Break","Continue","Return","Call","Binary","LogicalOp","Unary","Block","Assign","AssignOp","VarRef","Tuple","Literal","ZstLiteral"]);
  const alias=top(t,"UserTy"),end=top(t,";",alias);
  check(t[alias-1]==="type" && t[alias+5]==="=",t.slice(alias-1,end));
  source.push(t.slice(alias-1,end+1).join(" "));
  out.push("type UserTy<tcx> = "+ty(t.slice(alias+6,end))+";","");
  record("Arm");
  const logical=item(t,"enum","LogicalOp");
  if(logical.body.join("")!=="And,Or,")throw SyntaxError("LogicalOp");
  source.push(logical.tokens.join(" "));
  out.push("export enum LogicalOp { And, Or }","");
  record("PatExtra");
  record("Pat");
  record("Ascription");
  enumeration("PatKind",["Missing","Wild","Binding"]);
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 展開後片段",source.join("\n"),ts);
  return {target,ts,report};
}
if(import.meta.main){
  const {target,ts,report}=await thirFragment();
  console.log(report);
  await Bun.write(target,ts);
}
