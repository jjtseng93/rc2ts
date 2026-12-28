import {peekableConversion} from "./trait-peekable";
import {tailMatch} from "./trait-return";
import {vectorTail} from "./trait-vector";
import {shape} from "./record-repetitions";
import {copied} from "./input-traits";
import {unitTest,diagnosticCall} from "./trait-diagnostic";
// Associated functions returning Option<Enum>. Parameter and output
// identity is determined twice, in the trait and then in the impl. A
// borrowed method call is an input contract, never an invented stub.
import {outside,parts,type Row} from "./item-syntax";
import {pathAt,typeName,memberName} from "./record-fields";
import {declaration} from "./record-index";
import {recordInitializer} from "./record-syntax";
import {indent} from "./record-code";
import {groupEnd} from "./rust";
import {equal,method,ty,type Type} from "./receiver-types";
import {parameters,inputType} from "./input-shapes";
import {fieldAccess} from "./input-deref";
import {lookupOperation} from "./input-operations";
import type {Implementation} from "./trait-constants";
import type {Values} from "./trait-values";

import {borrowedMatch,type Value} from "./trait-match";
import {clonedTupleField,displayAlias} from "./input-alias";
import {mappedMatch,optionBind} from "./trait-option";
import {importedStatic} from "./trait-static";
import {methodStatements,type Context} from "./trait-control";

