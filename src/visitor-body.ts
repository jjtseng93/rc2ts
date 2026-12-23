// Typed statements for a visitor and its callers. The traversal discovers
// the element type, method and storage fields at the point they are used.
import {parts,type Row} from "./item-syntax";
import {decl,formals} from "./receiver-types";
import {indent} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import type {RecordBinding} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {bindingParts,expression,forParts,statements,type Expression} from "./visitor-syntax";

type Type="body"|"sequence"|"declarations"|"iterator"|"record"|"visitor"|"set"|"index"|"context"|"location"|"usize"|"bool"|"unit";
type Value={type:Type;code:string;mutable?:boolean;owned?:boolean;moved?:boolean};
export type Env=Map<string,Value>;

export function remember(names:Capture,role:string,name:string){
  if(names[role]&&names[role]!==name)throw SyntaxError("conflicting visitor "+role);
  return names[role]=typeName(name);
}

export function register(env:Env,id:string,type:Type,mutable=false){
  if(env.has(id))throw SyntaxError("shadowed visitor binding "+id);
  const code=id==="self"?"this":typeName(id);
  env.set(id,{type,mutable,code});
  return code;
}

function matches(value:Value,type:Type){
  if(value.type!==type)throw SyntaxError("expected "+type+", found "+value.type);
  return value;
}

function move(value:Value,type:Type){
  matches(value,type);
  if(value.moved)throw SyntaxError("use of moved visitor binding");
  value.moved=true;
  return value.code;
}

export function publicField(body:RecordBinding,key:string){
  const row=decl(body).row,fields=parts(row.slice(formals(body).end+1,-1));
  const selected=fields.filter(f=>f[0]==="pub"&&f[1]===key);
  const field=recordFields(selected.flatMap(f=>[...f,","])).get(key);
  if(field?.vis!=="pub")throw SyntaxError("unknown visitor input "+key);
  return field;
}

function inputField(body:RecordBinding,key:string,a:Capture):Type{
  const field=publicField(body,key);
  if(field.type[0]==="Vec"&&body.owner.prelude("Vec")){
    requireShape(field.type,"Vec<@record<'@life>>",a);
    remember(a,"sequence",key);
    return "sequence";
  }
  requireShape(field.type,"@vector<@index,@localDecl<'@life>>",a);
  remember(a,"declarations",key);
  return "declarations";
}

