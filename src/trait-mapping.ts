// A mapping can store callbacks that borrow the parser instance. Keep the
// higher-ranked borrow in the input contract and specialize the context
// only to operations actually observed at the callback's call sites.
import {directiveFlag} from "./directive-flag";
import {directiveMapping} from "./directive-mapping";
import {deferredMapping} from "./trait-deferred";
import {ensure} from "./body-inputs";
import {sameBinding,inputType,parameters} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {memberName,structure,typeName} from "./record-fields";
import {ty,type Type} from "./receiver-types";
import {attributes,declaration,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd,itemEnd} from "./rust";
import {associatedType,constantImplementation,thinVector,type Implementation} from "./trait-constants";
import {methodStatements} from "./trait-control";
import {expressionContext,traitMethod} from "./trait-methods";
import {TraitProjections} from "./trait-projections";
import {globValueImports} from "./trait-value-imports";
import {Values} from "./trait-values";
import {readDirective,visibility,type Directives} from "./use";
import {parserGroup} from "./trait-group";
import {mappingFamily,type Mapping} from "./trait-mapping-contract";

function callback(v:Values,contract:Mapping,fields:Map<string,Type>,row:Row){
  const {scope}=v.ctx;
  const {context,args}=contract,params=shape(row.slice(0,7),"|@state, @cx, @args|");
  ensure(params&&row[7]==="{"&&groupEnd(row,7)===row.length,"invalid borrowed closure");
  const values=[params.state,params.cx,params.args];
  const self=params.state==="this"?"self":typeName(params.state);
  const cx=typeName(params.cx),arg=typeName(params.args);
  ensure(new Set(values).size===3&&new Set([self,cx,arg]).size===3&&
    values.every(id=>!v.imports.has(id)&&!fields.has(id)),"shadowed closure argument");
  const refs=parameters([]);
  const receiver=inputType(scope,["&","mut",context.name,"<","'","_",",","'","_",">"],refs);
  const item=inputType(scope,["&",args.name],refs);
  ensure(sameBinding(receiver.binding,context)&&sameBinding(item.binding,args),"invalid borrowed inputs");
  const locals=new Map([[params.state,ty("$state")],[params.cx,receiver],[params.args,item]]);
  const aliases=new Map(self===params.state?[]:[[params.state,self]]);
  const ctx=expressionContext(v,locals,aliases,new Set(),{fields,mutable:true});
  const body=row.slice(8,-1),lines:Row=[];
  ensure(methodStatements(ctx,body,lines)===body.length&&!ctx.vectors?.size,"incomplete mapping closure");
  return "("+[self,cx,arg].join(", ")+") => {\n"+lines.map(line=>line?indent(line):"").join("\n")+"\n}";
}
function tuples(v:Values,m:Mapping,fields:Map<string,Type>,row:Row){
  ensure(row[0]==="&"&&row[1]==="["&&groupEnd(row,1)===row.length,"expected a static slice");
  const result:Row=[];
  for(const t of parts(row.slice(2,-1),true)){
    ensure(t[0]==="("&&groupEnd(t,0)===t.length,"mapping tuple");
    const args:Row=[];
    let pos=1;
    for(const type of [{name:"&[]",args:[m.symbol]},m.template,m.stability]){
      const start=pos;
      while(pos<t.length&&t[pos]!==",")pos=["[","(","{"].includes(t[pos])?groupEnd(t,pos):pos+1;
      ensure(pos<t.length&&pos>start,"incomplete mapping tuple");
      args.push(v.expression(t.slice(start,pos++),type));
    }
    args.push(callback(v,m,fields,t.slice(pos,t.at(-2)===","?-2:-1)));
    result.push("[\n"+indent(args.join(",\n")+",")+"\n]");
  }
  ensure(result.length,"empty mapping");
  return "["+result.join(", ")+"]";
}
function render(v:Values,m:Mapping,plan:Implementation,star:Row){
  const {scope}=v.ctx,base=v.use(plan.trait.binding,true,plan.path[0]);
  const ctx=v.use(m.context),args=v.use(m.args);
  ensure(args&&sameBinding(scope.find([...star,m.mapping.name]),m.mapping)&&
    sameBinding(scope.find([m.mapping.name]),m.mapping),"mapping import");
  const alias=v.glob?v.glob.alias+".":"";
  const lines:Row=[],fields=new Map<string,Type>();
  const d=scope.source().items.get(plan.name)!,props=structure(d);
  ensure(props?.size&&d.attrs.length===1&&d.attrs[0].join("")==="derive(Default)"&&
    scope.prelude("Default")&&!scope.macro(["Default"]),"expected derived default state");
  for(const [key,f] of props){
    const t=associatedType(scope,f.type),b=t.args[0]?.binding;
    ensure(!f.initial&&!f.vis&&t.args.length===1&&b&&!t.args[0].args.length&&
      !t.binding&&!plan.methods.has(key)&&!plan.values.has(key),"unsupported default field "+key);
    if(t.name==="ThinVec"){
      const vector=scope.find([f.type[0]]);
      ensure(vector&&thinVector(vector)&&b.symbolType&&f.type[0]===vector.name,"unverified vector state");
      v.imports.set(vector.name,{id:vector.name,owner:vector.owner,spec:"@rc2ts/collections",value:true});
      lines.push(memberName(key)+" = new "+alias+vector.name+"<"+v.use(b)+">();");
    }else{
      ensure(t.name==="Option"&&scope.prelude("Option"),"invalid optional state");
      lines.push(memberName(key)+": "+v.option()+"<"+v.use(b)+"> = null;");
    }
    fields.set(key,t);
  }
  ensure(plan.values.size===2&&plan.methods.size===1&&plan.methods.has(m.finish.name),"unexpected callback override");
  for(const c of plan.values.values()){
    ensure(c.value,"missing mapping value");
    if(c.name===m.table.name){
      v.use(m.template.binding!);v.use(m.stability.binding!);
      const data=tuples(v,m,fields,c.value);
      lines.push("","readonly "+c.name+": "+alias+m.mapping.name+"<this> = "+data+";");
    }else{
      ensure(c.name===m.targets.name,"unknown mapping constant");
      lines.push("readonly "+c.name+": "+v.type(c.type)+" = "+v.expression(c.value,c.type)+";");
    }
  }
  lines.push("",traitMethod(v,plan,m.finish.name,{fields,mutable:false}));
  ensure(!v.host.size&&!v.collection&&!v.diagnostics.size,"additional mapping inputs");
  return (d.vis?"export ":"")+"class "+plan.name+" extends "+base+"<"+ctx+", "+args+"> {\n"+lines.map(line=>line?indent(line):"").join("\n")+"\n}";
}

