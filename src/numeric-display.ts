// A formatting closure stores its captures now and writes them on demand.
// Only an actual write! on the supplied formatter may propagate its error.
import {parts,type Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {indent} from "./record-code";
import {captures} from "./record-strings";
import {ref} from "./record-schema";
import {groupEnd} from "./rust";
import {decimalLiteral,standard,type Numbers} from "./numeric-parse";
import type {Method} from "./receiver-types";
import type {RecordFunctions} from "./record-functions";

export function displayMethod(r:Numbers,m:Method,code:RecordFunctions){
  const {scope,fields,name,host}=r,body=m.body!;
  if(m.receiver!=="value"||m.params.length||m.result[0]!=="impl"||m.result.length!==2||
     !standard(scope,m.result[1],/^(?:std|core)::fmt::Display$/)||
     body[0]!=="let"||![name,"Self"].includes(body[1])||body[2]!=="{")
    throw SyntaxError("expected a by-value Display constructor");
  const end=groupEnd(body,2),bindings=parts(body.slice(3,end-1));
  const ids=bindings.map(b=>{
    if(b.length!==1||!fields.has(b[0]))throw SyntaxError("invalid display capture");
    return typeName(b[0]);
  });
  if(new Set(ids).size!==fields.size||ids.length!==fields.size||body.slice(end,end+3).join("")!=="=self;")
    throw SyntaxError("incomplete formatter destructuring");
  const expr=body.slice(end+3),writer=typeName(expr[4]);
  if(!standard(scope,expr[0],/^(?:std|core)::fmt::(?:builders::)?from_fn$/)||expr[1]!=="("||
     groupEnd(expr,1)!==expr.length||expr[2]!=="move"||expr[3]!=="|"||expr[5]!=="|"||
     ids.some(n=>[writer,expr[0],"Ok","from_fn"].includes(n))||writer==="Ok")
    throw SyntaxError("invalid formatter closure");
  code.locals=new Map(ids.map(id=>[id,{code:id,type:ref(fields.get(id)!)}]));
  host.add("Display");host.add("from_fn");
  function write(row:Row){
    if(row[0]!=="write"||row[1]!=="!"||row[2]!=="("||groupEnd(row,2)!==row.length||
       row[3]!==writer||row[4]!==","||scope.macro(["write"]))
      throw SyntaxError("expected write! on the captured formatter");
    const chunks=captures(code,row.slice(5,-1),"write");
    return writer+".write("+chunks.map(c=>c.value??JSON.stringify(c.text)).join(", ")+")";
  }
  function block(row:Row,tail:boolean){
    const lines:Row=[];
    for(let i=0;i<row.length;){
      if(row[i]==="if"){
        const key=row[i+1],type=fields.get(key),op=row[i+2],open=i+4;
        if(!type||!["==","!=","<",">","<=",">="].includes(op)||row[open]!=="{")
          throw SyntaxError("invalid display guard");
        const close=groupEnd(row,open);
        const check=key+" "+(op==="=="||op==="!="?op+"=":op)+" "+decimalLiteral([row[i+3]],type);
        lines.push("if ("+check+") {\n"+indent(block(row.slice(open+1,close-1),false))+"\n}");
        i=close;continue;
      }
      if(tail&&row.slice(i).join("")==="Ok(())"&&scope.prelude("Ok")){
        return lines.join("\n");
      }
      if(row[i]!=="write"||row[i+2]!=="(")throw SyntaxError("unsupported formatter statement");
      const close=groupEnd(row,i+2),op=write(row.slice(i,close));
      if(tail&&close===row.length)return [...lines,"return "+op+";"].join("\n");
      if(row[close]!=="?"||row[close+1]!==";")throw SyntaxError("unhandled formatter result");
      lines.push(op+";");
      i=close+2;
    }
    if(tail)throw SyntaxError("expected a formatting result");
    return lines.join("\n");
  }
  const closure=expr.slice(6,-1);
  const render=closure[0]==="{"&&groupEnd(closure,0)===closure.length?
    "{\n"+indent(block(closure.slice(1,-1),true))+"\n}":write(closure);
  return typeName(m.name)+"(): Display {\n"+indent("let { "+ids.join(", ")+" } = this;\n"+
    "return from_fn("+writer+" => "+render+");")+"\n}";
}
