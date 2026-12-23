// Keep balanced Rust statements in source order. A block in a pattern,
// a match arm or a call argument does not end the enclosing statement.
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {memberName,pathAt} from "./record-fields";
import {groupEnd} from "./rust";

export function outside(row:Row,stop:string,start=0){
  for(let i=start;i<row.length;){
    if(row[i]===stop)return i;
    i=["(","[","{"].includes(row[i])?groupEnd(row,i):i+1;
  }
  return row.length;
}

type Statement={kind:string;head:Row;block?:Row;otherwise?:Row;at:number;tail:boolean};
export function* statements(row:Row):Generator<Statement>{
  for(let i=0;i<row.length;){
    const at=i,kind=row[i];
    if(["for","if","match"].includes(kind)){
      // A pattern such as Some(Record { ... }) is a single token tree.
      const open=outside(row,"{",i+1);
      if(open===row.length)throw SyntaxError("missing visitor block");
      i=groupEnd(row,open);
      const block=row.slice(open+1,i-1);
      let otherwise:Row|undefined;
      if(kind==="if"&&row[i]==="else"){
        const j=i+1;
        if(row[j]!=="{")throw SyntaxError("expected else block");
        i=groupEnd(row,j);
        otherwise=row.slice(j+1,i-1);
      }
      if(row[i]===";")i++;
      yield {kind,head:row.slice(at+1,open),block,otherwise,at,tail:false};
      continue;
    }
    const end=outside(row,";",i),tail=end===row.length;
    if(end===i)throw SyntaxError("empty visitor statement");
    if(kind==="let"&&tail)throw SyntaxError("missing semicolon after binding");
    yield {kind:kind==="let"||kind==="return"?kind:"expression",head:row.slice(i,end),at,tail};
    i=end+1;
  }
}

export type Expression=
  | {kind:"path";path:Row}
  | {kind:"call";path:Row;args:Expression[]}
  | {kind:"field";base:Expression;key:string}
  | {kind:"method";base:Expression;key:string;args:Expression[]}
  | {kind:"unary";op:string;value:Expression}
  | {kind:"binary";op:string;lhs:Expression;rhs:Expression}
  | {kind:"select";test:Expression;yes:Expression;no:Expression};

export function expression(row:Row):Expression{
  if(row[0]==="if"){
    const open=outside(row,"{",1),c=new MethodSyntax(row.slice(open));
    const test=expression(row.slice(1,open)),yes=expression(c.group("{"));
    c.need("else");
    const no=expression(c.group("{"));
    c.done();
    return {kind:"select",test,yes,no};
  }
  for(const op of ["||","&&","==","!=","<=",">="]){
    const i=outside(row,op);
    if(i<row.length)return {kind:"binary",op,lhs:expression(row.slice(0,i)),rhs:expression(row.slice(i+1))};
  }
  if(["!","*","&"].includes(row[0]))return {kind:"unary",op:row[0],value:expression(row.slice(1))};
  const c=new MethodSyntax(row),args=()=>parts(c.group("("),true).map(expression);
  let value:Expression;
  if(row[0]==="(")value=expression(c.group("("));
  else{
    const {path,end}=pathAt(row);
    for(let i=0;i<end;i++)c.take();
    value=c.peek()==="("?{kind:"call",path,args:args()}:{kind:"path",path};
  }
  while(c.accept(".")){
    const field=c.take(),key=/^(?:0|[1-9]\d*)$/.test(field)?field:memberName(field);
    value=c.peek()==="("?{kind:"method",base:value,key,args:args()}:{kind:"field",base:value,key};
  }
  c.done();
  return value;
}

export function bindingParts(head:Row){
  const at=outside(head,"="),mut=head[1]==="mut";
  if(head[0]!=="let"||at>=head.length-1)throw SyntaxError("expected visitor binding");
  return {mut,pattern:head.slice(mut?2:1,at),value:head.slice(at+1)};
}

export function forParts(head:Row){
  const i=outside(head,"in");
  if(!i||i>=head.length-1)throw SyntaxError("invalid loop binding");
  return {pattern:head.slice(0,i),value:head.slice(i+1)};
}
