// Associated functions returning Option<Enum>. Parameter and output
// identity is determined twice, in the trait and then in the impl. A
// borrowed method call is an input contract, never an invented stub.
import {parts,type Row} from "./item-syntax";
import {pathAt,typeName,memberName} from "./record-fields";
import {declaration} from "./record-index";
import {recordInitializer} from "./record-syntax";
import {indent} from "./record-code";
import {groupEnd} from "./rust";
import {equal,method,ty,type Type} from "./receiver-types";
import {parameters,inputType} from "./input-shapes";
import {lookupOperation,readField} from "./input-operations";
import type {Implementation} from "./trait-constants";
import type {Values} from "./trait-values";

import {borrowedMatch,type Value} from "./trait-match";

export function traitMethod(v:Values,plan:Implementation,key:string){
  const scope=v.ctx.scope,owner=plan.trait.binding.owner;
  const fn=method(declaration(plan.methods.get(key)!)),formal=method(declaration(plan.trait.methods.get(key)!));
  if(!fn?.body||!formal||formal.body||fn.params.length!==formal.params.length||
     [fn,formal].some(f=>f.receiver||f.predicates.length||f.generics.length||f.decl.vis||f.decl.row[f.decl.start]!=="fn"))
    throw SyntaxError("unsupported associated method "+key);
  const vars=parameters([]),locals=new Map<string,Type>(),aliases=new Map<string,string>();
  const args=fn.params.map((p,i)=>{
    const name=typeName(p.name),t=inputType(scope,p.type,vars);
    const declared=inputType(owner,formal.params[i].type,vars);
    if(locals.has(name)||!t.binding||!t.borrow||t.args.some(a=>a.name!=="$_")||!equal(t,declared))
      throw SyntaxError("incompatible method parameter "+name);
    locals.set(name,t);
    return name+": "+v.use(t.binding);
  });
  const result=inputType(scope,fn.result,vars);
  if(result.name!=="Option"||result.binding||result.borrow||!equal(result,inputType(owner,formal.result,vars))||
     result.args[0]?.binding?.kind!=="enum"||result.args[0].borrow||result.args[0].args.length)
    throw SyntaxError("expected optional enum result");
  const output=result.args[0],target=v.use(output.binding!,true);
  function local(name:string):Value{
    const type=locals.get(name);
    if(!type)throw SyntaxError("unresolved value "+name);
    return {text:aliases.get(name)??name,type};
  }
  function builtin(name:string){
    if(locals.has(name)||!scope.prelude(name))throw SyntaxError("shadowed option constructor "+name);
  }
  function value(row:Row):Value{
    if(row.length===1&&row[0]==="None"){
      builtin("None");
      return {text:"null",type:ty("$None")};
    }
    if(row.length===1)return local(row[0]);
    let i=1;
    while(row[i]==="."&&row[i+2]==="("&&groupEnd(row,i+2)<row.length)i=groupEnd(row,i+2);
    if(row[i]!=="."||i+1>=row.length)throw SyntaxError("expected member access");
    const base=value(row.slice(0,i)),name=memberName(row[i+1]),text=base.text+"."+name;
    if(row.length===i+2){
      const field=readField(scope,base.type,name,vars);
      v.inputs.field(field);
      return {text,type:field.actual};
    }
    if(row[i+2]!=="("||groupEnd(row,i+2)!==row.length)throw SyntaxError("expected method arguments");
    const inputs=parts(row.slice(i+3,-1),true).map(value);
    const op=lookupOperation(scope,base.type,name,vars,inputs.map(x=>x.type),v.inputs.view);
    if(op.fn.receiver==="mut"&&base.type.borrow!=="mut"&&!(i>1&&!base.type.borrow)||op.fn.receiver==="value"||
       op.args.some((t,i)=>!equal(t,inputs[i].type)&&!(t.name==="Option"&&!t.binding&&inputs[i].type.name==="$None")))
      throw SyntaxError("incompatible call to "+name);
    v.inputs.operation(op);
    return {text:text+"("+inputs.map(x=>x.text).join(", ")+")",type:op.result};
  }
  function tail(row:Row):string{
    if(row.length===1&&row[0]==="None"){builtin(row[0]);return "null";}
    if(row[0]!=="Some"||row[1]!=="("||groupEnd(row,1)!==row.length)
      throw SyntaxError("expected optional constructor");
    builtin(row[0]);
    const inner=row.slice(2,-1),{path,end}=pathAt(inner);
    const {c,model}=v.variant(path,output);
    if(model.layout!=="tagged"||path.length!==2||path[0]!==target||locals.has(target))
      throw SyntaxError("unsupported result constructor");
    const ctor=target+"."+c.name;
    if(!c.args.length&&end===inner.length)return ctor;
    if(groupEnd(inner,end)!==inner.length)throw SyntaxError("expected complete result variant");
    const payload=inner.slice(end+1,-1);
    function checked(r:Row,i:number){
      const actual=value(r),expected=c.args[i];
      if(!equal(actual.type,expected)&&!(actual.type.name==="$None"&&expected.name==="Option"&&!expected.binding))
        throw SyntaxError("unexpected argument to "+c.name);
      return actual.text;
    }
    if(c.fields&&inner[end]==="{"){
      const {fields,base}=recordInitializer(payload,c.fields);
      if(base)throw SyntaxError("unexpected result base");
      const hasMatch=fields.some(f=>f.value[0]==="match");
      const entries=fields.map(f=>{
        const i=c.fields!.indexOf(f.key);
        if(!hasMatch||f.shorthand)return (f.shorthand?"":f.key+": ")+checked(f.value,i);
        const key=typeName(f.key);
        if(locals.has(key))throw SyntaxError("shadowed result field "+key);
        if(f.value[0]==="match"){
          const t=borrowedMatch(v,f.value,key,locals,aliases,value,builtin,lines);
          if(!equal(t,c.args[i]))throw SyntaxError("unexpected match field "+key);
        }else{
          lines.push("const "+key+" = "+checked(f.value,i)+";");
          locals.set(key,c.args[i]);
        }
        return key;
      });
      return ctor+"({ "+entries.join(", ")+" })";
    }
    const args=parts(payload,true);
    if(c.fields||inner[end]!=="("||!args.length||args.length!==c.args.length)
      throw SyntaxError("unexpected constructor arguments");
    return ctor+"("+args.map(checked).join(", ")+")";
  }
  const body=fn.body,lines:string[]=[];
  let i=0;
  while(body[i]==="let"){
    const name=typeName(body[i+1]);
    if(body[i+2]!=="="||locals.has(name))throw SyntaxError("unexpected method binding");
    let end=i+3;
    while(end<body.length&&body[end]!==";")end=["(","[","{"].includes(body[end])?groupEnd(body,end):end+1;
    if(body[end]===";"&&body[i+3]==="match"){
      borrowedMatch(v,body.slice(i+3,end),name,locals,aliases,value,builtin,lines);
      i=end+1;
      continue;
    }
    if(body[end]!==";"||body[end-1]!=="?")throw SyntaxError("expected optional try");
    const init=value(body.slice(i+3,end-1)),t=init.type;
    if(t.name!=="Option"||t.binding||t.borrow||t.args[0].name==="Option"||!t.args[0].binding)
      throw SyntaxError("unsupported try type");
    lines.push("let "+name+" = "+init.text+";","if ("+name+" === null) return null;");
    locals.set(name,t.args[0]);
    i=end+1;
  }
  const resultText=tail(body.slice(i));
  lines.push("return "+resultText+";");
  v.optional=true;
  return typeName(key)+"("+args.join(", ")+"): Option<"+target+"> {\n"+indent(lines.join("\n"))+"\n}";
}
