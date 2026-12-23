// Infer a column once across the whole array, including width suffixes
// outside its first row. Rust checks even literals in unreachable rows.
import {parts,type Row} from "./item-syntax";
import {groupEnd,tsName} from "./rust";
import {indent,stringToken,type Expression} from "./record-code";
import {memberName} from "./record-fields";
import type {RecordFunctions} from "./record-functions";
import {ref,sameType,underlying,type Ref} from "./record-schema";
import {typedIntegerText} from "./package-constants";

function column(rows:Row[]){
  if(rows.every(v=>v.length===1&&stringToken(v[0])!==undefined))return ref("str");
  if(rows.every(v=>v.length===1&&["false","true"].includes(v[0])))return ref("bool");
  const width=rows.map(v=>/([ui](?:8|16|32|64))$/.exec(v.at(-1)!)?.[1]).find(Boolean)??"i32";
  return ref(width);
}
function literal(code:RecordFunctions,row:Row,t:Ref){
  if(t.name==="str"||t.name==="bool")return code.expr(row,t).code;
  const negative=row[0]==="-",token=row.at(-1);
  if(!token||row.length!==1+Number(negative))throw SyntaxError("expected a single integer literal");
  const value=typedIntegerText(token,t.name,negative);
  if(value===undefined)throw SyntaxError("invalid "+t.name+" literal "+token);
  return value;
}
function tuple(row:Row){
  if(row[0]!=="("||groupEnd(row,0)!==row.length||!row.includes(","))
    throw SyntaxError("expected tuple");
  return parts(row.slice(1,-1),true);
}
export function literalIteration(code:RecordFunctions,row:Row,start:number){
  const pattern=start+1,isTuple=row[pattern]==="(";
  const at=isTuple?groupEnd(row,pattern):pattern+1;
  if(row[at]!=="in"||row[at+1]!=="[")throw SyntaxError("expected a literal array");
  const params=isTuple?tuple(row.slice(pattern,at)):[[row[pattern]]];
  const open=groupEnd(row,at+1);
  if(row[open]!=="{")throw SyntaxError("expected a loop body");
  const end=groupEnd(row,open),items=parts(row.slice(at+2,open-1),true);
  const rows=items.map(p=>isTuple?tuple(p):[p]);
  if(!rows.length||!params.length||rows.some(r=>r.length!==params.length))
    throw SyntaxError("missing or mismatched array elements");
  const types=params.map((_,i)=>column(rows.map(r=>r[i])));
  const outer=code.locals,macros=code.macros,seen=new Set<string>();
  code.locals=new Map(outer);
  code.macros=new Map(macros);
  try{
    const names=params.map((p,i)=>{
      const mutable=p[0]==="mut",key=memberName(p.at(-1)!);
      if(p.length!==1+Number(mutable)||seen.has(key)||code.constants.has(key)||code.macros.has(key))
        throw SyntaxError("invalid loop binding "+key);
      seen.add(key);
      // A for..of declaration would hide an outer name on its RHS.
      const id=(outer.has(key)?"$"+outer.get(key)!.code:tsName(key));
      code.locals.set(key,{type:types[i],code:id,mutable});
      return id;
    });
    const vector=(values:Row)=>isTuple?"["+values.join(", ")+"]":values[0];
    const values=rows.map(r=>vector(r.map((p,i)=>literal(code,p,types[i]))));
    const fields=types.map(t=>t.name==="u64"?"bigint":t.name==="str"?"string":t.name==="bool"?"boolean":"number");
    const annotation=new Set(fields).size>1?" satisfies ["+fields.join(", ")+"][]":"";
    const body=code.body(row.slice(open+1,end-1));
    const decl=params.some(p=>p[0]==="mut")?"let ":"const ";
    return {end,code:"for ("+decl+vector(names)+" of ["+values.join(", ")+"]"+annotation+") {\n"+indent(body)+"\n}"};
  }finally{
    code.locals=outer;code.macros=macros;
  }
}

export function nonzeroMethod(code:RecordFunctions,row:Row,expected?:Ref):Expression|undefined{
  const name=row[2],local=code.locals.get(row[0]);
  if(!local||row[1]!=="."||row[3]!=="("||name!=="div_ceil"&&name!=="get")return;
  const type=underlying(local.type);
  if(type.name!=="NonZero"||type.def)return;
  let text=local.code,output=type;
  for(let i=1;i<row.length;){
    if(row[i]!=="."||row[i+2]!=="("||output.name!=="NonZero")throw SyntaxError("unsupported NonZero operation");
    const end=groupEnd(row,i+2),args=parts(row.slice(i+3,end-1),true),method=row[i+1];
    if(method==="get"&&!args.length){
      text+=".get()";output=type.args[0];
    }else if(method==="div_ceil"&&args.length===1){
      text+=".div_ceil("+code.expr(args[0],type).code+")";
    }else throw SyntaxError("invalid NonZero operation "+method);
    i=end;
  }
  if(expected&&!sameType(output,expected))throw SyntaxError("unexpected NonZero result type");
  return {type:output,code:text};
}
