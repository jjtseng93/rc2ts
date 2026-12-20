// Value-producing matches on unit variants. Tuple payload bindings are
// handled separately by record-patterns, using the same nominal types.
import {indent,stringToken,type Expression} from "./record-code";
import {pathAt} from "./record-fields";
import type {RecordFunctions} from "./record-functions";
import {type Ref,underlying} from "./record-schema";
import {groupEnd,identifierToken} from "./rust";
import {parts,type Row} from "./item-syntax";

type Arm={tests:string[];value:string};
type Selection={key:string;arms:Arm[];type:Ref};

function patterns(code:RecordFunctions,input:Row,arg:Expression,remaining:Set<string>){
  const def=underlying(arg.type).def,tests:string[]=[];
  if(!input.length||!def?.choices)throw SyntaxError("expected enum patterns");
  for(let i=0;i<input.length;){
    if(i&&input[i]!=="|")throw SyntaxError("expected | in match");
    if(input[i]==="|")i++;
    const {path,end}=pathAt(input,i),id=path.at(-1)!,variant=def.choices.get(id);
    if(path.length<2||!variant||variant.tuple||variant.fields||!remaining.delete(id)||
        code.binding(path.slice(0,-1))!==def)throw SyntaxError("unexpected or duplicate enum pattern "+id);
    tests.push(code.expr(input.slice(i,end),arg.type).code);
    i=end;
  }
  return tests;
}

export function matches(code:RecordFunctions,row:Row){
  const args=parts(row,true);
  if(!code.scope.prelude("matches")||args.length!==2||args[0].length!==1||!code.locals.has(args[0][0]))
    throw SyntaxError("unsupported matches! input");
  const arg=code.expr(args[0]),def=underlying(arg.type).def;
  const tests=patterns(code,args[1],arg,new Set(def?.choices?.keys()));
  return tests.map(t=>arg.code+" === "+t).join(" || ");
}

function neverArm(code:RecordFunctions,row:Row){
  if(row[0]!=="unreachable"||row[1]!=="!"||row[2]!=="("||groupEnd(row,2)!==row.length||
      !code.scope.prelude("unreachable"))return;
  const message=row.length===5?stringToken(row[3]):undefined;
  if(message===undefined||/[{}]/.test(message))throw SyntaxError("expected plain unreachable message");
  return code.use("unreachable",true)+"("+JSON.stringify(message)+")";
}

export function selection(code:RecordFunctions,row:Row,expected?:Ref):Selection{
  if(row[0]!=="match"||!identifierToken(row[1])||row[2]!=="{"||groupEnd(row,2)!==row.length||
      !code.locals.has(row[1]))throw SyntaxError("expected match on an enum variable");
  const arg=code.expr([row[1]]),def=underlying(arg.type).def;
  if(!def?.choices)throw SyntaxError("expected enum in match");
  const remaining=new Set(def.choices.keys()),arms:Arm[]=[];
  let type=expected;
  for(let i=3;i<row.length-1;){
    const arrow=row.indexOf("=>",i);
    if(arrow<=i||!remaining.size)throw SyntaxError("unreachable or malformed match arm");
    const input=row.slice(i,arrow);
    const skip=input.length===1&&input[0]==="_";
    const tests=skip?[]:patterns(code,input,arg,remaining);
    if(skip)remaining.clear();
    i=arrow+1;
    const begin=i;
    let expr:Row;
    // A comma may be omitted after a block or a nested match.
    if(row[i]==="{"){
      i=groupEnd(row,i);
      expr=row.slice(begin+1,i-1);
    }else if(row[i]==="match"&&row[i+2]==="{"){
      i=groupEnd(row,i+2);
      expr=row.slice(begin,i);
    }else{
      while(i<row.length-1&&row[i]!==",")i=["(","[","{"].includes(row[i])?groupEnd(row,i):i+1;
      expr=row.slice(begin,i);
    }
    if(row[i]===",")i++;
    const never=neverArm(code,expr);
    if(never){arms.push({tests,value:never});continue;}
    const result=code.expr(expr,type);
    type??=result.type;
    arms.push({tests,value:result.code});
  }
  if(!type||remaining.size||!arms.length)throw SyntaxError("non-exhaustive or untyped enum match");
  return {type,arms,key:arg.code};
}

export function matchReturns({key,arms}:Selection){
  const lines=arms.map(arm=>(arm.tests.length?arm.tests.map(t=>"case "+t+":").join(" "):"default:")+
    " return "+arm.value+";");
  return "switch ("+key+") {\n"+indent(lines.join("\n"))+"\n}";
}

// In expression position preserve short-circuit evaluation. The scrutinee
// is a local, and exhaustiveness was checked before selecting the last arm.
export function matchExpression({key,arms,type}:Selection):Expression{
  const lines=arms.slice(0,-1).map(a=>a.tests.map(t=>key+" === "+t).join(" || ")+" ? "+a.value+" :");
  lines.push(arms.at(-1)!.value);
  return {code:"("+lines.join("\n    ")+")",type};
}
