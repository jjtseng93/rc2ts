// Walk the actual method graph, including forwarders and empty defaults.
// Dispatch is checked against each callee's signature before emitting it.
import {binding} from "./flow-bindings";
import {parametersAt,type Row} from "./item-syntax";
import {decl,formals,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {recordFields,typeName,variants} from "./record-fields";
import type {RecordBinding} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {remember} from "./visitor-body";
import type {ContextUse} from "./visitor-contexts";
import {expectType,local,plain,visitorPatterns,type Locals,type Value} from "./visitor-patterns";
import {bindingParts,expression,forParts,outside,statements,type Expression} from "./visitor-syntax";
import type {VisitorSchema} from "./visitor-schema";
import {visitorMethods} from "./visitor-trait";

export function substitute(template:string,a:Capture){
  return template.replace(/@(\w+)/g,(_,k)=>typeName(a[k]));
}

export function recordWalker(trait:RecordBinding,a:Capture,schema:VisitorSchema,factory?:(slot:Row)=>string,mutableInput=false){
  const {head,life,items}=visitorMethods(trait),scope=trait.owner;
  if(life!==a.life)throw SyntaxError("unresolved visitor lifetime");
  const code=new Map<string,string>(),active=new Set<string>();
  const patterns=visitorPatterns(schema);
  const used:ContextUse={units:new Map(),predicates:new Set()};
  const context=binding(scope,a.context,"enum"),tags=variants(decl(context).row.slice(formals(context).end+1,-1));
  const bool=(code:string):Value=>({type:["bool"],code});
  const test=(v:Value)=>expectType(v,["bool"]).code;
  const applied=(type:string)=>[type,"<","'",life,">"];

  function target(id:string){
    const fn=items.get(id);
    if(!fn?.body||fn.receiver!=="mut"||fn.generics.length||fn.predicates.length||fn.result.length||fn.decl.attrs.length)
      throw SyntaxError("unresolved visitor method "+id);
    return fn;
  }
  function read(expr:Expression,env:Locals,expected?:Row):Value{
    const arg=(e:Expression)=>read(e,env);
    if(expr.kind==="path"){
      const [id,name]=expr.path;
      if(expr.path.length===1&&env.has(id))return env.get(id)!;
      if(expr.path.length===2&&id===a.location){
        schema.select(id,"struct");
        remember(a,"start",name);
        return {type:[id],code:id+"."+name};
      }
    }
    if(expr.kind==="field")return patterns.field(arg(expr.base),expr.key);
    if(expr.kind==="unary"){
      const v=arg(expr.value);
      if(expr.op==="*"&&v.type[0]==="&")return {type:plain(v.type),code:v.code};
      if(expr.op==="!"){
        const value=test(v);
        return bool(value.startsWith("!")?value.slice(1):"!"+value);
      }
    }
    if(expr.kind==="binary"&&["||","&&"].includes(expr.op))
      return bool(test(arg(expr.lhs))+" "+expr.op+" "+test(arg(expr.rhs)));
    if(expr.kind==="select"){
      const condition=test(arg(expr.test)),yes=arg(expr.yes),no=expectType(arg(expr.no),yes.type);
      return {type:yes.type,code:condition+" ? "+yes.code+" : "+no.code};
    }
    if(expr.kind==="call"&&expr.path.length===2&&expr.args.length===1){
      const [id,variant]=expr.path,slot=expr.args[0];
      if(id===a.context){
        const data=tags.get(variant)?.tuple;
        if(slot.kind!=="path"||slot.path.length!==2||data?.length!==1||data[0].join("")!==slot.path[0])
          throw SyntaxError("invalid context variant");
        const members=used.units.get(variant)??new Set<string>();
        used.units.set(variant,members.add(typeName(slot.path[1])));
        if(factory)return {type:[id],code:id+"."+variant+"("+factory(slot.path)+")"};
        return {type:[id],code:"{ tag: "+JSON.stringify(variant)+", data: "+JSON.stringify(slot.path[1])+" }"};
      }
      remember(a,"tyContext",id);
      remember(a,"at",variant);
      const loc=expectType(arg(slot),[a.location]);
      if(factory)return {type:[id],code:id+"."+variant+"("+loc.code+")"};
      return {type:[id],code:"{ "+variant+": "+loc.code+" }"};
    }
    if(expr.kind==="method"){
      const {base,key,args}=expr;
      if(base.kind==="path"&&base.path.join("")==="self"){
        const fn=target(key);
        if(args.length!==fn.params.length)throw SyntaxError("visitor argument count");
        const values=args.map((e,i)=>{
          const t=fn.params[i].type;
          return expectType(read(e,env,t),t).code;
        });
        visit(fn);
        return {type:[],code:"this."+typeName(key)+"("+values.join(", ")+")"};
      }
      const receiver=arg(base),type=plain(receiver.type);
      if(args.length)throw SyntaxError("unsupported visitor argument");
      if(type[0]===a.context){
        used.predicates.add(typeName(key));
        return bool(key+"("+receiver.code+")");
      }
      if(base.kind==="field"&&key==="is_empty"){
        const params=parametersAt(type,1);
        if(params.params.length!==1||params.end!==type.length)throw SyntaxError("invalid visitor list");
        remember(a,"list",type[0]);
        remember(a,"projection",base.key);
        requireShape(params.params[0],"@placeElement<'@life>",a);
        return bool("!"+receiver.code+".length");
      }
      if(expected){
        requireShape(type,"@place<'@life>",a);
        schema.select(a.place,"struct");
        remember(a,"ref",key);
        requireShape(expected,"@reference<'@life>",a);
        schema.select(a.reference,"struct");
        return {type:expected,code:key+"("+receiver.code+")"};
      }
    }
    throw SyntaxError("unknown visitor operation");
  }

  function loop(head:Row,block:Row,env:Locals){
    const {pattern,value}=forParts(head),items=expression(value),inner=new Map(env);
    if(items.kind==="method"&&items.key==="rev"&&!items.args.length&&items.base.kind==="method"&&!items.base.args.length){
      const iter=items.base,source=expectType(read(iter.base,env),applied(a.reference));
      remember(a,"iterate",iter.key);
      const names=shape(pattern,"(@prefix,@element)");
      if(!names||names.prefix===names.element||env.has("i")||[names.prefix,names.element].includes("i"))
        throw SyntaxError("invalid projection loop");
      const prefix=local(inner,names.prefix,{type:source.type,code:names.prefix});
      const elem=local(inner,names.element,{type:applied(a.placeElement),code:names.element});
      const bind="let ["+prefix+", "+elem+"] = "+iter.key+"("+source.code+", i);";
      return "for (let i = "+source.code+"."+a.projection+".length - 1; i >= 0; i--) {\n"+
        indent(bind+"\n"+emit(block,inner))+"\n}";
    }
    const list=read(items,env),values=plain(list.type),id=shape(pattern,"@name")?.name;
    if(!id||values[0]!=="Vec"||list.type[0]!=="&")throw SyntaxError("unsupported visitor loop");
    const element=parametersAt(values,1).params[0];
    local(inner,id,{type:["&",...element],code:id});
    return "for (const "+id+" of "+list.code+") {\n"+indent(emit(block,inner))+"\n}";
  }

  function emit(row:Row,env:Locals):string{
    const lines:Row=[],value=(r:Row)=>read(expression(r),env);
    for(const {kind,head,block,otherwise} of statements(row)){
      if(kind==="let"){
        const {pattern,value:rhs,mut}=bindingParts(head),end=outside(rhs,"else");
        const input=value(rhs.slice(0,end));
        if(end!==rhs.length){
          const bug=shape(rhs.slice(end),"else{@module::bug!()}");
          if(!bug||scope.find([bug.module,"bug"])?.kind!=="macro")throw SyntaxError("unresolved failure macro");
          lines.push(patterns.guard(pattern,input,env));
        }else if(pattern.length===1){
          const id=local(env,pattern[0],{type:input.type,code:pattern[0],mutable:mut});
          lines.push("let "+id+" = "+input.code+";");
        }else lines.push(patterns.pattern(pattern,input,env));
      }else if(kind==="for")lines.push(loop(head,block!,env));
      else if(kind==="match")lines.push(patterns.match(block!,value(head),env,emit));
      else if(kind==="if"){
        const inner=new Map(env),linesIn:Row=[];
        let condition:string;
        if(head[0]==="let"){
          const {pattern,value:rhs}=bindingParts(head),input=value(rhs),t=plain(input.type);
          if(pattern[0]!=="Some"||pattern[1]!=="("||pattern.at(-1)!==")"||t[0]!=="Option")throw SyntaxError("visitor if-let");
          const box=parametersAt(t,1).params[0];
          if(box[0]!=="Box")throw SyntaxError("visitor optional payload");
          const type=parametersAt(box,1).params[0];
          condition=input.code+" !== null";
          linesIn.push(patterns.pattern(pattern.slice(2,-1),{type:["&",...type],code:input.code},inner));
        }else condition=test(value(head));
        linesIn.push(emit(block!,inner));
        let text="if ("+condition+") {\n"+indent(linesIn.join("\n"))+"\n}";
        if(otherwise)text+=" else {\n"+indent(emit(otherwise,new Map(env)))+"\n}";
        lines.push(text);
      }else if(kind==="expression"&&head[1]==="="){
        const dest=env.get(head[0]);
        if(!dest?.mutable)throw SyntaxError("immutable visitor binding");
        lines.push(dest.code+" = "+expectType(value(head.slice(2)),dest.type).code+";");
      }else if(kind==="expression")lines.push(expectType(value(head),[]).code+";");
      else throw SyntaxError("unsupported visitor control flow");
    }
    return lines.join("\n");
  }

  function visit(fn:Method){
    if(code.has(fn.name))return;
    if(active.has(fn.name))throw SyntaxError("recursive visitor default");
    active.add(fn.name);
    const env:Locals=new Map();
    const params=fn.params.map(({type,name,mutable})=>{
      if(name!=="_")local(env,name,{type,code:name,mutable});
      return name+": "+schema.signature(plain(type));
    });
    let body=emit(fn.body!,env);
    if(mutableInput&&fn.name==="super_place"&&a.projection){
      // A shared walker may receive a narrower mutable input through
      // any override. Check its index and projection before reading it.
      const place=fn.params[0].name,b=schema.select(plain(fn.params[0].type)[0],"struct");
      const fields=recordFields(decl(b).row.slice(formals(b).end+1,-1));
      const indices=[...fields.values()].filter(f=>f.type.join("")===a.index);
      if(indices.length!==1||!fields.has(a.projection))throw SyntaxError("invalid place input");
      body='if (typeof '+place+' !== "object" || '+place+' === null || !("'+indices[0].name+'" in '+place+' && "'+a.projection+'" in '+place+')) throw TypeError("invalid place");\n'+body;
    }
    code.set(fn.name,typeName(fn.name)+"("+params.join(", ")+") {"+(body?"\n"+indent(body)+"\n":"")+"}");
    active.delete(fn.name);
  }

  const entry=target(a.entry),callback=target(a.local);
  if(entry.params.length!==1||callback.params.length!==3||callback.params.some((p,i)=>p.type.join("")!==[a.index,a.context,a.location][i]))
    throw SyntaxError("invalid visitor signature");
  requireShape(entry.params[0].type,"&@record<'@life>",a);
  visit(entry);
  if(!code.has(a.local))throw SyntaxError("visitor does not reach overridden method");
  const selected=[...items.values()].filter(fn=>code.has(fn.name));
  const source=[head.join(" ")+" {",...selected.map(fn=>fn.decl.row.join(" ")),"}"].join("\n");
  const ts="export class "+trait.name+"<$"+life+"> {\n"+selected.map(fn=>indent(code.get(fn.name)!)).join("\n")+"\n}";
  return {source,ts,used,code};
}