export function visitorBody(a:Capture,body:RecordBinding,initial:Env,rows:Row,result:Type){
  function read(expr:Expression,env:Env,nested=false):Value{
    const arg=(e:Expression)=>read(e,env,true);
    if(expr.kind==="path"){
      if(expr.path.length!==1)throw SyntaxError("unexpected constant");
      const [id]=expr.path,local=env.get(id);
      if(id==="true"||id==="false")return {type:"bool",code:id};
      if(!local||local.moved)throw SyntaxError("unavailable visitor binding "+id);
      return local;
    }
    if(expr.kind==="unary"){
      const value=arg(expr.value);
      if(expr.op==="!")return {type:"bool",code:"!"+matches(value,"bool").code};
      if(expr.op==="&")return {type:"iterator",code:matches(value,"sequence").code+".iter()"};
    }
    if(expr.kind==="binary"&&["&&","||"].includes(expr.op)){
      const lhs=matches(arg(expr.lhs),"bool"),rhs=matches(arg(expr.rhs),"bool");
      return {type:"bool",code:"("+lhs.code+" "+expr.op+" "+rhs.code+")"};
    }
    if(expr.kind==="field"){
      const owner=arg(expr.base);
      if(owner.type==="visitor"&&expr.key==="0")return {type:"set",code:owner.code+"._0",mutable:owner.mutable};
      if(owner.type==="body"){
        const type=inputField(body,expr.key,a);
        return {type,code:owner.code+"."+typeName(expr.key)};
      }
    }
    if(expr.kind==="call"&&expr.args.length===1){
      const [id,op]=expr.path,value=arg(expr.args[0]);
      if(id===a.struct&&expr.path.length===1){
        if(value.owned===false||expr.args[0].kind==="field")throw SyntaxError("cannot move borrowed visitor field");
        return {type:"visitor",code:"new "+id+"("+move(value,"set")+")",owned:true};
      }
      if(id===a.set&&expr.path.length===2&&op==="new_empty"){
        const generic=nested?"":"<"+a.index+">";
        return {type:"set",code:id+"."+op+generic+"("+matches(value,"usize").code+")",owned:true};
      }
    }
    if(expr.kind==="method"){
      const owner=arg(expr.base),key=typeName(expr.key),values=expr.args.map(arg);
      const code=owner.code+"."+key+"("+values.map(v=>v.code).join(", ")+")";
      if(owner.type==="declarations"&&!values.length&&key==="len")return {type:"usize",code};
      if(owner.type==="sequence"&&!values.length&&key==="iter")return {type:"iterator",code};
      if(owner.type==="set"&&values.length===1&&["contains","insert"].includes(key)){
        if(!owner.mutable&&key==="insert")throw SyntaxError("immutable set");
        matches(values[0],"index");
        return {type:"bool",code};
      }
      if(owner.type==="visitor"&&owner.mutable&&values.length===1){
        matches(values[0],"record");
        remember(a,"entry",key);
        return {type:"unit",code};
      }
    }
    throw SyntaxError("unsupported visitor expression");
  }

  function block(input:Row,env:Env,top=false):string{
    const lines:Row=[];
    let returned=false;
    const value=(r:Row)=>read(expression(r),env);
    for(const s of statements(input)){
      if(returned)throw SyntaxError("unreachable visitor statement");
      if(s.kind==="let"){
        const {mut,pattern,value:rhs}=bindingParts(s.head);
        const id=shape(pattern,"@id")?.id;
        if(!id||[a.struct,a.set,a.ns,"self"].includes(id))throw SyntaxError("invalid visitor local");
        const v=value(rhs);
        if(["unit","sequence","declarations"].includes(v.type))throw SyntaxError("unsupported bound value");
        if(v.type==="visitor"||v.type==="set"){
          if(v.owned!==true&&!env.has(rhs[0]))throw SyntaxError("borrowed visitor state");
          if(v.owned!==true&&rhs.length!==1)throw SyntaxError("partial move of visitor");
          move(v,v.type);
        }
        const name=register(env,id,v.type,mut);
        lines.push("let "+name+" = "+v.code+";");
      }else if(s.kind==="for"){
        const {pattern,value:rhs}=forParts(s.head),id=shape(pattern,"@id")?.id;
        if(!id)throw SyntaxError("invalid visitor loop pattern");
        const items=matches(value(rhs),"iterator"),inner=new Map(env);
        const name=register(inner,id,"record");
        lines.push("for (let "+name+" of "+items.code+") {\n"+indent(block(s.block!,inner))+"\n}");
      }else if(s.kind==="if"){
        const test=matches(value(s.head),"bool");
        let code="if ("+test.code+") {\n"+indent(block(s.block!,new Map(env)))+"\n}";
        if(s.otherwise)code+=" else {\n"+indent(block(s.otherwise,new Map(env)))+"\n}";
        lines.push(code);
      }else if(s.kind==="return"||s.kind==="expression"&&s.tail&&top&&result!=="unit"){
        const tail=s.head.slice(Number(s.kind==="return"));
        if(!tail.length&&result==="unit")lines.push("return;");
        else{
          const v=matches(value(tail),result);
          lines.push("return "+(result==="set"?move(v,result):v.code)+";");
        }
        returned=true;
      }else if(s.kind==="expression"){
        const v=value(s.head);
        if(s.tail&&v.type!=="unit")throw SyntaxError("unexpected visitor tail value");
        lines.push(v.code+";");
      }else throw SyntaxError("unsupported visitor statement");
    }
    if(top&&!returned&&result!=="unit")throw SyntaxError("missing visitor return");
    return lines.join("\n");
  }
  return block(rows,initial,true);
}