type State={fields:Map<string,Type>;mutable:boolean};
export function expressionContext(v:Values,locals:Map<string,Type>,aliases:Map<string,string>,cells:Set<string>,state?:State){
  const vars=parameters([]),scope=v.ctx.scope;
  const ctx:Context={v,locals,aliases,cells,value,builtin,unit:!!state?.mutable};
  function local(name:string):Value{
    const type=locals.get(name);
    if(!type)throw SyntaxError("unresolved value "+name);
    return {text:cells.has(name)?name+".value":aliases.get(name)??name,type};
  }
  function builtin(name:string){
    if(locals.has(name)||!scope.prelude(name))throw SyntaxError("shadowed option constructor "+name);
  }
  ctx.cursor=row=>expression(row,true);
  function value(row:Row):Value{return expression(row,false);}
  function expression(row:Row,cursor:boolean):Value{
    if(row[Number(row[0]==="!")]==="matches")return unitTest(ctx,row);
    const at=outside(row,"!=");
    if(at<row.length){
      const left=value(row.slice(0,at)),right=value(row.slice(at+1));
      if(!left.type.binding?.symbolType||left.type.borrow||!equal(left.type,right.type))
        throw SyntaxError("expected comparable symbols");
      return {text:left.text+" !== "+right.text,type:ty("bool")};
    }
    if(row[0]==="!"){
      const arg=value(row.slice(1));
      if(!equal(arg.type,ty("bool")))throw SyntaxError("expected boolean operand");
      return {text:"!"+arg.text,type:arg.type};
    }
    if(row[1]==="("&&locals.get(row[0])?.name==="$closure"&&groupEnd(row,1)===row.length){
      const closure=local(row[0]),args=parts(row.slice(2,-1),true).map(value);
      if(args.length!==1||!equal(args[0].type,closure.type.args[0]))
        throw SyntaxError("incompatible closure argument");
      return {text:closure.text+"("+args[0].text+")",type:closure.type.args[1]};
    }
    if(row.length===1&&row[0]==="None"){
      builtin("None");
      return {text:"null",type:ty("$None")};
    }
    if(row.length===1&&row[0]==="0"&&scope.primitive("isize"))return {text:"0",type:ty("isize")};
    if(row.length===5&&row.slice(1).join(" ")===":: MAX as isize"&&/^[iu](8|16|32)$/.test(row[0])&&
        scope.primitive("isize")&&scope.primitive(row[0])&&!locals.has(row[0])&&!locals.has("Number")){
      v.host.add(row[0]);
      return {text:"Number("+row[0]+".MAX)",type:ty("isize")};
    }
    if(row.length===1&&["true","false"].includes(row[0])&&scope.primitive("bool"))
      return {text:row[0],type:ty("bool")};
    if(row.length===1){
      if(!locals.has(row[0])&&scope.find(row)?.kind==="static")
        return importedStatic(v,row[0]);
      return local(row[0]);
    }
    if(row[0]==="Some"&&row[1]==="("&&groupEnd(row,1)===row.length){
      builtin(row[0]);
      const arg=value(row.slice(2,-1));
      if(arg.type.name==="Option"||arg.type.name==="$None"||!arg.type.binding&&arg.type.name!=="string")
        throw SyntaxError("unsupported optional argument");
      return {text:arg.text,type:ty("Option",[arg.type])};
    }
    if(row[0]==="&"&&row[1]==="["&&groupEnd(row,1)===row.length){
      const args=parts(row.slice(2,-1),true).map(value);
      if(!args.length||!args[0].type.binding?.symbolType||!args.every(x=>equal(x.type,args[0].type)))
        throw SyntaxError("expected a non-empty symbol slice");
      return {type:{...ty("[]",[args[0].type]),borrow:"shared"},text:"["+args.map(x=>x.text).join(", ")+"]"};
    }
    if(row[1]==="::"){
      const p=pathAt(row),actual=scope.find(p.path);
      if(locals.has(row[0])||!actual)throw SyntaxError("unknown value path");
      if(p.end===row.length&&actual.symbolValue!==undefined){
        const b=scope.find(["Symbol"]);
        if(!b?.symbolType)throw SyntaxError("expected a symbol");
        v.used.add(row[0]);
        return {text:v.symbol(p.path,actual.symbolValue),type:ty(b.name,[],b)};
      }
      const module=scope.find([row[0]]);
      if(p.path.length!==2||!module||!["std::mem","core::mem"].includes(module.external??"")||
         actual.external!==module.external+"::replace"||row[p.end]!=="("||groupEnd(row,p.end)!==row.length)
        throw SyntaxError("unsupported associated operation");
      const args=parts(row.slice(p.end+1,-1),true).map(value);
      if(args.length!==2||args[0].type.borrow!=="mut"||!locals.has(args[0].text)||
         !equal({...args[0].type,borrow:undefined},ty("bool"))||!equal(args[1].type,ty("bool")))
        throw SyntaxError("incompatible reference or replacement");
      const name=typeName(row[0]);
      if(v.imports.has(name)&&v.imports.get(name)!.owner!==module.owner)
        throw SyntaxError("conflicting standard library import");
      v.imports.set(name,{owner:module.owner,id:module.name,value:true,spec:"@rc2ts/compat"});
      return {text:name+".replace("+args[0].text+", "+args[1].text+")",type:args[1].type};
    }
    let i=1;
    while(row[i]==="."){
      if(row[i+2]==="."&&row[i+1]!=="0"){i+=2;continue;}
      if(row[i+2]!=="("||groupEnd(row,i+2)===row.length)break;
      i=groupEnd(row,i+2);
    }
    if(row[i]!=="."||i+1>=row.length)throw SyntaxError("expected member access");
    const base=value(row.slice(0,i)),b=base.type.binding;
    if(row[i+1]==="0"&&b&&row.slice(i+2).join("")===".clone()"){
      const t=clonedTupleField(scope,base.type);
      if(!t)throw SyntaxError("unverified tuple field clone");
      v.inputs.cloneField(b,t);
      return {text:base.text+"._0.clone()",type:t};
    }
    const name=memberName(row[i+1]),text=base.text+"."+name;
    if(row.length===i+2){
      if(state&&base.type.name==="$state"){
        const item=state.fields.get(name);
        if(!item)throw SyntaxError("unknown state member "+name);
        return {text,type:item};
      }
      const field=fieldAccess(scope,base.type,name,vars);
      v.inputs.field(field);
      return {text,type:field.actual};
    }
    if(row[i+2]!=="("||groupEnd(row,i+2)!==row.length)throw SyntaxError("expected method arguments");
    if(base.type.name==="Option"&&!base.type.binding&&!base.type.borrow&&name==="and_then")
      return optionBind(ctx,base,row.slice(i+3,-1));
    const actual=parts(row.slice(i+3,-1),true);
    if(actual.length===3&&actual[0].length===1&&scope.find(actual[0])?.kind==="static"&&
       actual[1].length&&scope.find(actual[1].filter(t=>t!=="::"))?.kind==="struct")
      return diagnosticCall(ctx,base,name,actual);
    const inputs=actual.map(value);
    if(!b&&base.type.name==="$iterator"&&name==="next"&&!inputs.length)
      return {text:text+"()",type:ty("Option",base.type.args)};
    if(state&&!b&&base.type.name==="ThinVec"&&base.type.args.length===1){
      if(!inputs.length&&name==="is_empty")return {text:text+"()",type:ty("bool")};
      if(state.mutable&&name==="push"&&inputs.length===1&&equal(inputs[0].type,base.type.args[0]))
        return {text:text+"("+inputs[0].text+")",type:ty("()")};
      throw SyntaxError("unsupported vector operation "+name);
    }
    if(base.type.name==="str"&&!base.type.binding&&base.type.borrow==="shared"&&!inputs.length&&
       (name==="trim"||name==="is_empty")){
      if(locals.has("str")||v.imports.has("str")||!scope.primitive("str"))
        throw SyntaxError("shadowed string operation");
      v.host.add("str");
      return {text:"str."+name+"("+base.text+")",type:name==="trim"?base.type:ty("bool")};
    }
    if(base.type.name==="Option"&&!base.type.binding&&!base.type.borrow&&name==="unwrap_or"){
      const [t]=base.type.args;
      if(locals.has(name)||v.imports.has(name)||inputs.length!==1||!equal(t,inputs[0].type))
        throw SyntaxError("invalid optional default");
      v.host.add(name);
      return {type:t,text:name+"("+base.text+", "+inputs[0].text+")"};
    }
    if(name==="to_string"&&b?.kind==="type"&&!inputs.length&&displayAlias(scope,base.type)){
      v.inputs.display(b);
      return {text:text+"()",type:ty("string")};
    }
    const op=lookupOperation(scope,base.type,name,vars,inputs.map(x=>x.type),v.inputs.view);
    for(const [i,arg] of inputs.entries()){
      if(arg.type.name==="$inferred"&&!arg.type.binding&&op.args[i]?.binding)
        Object.assign(arg.type,op.args[i]);
    }
    if(op.fn.receiver==="mut"&&base.type.borrow!=="mut"&&!(i>1&&!base.type.borrow)||op.fn.receiver==="value"&&!((i>1||!base.type.borrow)&&copied(base.type))||
       op.args.some((t,i)=>!equal(t,inputs[i].type)&&!(t.name==="Option"&&!t.binding&&inputs[i].type.name==="$None")))
      throw SyntaxError("incompatible call to "+name);
    if(base.type.binding?.symbolType&&name==="as_str"&&!inputs.length&&op.fn.receiver==="shared"&&
       !op.result.binding&&op.result.name==="str"&&op.result.borrow==="shared")
      return {text:base.text,type:op.result};
    if(cursor){
      // A consumer calling .next() requires a Rust iterator, not the
      // JavaScript Iterable protocol used by a for-of consumer.
      const item=op.result.args[0];
      if(op.result.name!=="impl Iterator"||!item?.binding||item.borrow!=="shared"||
        op.returns.name!=="impl Iterator")throw SyntaxError("expected borrowed cursor");
      const type=ty("$iterator",[item]);
      v.inputs.operation({...op,result:type,returns:ty("$iterator",op.returns.args)},true);
      return {text:text+"("+inputs.map(x=>x.text).join(", ")+")",type};
    }
    v.inputs.operation(op,true);
    return {text:text+"("+inputs.map(x=>x.text).join(", ")+")",type:op.result};
  }
  return ctx;
}

