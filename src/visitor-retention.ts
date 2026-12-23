// Translate matches! guards over resolved tuple payloads and nested
// iteration over storage whose methods have already been projected.
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {decl,formals,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName,variants} from "./record-fields";
import type {RecordBinding,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {publicField,remember} from "./visitor-body";
import {layout} from "./visitor-patterns";
import type {PolicyGraph} from "./visitor-policy";
import {availableMethods} from "./shared-storage";
import {indexOrigin} from "./visitor-records";
import {bindingParts,expression,forParts,statements,type Expression} from "./visitor-syntax";

export function retainGuard(scope:RecordScope,row:Row,body:RecordBinding,a:Capture){
  const c=new MethodSyntax(row);
  if(!scope.prelude("matches"))throw SyntaxError("unresolved predicate macro");
  c.need(a.body,".",a.sequence,".","retain","(","|");
  const arg=typeName(c.take());
  c.need("|","{","matches","!");
  const invocation=c.group("(");
  c.need("}",")");
  c.done();
  const m=new MethodSyntax(invocation);
  m.need(arg,".");
  const field=typeName(m.take());
  m.need(",");
  const id=typeName(m.take());
  m.need("::");
  const name=typeName(m.take());
  m.need("(");
  const bound=typeName(m.take());
  m.need(")","if");
  const record=binding(body.owner,a.record,"struct"),f=publicField(record,field);
  requireShape(f.type,"@contents<'@life>",{...a,contents:id});
  const b=binding(record.owner,id,"enum"),variant=scope.variant([id,name]);
  const items=variants(decl(b).row.slice(formals(b).end+1,-1)),v=items.get(name);
  if(!variant||variant.owner!==b.owner||variant.name!==b.name||v?.tuple?.length!==1||
     !sameBinding(scope.find([id]),b)||arg===bound||arg===a.body||bound===a.body)
    throw SyntaxError("unexpected matches! payload");
  const payload=binding(b.owner,v.tuple[0][0],"struct");
  requireShape(v.tuple[0],"@payload<'@life>",{...a,payload:payload.name});
  const named=layout(items)==="NamedCases",slot=arg+"."+field;
  const data=slot+"."+(named?name:"data"),index=binding(body.owner,a.index,"struct");
  const root=indexOrigin(body.owner,index.name);
  function read(expr:Expression):{code:string;type:string}{
    if(expr.kind==="field"&&expr.base.kind==="path"&&expr.base.path.length===1){
      const key=typeName(expr.key),id=expr.base.path[0];
      if(id===bound&&publicField(payload,key).type.join("")===index.name&&sameBinding(payload.owner.find([index.name]),index))
        return {code:data+"."+key,type:index.name};
      if(id===a.body&&body.owner.primitive("usize")&&publicField(body,key).type.join("")==="usize"){
        remember(a,"count",key);
        return {code:id+"."+key,type:"usize"};
      }
    }
    if(expr.kind==="method"&&expr.key==="as_usize"&&!expr.args.length){
      const base=read(expr.base);
      if(index.indexType&&base.type===index.name)return {code:base.code,type:"usize"};
    }
    if(expr.kind==="path"&&expr.path.length===1&&root&&expr.path[0]===root.name&&
       sameBinding(scope.find(expr.path),binding(body.owner,root.name,"const")))
      return {code:a.ns+"."+root.name,type:index.name};
    if(expr.kind==="binary"){
      const left=read(expr.lhs),right=read(expr.rhs),op=expr.op;
      if(left.type!==right.type)throw SyntaxError("mixed index comparison");
      if(["&&","||"].includes(op)){
        if(left.type!=="bool")throw SyntaxError("non-boolean retention guard");
        return {type:"bool",code:"("+left.code+" "+op+" "+right.code+")"};
      }
      if(["<=",">="].includes(op)&&left.type!=="usize")throw SyntaxError("unsupported ordered comparison");
      return {type:"bool",code:left.code+" "+(op==="=="||op==="!="?op+"=":op)+" "+right.code};
    }
    throw SyntaxError("unsupported guard operand");
  }
  const rest=m.rest(),tokens:Row=[];
  if(rest.at(-1)===",")rest.pop();
  for(let i=0;i<rest.length;i++){
    const t=rest[i];
    if((t==="<"||t===">")&&rest[i+1]==="="){tokens.push(t+"=");i++;}
    else tokens.push(t);
  }
  const guard=read(expression(tokens));
  if(guard.type!=="bool")throw SyntaxError("non-boolean predicate");
  const check=named&&!(name in Object.prototype)?JSON.stringify(name)+" in "+slot:
    slot+(named?".kind":".tag")+" === "+JSON.stringify(name);
  return a.body+"."+a.sequence+".retain("+arg+" =>\n    "+check+" && "+guard.code+");";
}

export function retainHelper(fn:Method,policy:PolicyGraph,a:Capture,filter:{set:RecordBinding;key:RecordBinding}){
  const {graph}=policy,{element}=graph,[body]=fn.params;
  const type=typeName(a.bodyType),b=typeName(body.name);
  type Var={code:string;type:"set"|"row"|"item"};
  function block(input:Row,env:Map<string,Var>,outer=false):string{
    const lines:Row=[];
    for(const s of statements(input)){
      if(s.kind==="let"&&outer){
        const {pattern,value,mut}=bindingParts(s.head),id=shape(pattern,"@id")?.id;
        if(mut||!id||env.has(id)||id===b)throw SyntaxError("unsupported retention binding");
        requireShape(value,"@collector(@b)",{collector:a.collector,b});
        const code=(id===a.collector?"$":"")+typeName(id);
        env.set(id,{code,type:"set"});
        lines.push("let "+code+" = "+a.collector+"("+b+");");
      }else if(s.kind==="for"){
        const {pattern,value}=forParts(s.head),id=shape(pattern,"@id")?.id,source=expression(value);
        if(!id||env.has(id)||id===b||source.kind!=="method"||source.args.length||source.base.kind!=="field"||
          source.base.base.kind!=="path"||source.base.base.path.length!==1)throw SyntaxError("expected borrowed visitor loop");
        const base=source.base.base.path[0],key=typeName(source.base.key),op=typeName(source.key),inner=new Map(env);
        if(base===b&&key===a.field&&op===a.borrow){
          inner.set(id,{code:typeName(id),type:"row"});
        }else if(env.get(base)?.type==="row"&&op==="iter_mut"){
          const field=graph.info.layout.fields.get(key);
          if(field?.storage!=="ThinVec"||!sameBinding(field.args[0].binding,graph.info.b))
            throw SyntaxError("unverified mutable iteration");
          inner.set(id,{code:typeName(id),type:"item"});
        }else throw SyntaxError("unavailable collection operation");
        const text=base+"."+key+"."+op+"()";
        lines.push("for (const "+id+" of "+text+") {\n"+indent(block(s.block!,inner))+"\n}");
      }else if(s.kind==="expression"){
        const call=shape(s.head,"@base.@key.@method(&@set)"),owner=call&&env.get(call.base),arg=call&&env.get(call.set);
        if(!call||!owner||owner.type==="set"||arg?.type!=="set")throw SyntaxError("unknown membership target");
        const field=owner.type==="item"?element.fields.get(call.key)?.binding:
          graph.info.layout.fields.get(call.key)?.binding;
        const choices=[...element.defaults].filter(([k])=>{
          const target=element.fields.get(k)?.binding;
          return target&&sameBinding(field,target);
        });
        if(!field||choices.length!==1||choices[0][1].ops.get(call.method)?.effect!=="retain")
          throw SyntaxError("unverified membership filter");
        const op=availableMethods(field).get(call.method)?.fn;
        const param=op&&shape(op.params[0].type,"&@set<@key>");
        if(!param||!sameBinding(field.owner.find([param.set]),filter.set)||
           !sameBinding(field.owner.find([param.key]),filter.key))
          throw SyntaxError("collector and filter disagree on the index type");
        lines.push(owner.code+"."+typeName(call.key)+"."+typeName(call.method)+"("+arg.code+");");
      }else throw SyntaxError("unsupported retention statement");
    }
    return lines.join("\n");
  }
  return (fn.decl.vis?"export ":"")+"function "+typeName(fn.name)+"("+b+": "+type+"<unknown>) {\n"+
    indent(block(fn.body!,new Map(),true))+"\n}";
}