export function mappingModule(input:Row,get:()=>RecordIndex){
  if(!input.includes("impl")||!input.includes("const")||!input.includes("Default")||
    !input.includes("Self")||!input.includes("|")||!input.includes("derive"))return;
  if(input.includes("finalize_check")&&input.includes("AcceptMapping")&&input.includes("CREATE")&&input.includes("mixed"))
    return parserGroup(input,get());
  const tokens=input.filter(t=>!t.startsWith("//"));
  const dirs:Directives={uses:[],modules:[]};
  let i=0;
  while(tokens[i]==="use"){
    const end=readDirective(tokens,i,dirs);
    if(end<=i)return;
    i=end;
  }
  const start=visibility(tokens,attributes(tokens,i).end).end;
  const deferred=tokens[start+2]==="("&&tokens.includes("deferred_finalize_check");
  if(tokens[start]!=="struct"||tokens[start+2]!=="{"&&!deferred)return;
  const end=itemEnd(tokens,start),globs=dirs.uses.filter(u=>u.glob);
  const flag=!globs.length&&tokens.includes("gate_diagnostic_attr");
  const directives=globs.length===2&&tokens.includes("parse_directive_items");
  const base=directives&&tokens[end]==="impl"&&tokens[end+1]===tokens[start+1]&&tokens[end+2]==="{"?itemEnd(tokens,end):end;
  if(tokens[base]!=="impl"||tokens[base+2]!=="for"||tokens[base+3]!==tokens[start+1]||
     !directives&&!flag&&globs.length!==1||dirs.uses.some(u=>u.vis||u.selfImport||u.extern))return;
  const stop=itemEnd(tokens,base);
  if(stop!==tokens.length&&(!(directives&&tokens[stop]==="fn"||flag&&tokens[stop]==="impl")||itemEnd(tokens,stop)!==tokens.length))return;
  const ctx=get(),{scope}=ctx;
  const raw=tokens.slice(i,end);
  if(scope.source().items.get(tokens[start+1])?.row.join(" ")!==raw.join(" "))return;
  const trait=scope.find([tokens[base+1]]);
  if(trait?.kind!=="trait"||!trait.owner.local||!trait.owner.source().items.get(trait.name)?.row.includes("Default"))return;
  const plan=constantImplementation(scope,declaration(tokens.slice(base,stop)),true,deferred);
  if(!plan||plan.trait.binding.owner===scope||plan.values.size!==2)return;
  const graph=new TraitProjections(ctx),m=mappingFamily(graph,plan.trait);
  if(deferred&&stop===tokens.length)return deferredMapping(ctx,graph,m,plan,dirs.uses,input.filter(t=>t.startsWith("//")),raw);
  if(flag)return directiveFlag(ctx,graph,m,plan,dirs.uses,input.filter(t=>t.startsWith("//")),tokens.slice(stop));
  if(directives)return directiveMapping(ctx,graph,m,plan,dirs.uses,input.filter(t=>t.startsWith("//")),tokens.slice(end,base),tokens.slice(stop));
  const path=globs[0].path,alias=path.at(-1)?.[0];
  ensure(alias&&/^[a-zA-Z]$/.test(alias)&&!tokens.includes(alias),"conflicting glob alias");
  const v=new Values(graph,ctx,true);v.namedUnits=true;
  v.symbols=new Map();
  render(v,m,plan,path);
  const direct=new Set(dirs.uses.filter(u=>!u.glob).map(u=>u.local));
  ensure([...direct].every(id=>v.imports.has(id)),"unused direct mapping import");
  const g=globValueImports(ctx,graph,dirs.uses,v.imports,v.inputs,true);
  const exports=g?.prelude(v.functions,v.constructors,v.symbols);
  ensure(g&&exports&&exports.names.includes(m.context.name),"unresolved glob");
  const qualified=new Values(graph,ctx,true);
  qualified.namedUnits=true;qualified.symbols=new Map();
  qualified.glob={alias,names:new Set(exports.names),path,factories:new Map(),direct};
  const body=render(qualified,m,plan,path);
  const mapping=ctx.relative(plan.trait.binding.owner,graph.groups.get(plan.trait.binding.owner)!.key);
  qualified.glob.factories.set(m.mapping.name,"export type "+m.mapping.name+"<T> = import("+JSON.stringify(mapping)+")."+
    m.mapping.name+"<T, "+m.context.name+", "+m.args.name+">;");
  graph.publish();
  if(qualified.diagnosticFunctions.length)ctx.provide(ctx.scope,"diagnostics",qualified.diagnosticFunctions.join("\n"));
  g.publish();
  exports.publish(qualified.glob.factories);
  return [...input.filter(t=>t.startsWith("//")),...exports.namespace(alias),"",body,""].join("\n");
}