export function traitMethod(v:Values,plan:Implementation,key:string,state?:State){
  const scope=v.ctx.scope,owner=plan.trait.binding.owner;
  const fn=method(declaration(plan.methods.get(key)!)),formal=method(declaration(plan.trait.methods.get(key)!));
  if(!fn?.body||!formal||formal.body?.length||fn.params.length!==formal.params.length||
     [fn,formal].some(f=>f.receiver!==(state?"value":undefined)||f.predicates.length||f.generics.length||f.decl.vis||f.decl.row[f.decl.start]!=="fn"))
    throw SyntaxError("unsupported associated method "+key);
  const unit=!fn.result.length&&!formal.result.length;
  const vars=parameters([]),locals=new Map<string,Type>(),aliases=new Map<string,string>();
  if(state){locals.set("self",ty("$state"));aliases.set("self","this");}
  const args=fn.params.map((p,i)=>{
    const name=typeName(p.name),t=inputType(scope,p.type,vars);
    const declared=inputType(owner,formal.params[i].type,vars);
    if(locals.has(name)||!t.binding||!t.borrow&&(!unit||!copied(t))||t.args.some(a=>a.name!=="$_")||!equal(t,declared))
      throw SyntaxError("incompatible method parameter "+name);
    locals.set(name,t);
    return name+": "+v.use(t.binding);
  });
  const iter=shape(fn.result,"impl IntoIterator<Item = Self::@item>");
  const item=iter&&plan.types.get(iter.item);
  if(iter&&(!item||!scope.prelude("IntoIterator")||fn.result.join(" ")!==formal.result.join(" ")))throw SyntaxError("invalid iterable");
  if(!state&&!item&&v.groupMethods)return v.groupMethods.method(plan,key,fn.body,locals,args,unit);
  if(!state&&v.paired&&(item||unit))return v.paired.method(plan,key,fn.body,locals,args,item);
  const element=item&&inputType(scope,item,vars);
  const result=element?ty("Option",[element]):unit?ty("()"):inputType(scope,fn.result,vars);
  if(!unit&&!element&&(result.name!=="Option"||result.binding||result.borrow||!equal(result,inputType(owner,formal.result,vars))||
     result.args[0]?.binding?.kind!=="enum"||result.args[0].borrow||result.args[0].args.length))
    throw SyntaxError("expected optional enum result");
  const output=result.args[0],target=unit?"":v.use(output.binding!,!element);
  const cells=new Set<string>();
  const ctx=expressionContext(v,locals,aliases,cells,state);
  ctx.unit=unit;
  ctx.iterable=!!element;
  const {builtin,value}=ctx;
  function tail(row:Row):string{
    if(row.length===1&&row[0]==="None"){builtin(row[0]);return "null";}
    if(row[0]!=="Some"||row[1]!=="("||groupEnd(row,1)!==row.length)
      throw SyntaxError("expected optional constructor");
    builtin(row[0]);
    const inner=row.slice(2,-1),{path,end}=pathAt(inner);
    const {c,model}=v.variant(path,output);
    if(model.layout!=="tagged"||path.length!==2||path[0]!==output.binding!.name||locals.has(path[0]))
      throw SyntaxError("unsupported result constructor");
    const ctor=target+"."+c.name;
    if(!c.args.length&&end===inner.length)return ctor;
    if(groupEnd(inner,end)!==inner.length)throw SyntaxError("expected complete result variant");
    const payload=inner.slice(end+1,-1);
    function checked(r:Row,i:number){
      const expected=c.args[i];
      if(expected.binding?.kind==="enum"&&r[1]==="::"&&!locals.has(r[0])){
        const p=pathAt(r),member=v.variant(p.path,expected);
        if(p.path.length!==2||member.c.fields||!["tagged","unit"].includes(member.model.layout))
          throw SyntaxError("invalid enum argument");
        const id=v.use(expected.binding,true,p.path[0])+"."+member.c.name;
        if(!member.c.args.length&&p.end===r.length)return id;
        if(!member.c.args.length||r[p.end]!=="("||groupEnd(r,p.end)!==r.length)
          throw SyntaxError("invalid variant arguments");
        const args=parts(r.slice(p.end+1,-1),true).map(value);
        if(args.length!==member.c.args.length||args.some((a,i)=>!equal(a.type,member.c.args[i])))
          throw SyntaxError("mismatched variant arguments");
        return id+"("+args.map(a=>a.text).join(", ")+")";
      }
      const actual=value(r);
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
        if(!hasMatch||f.shorthand){
          const init=checked(f.value,i);
          return f.shorthand&&init===f.key?init:f.key+": "+init;
        }
        const key=typeName(f.key);
        if(locals.has(key))throw SyntaxError("shadowed result field "+key);
        if(f.value[0]==="match"){
          const t=borrowedMatch(ctx,f.value,key,lines);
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
  if(!unit&&!element&&!state&&v.tupleHelper)return v.tupleHelper.convert(key,body,locals,args,target);
  if(!unit&&!element&&!state&&body.includes("peekable"))return peekableConversion(v,key,body,locals,args,target);
  const i=methodStatements(ctx,body,lines);
  for(const vector of ctx.vectors?.values()??[])if(!vector.lines[vector.at])throw SyntaxError("unknown vector element");
  if(unit){
    if(i!==body.length||body.includes("return"))throw SyntaxError("expected unit body");
    v.hooks=true;
    return typeName(key)+"("+args.join(", ")+") {\n"+indent(lines.join("\n"))+"\n}";
  }
  if(element){
    lines.push("return "+vectorTail(ctx,body.slice(i),element)+";");
    v.hooks=true;
    return typeName(key)+"("+args.join(", ")+"): "+target+"[] {\n"+indent(lines.join("\n"))+"\n}";
  }
  if(body[i]==="match"&&body[i+2]==="{"&&groupEnd(body,i+2)===body.length)
    tailMatch(ctx,body.slice(i),lines,tail);
  else if(body[i]==="match")mappedMatch(ctx,body.slice(i),lines,output,target);
  else lines.push("return "+tail(body.slice(i))+";");
  v.optional=true;
  return typeName(key)+"("+args.join(", ")+"): "+v.option()+"<"+target+"> {\n"+indent(lines.join("\n"))+"\n}";
}
