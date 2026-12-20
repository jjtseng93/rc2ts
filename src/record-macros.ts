import {parts,type Row} from "./item-syntax";
import {importRules} from "./macro-imports";
import {indent,stringToken,type Expression} from "./record-code";
import {memberName} from "./record-fields";
import type {RecordFunctions} from "./record-functions";
import {ref,type Ref} from "./record-schema";
import {groupEnd,tsName} from "./rust";

export type StringMacro={name:string;many:boolean;type:Ref};
const strings=()=>ref("[]",[ref("str")]);

// Every captured argument must be a string literal. A repeated capture
// would otherwise observe a different number or order of side effects.
export function stringMacroCall(macro:StringMacro,input:Row):Expression{
  const args=parts(input,true);
  if(!args.length||!macro.many&&args.length!==1||input.at(-1)===",")
    throw SyntaxError("invalid repetition count for "+macro.name);
  const values=args.map(p=>{
    const text=p.length===1?stringToken(p[0]):undefined;
    if(text===undefined)throw SyntaxError("macro requires string literals "+macro.name);
    return JSON.stringify(text);
  });
  return {code:macro.name+"("+values.join(", ")+")",type:macro.type};
}

function value(code:RecordFunctions,row:Row,param:string,id:string):string{
  if(row.length===2&&row[0]==="$"&&row[1]===param)return id;
  if(row.length===1&&stringToken(row[0])!==undefined)return JSON.stringify(stringToken(row[0]));
  if(row[0]!=="concat"||row[1]!=="!"||row[2]!=="("||groupEnd(row,2)!==row.length||
      !code.scope.prelude("concat")||code.macros.has("concat"))
    throw SyntaxError("expected a literal, capture or concat! in macro");
  const args=parts(row.slice(3,-1),true).map(p=>value(code,p,param,id));
  return code.use("concat",true)+"("+args.join(", ")+")";
}

function slice(code:RecordFunctions,row:Row,param:string):Expression{
  if(row[0]!=="&"||row[1]!=="["||groupEnd(row,1)!==row.length)
    throw SyntaxError("expected borrowed slice in macro");
  const body=parts(row.slice(2,-1),true).map(p=>{
    const comments=p.filter(t=>t.startsWith("//"));
    const item=value(code,p.filter(t=>!t.startsWith("//")),param,tsName(param));
    return [...comments,item+","].join("\n");
  });
  return {code:"[\n"+indent(body.join("\n"))+"\n]",type:strings()};
}

function repetition(code:RecordFunctions,row:Row,param:string){
  if(row.slice(2,7).join(" ")!=="= & [ $ ("||row.slice(-4).join(" ")!==") , + ]"||
      groupEnd(row,6)!==row.length-3)throw SyntaxError("unsupported macro repetition");
  const key=memberName(row[1]),name=tsName(key);
  if(code.locals.has(key))throw SyntaxError("duplicate macro binding "+key);
  const capture=value(code,row.slice(7,-4),param,"$item");
  const source=tsName(param)+(capture==="$item"?"":".map($item => "+capture+")");
  code.locals.set(key,{type:strings(),code:name});
  return "const "+name+" = "+source+";";
}

// A block macro may construct a table using the same statements, imports
// and mutable borrow rules as the function in which it is defined.
function block(code:RecordFunctions,row:Row,param:string){
  if(row[0]!=="{"||groupEnd(row,0)!==row.length)throw SyntaxError("expected block in macro");
  const outer=code.locals,lines:string[]=[];
  code.locals=new Map(code.constants);
  code.locals.set(param,{type:strings(),code:tsName(param)});
  try{
    let start=1;
    for(let i=start;i<row.length-1;i++){
      if(["(","[","{"].includes(row[i])){i=groupEnd(row,i)-1;continue;}
      if(row[i]!==";")continue;
      const stmt=row.slice(start,i).filter(t=>{
        if(!t.startsWith("//"))return true;
        lines.push(t);return false;
      });
      lines.push(stmt[0]==="let"&&stmt.includes("$")?repetition(code,stmt,param):code.statement(stmt));
      start=i+1;
    }
    const tail=code.expr(row.slice(start,-1));
    lines.push("return "+tail.code+";");
    return {code:"{\n"+indent(lines.join("\n"))+"\n}",type:tail.type};
  }finally{code.locals=outer;}
}

export function stringMacro(code:RecordFunctions,row:Row){
  if(row[1]!=="!"||row[3]!=="{"||groupEnd(row,3)!==row.length)
    throw SyntaxError("unsupported local macro");
  const key=memberName(row[2]),name=tsName(key);
  const rules=importRules(row.slice(4,-1),true);
  if(rules.length!==1||code.macros.has(key)||code.locals.has(key)||code.functions.has(key)||code.imports.has(name))
    throw SyntaxError("unsupported local macro "+key);
  const {pattern,expansion}=rules[0];
  const many=pattern[1]==="(",param=memberName(pattern[many?3:1]);
  const syntax=many?"$ ( $ "+param+" : expr ) , +":"$ "+param+" : literal";
  if(pattern.join(" ")!==syntax||param==="concat"||key==="concat")
    throw SyntaxError("unsupported string macro pattern");
  const result=many?block(code,expansion,param):slice(code,expansion,param);
  code.macros.set(key,{name,many,type:result.type});
  const arg=(many?"...":"")+tsName(param)+": "+code.use("str")+(many?"[]":"");
  return "const "+name+" = ("+arg+") => "+result.code+";";
}
