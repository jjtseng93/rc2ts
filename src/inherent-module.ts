import {identifierToken} from "./rust";
import {diagnosticFunctions} from "./diagnostic-query";
import {widthFunctions} from "./width-body";
import {iteratorQueries} from "./iterator-query";
import {optionFunctions} from "./option-body";
import {concreteFields,concreteCall,derivedVisit,fromValue,visitable} from "./inherent-bindings";
import {castConstructor} from "./inherent-cast";
import {storageKind} from "./collection-types";
import {includes} from "./clock-inputs";
import {parametersAt} from "./item-syntax";
import {decl,formals} from "./receiver-types";
import {equivalent} from "./body-associated";
import type {Vars} from "./input-shapes";
// Compile methods declared outside their receiver's module as free functions.
// This preserves the original owner and works with immutable built-ins: no
// prototype mutation or initialization order between sibling modules.
import {BodyInputs,ensure,readType} from "./body-inputs";
import {BodyMethods,type Value} from "./body-methods";
import {bodyItems} from "./body-module";
import {BodyReader,type Statement,type Expr} from "./body-syntax";
import {implementation} from "./input-operations";
import {parameters} from "./input-shapes";
import {metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,Declaration} from "./record-index";
import {members,method,region,ty,types,type Type} from "./receiver-types";

class Methods extends BodyMethods{
  declare readonly inputs:Inputs;
  private returned?:Expr;
  private declarations=new Set<Expr>();
  override statements(list:Statement[],terminal=true){
    for(const stmt of list)if(stmt.kind==="let"&&stmt.value&&stmt.pattern.length===1)this.declarations.add(stmt.value);
    const end=list.at(-1);
    if(terminal&&end?.kind==="expr"&&!end.semi&&end.value.kind==="path"){
      const name=end.value.path.segments.join("::");
      for(const stmt of list)if(stmt.kind==="let"&&stmt.pattern.join("")===name)this.returned=stmt.value;
    }
    return super.statements(list,terminal);
  }
  override expr(x:Expr,want?:Type){
    return super.expr(x,want??(x===this.returned?this.returns:undefined));
  }
  protected override value(x:Expr,want?:Type):Value{
    if(x.kind==="unary"&&x.op==="!")return {type:ty("bool"),ts:"!"+this.expr(x.value,ty("bool")).ts};
    if(x.kind==="literal"&&["true","false"].includes(x.token))return {type:ty("bool"),ts:x.token};
    if(x.kind==="macro"&&!x.path.qualifier&&x.path.segments.length===1){
      const key=x.path.segments[0];
      ensure(x.path.args.every(t=>!t.length)&&["debug_assert","assert"].includes(key)&&this.inputs.scope.prelude(key),"unsupported macro "+key);
      const [stmt,extra]=new BodyReader(x.input).read();
      ensure(stmt?.kind==="expr"&&!stmt.semi&&!extra,"expected single assertion");
      const cond=this.expr(stmt.value,ty("bool"));
      if(key==="debug_assert"&&!this.inputs.debug)return {type:ty("()"),ts:"undefined"};
      this.inputs.helpers.add(key);
      return {type:ty("()"),ts:key+"("+cond.ts+")"};
    }
    if(x.kind==="if"&&x.no){
      const test=this.expr(x.test,ty("bool")),yes=this.expr(x.yes,want),no=this.expr(x.no,yes.type);
      return {type:yes.type,ts:"("+test.ts+" ? "+yes.ts+" : "+no.ts+")"};
    }
    if(x.kind==="block"&&!x.modifier&&!x.label){
      const [s,rest]=x.statements;ensure(s?.kind==="expr"&&!s.semi&&!s.attrs.length&&!rest,"unsupported inline block");
      return this.expr(s.value,want);
    }
    if(x.kind==="struct"&&!x.base&&!x.defaults){
      const path=x.path.segments,b=this.inputs.scope.find(path);
      ensure(b?.owner.local&&!x.path.qualifier&&x.path.args.every(g=>!g.length),"unresolved struct literal");
      const lifetimes=[...this.vars.types].filter(([n])=>n.startsWith("$")).map(([,t])=>t);
      const t=ty(b.name,lifetimes,b),name=this.inputs.use(path,b)+types(lifetimes.map(l=>l.name));
      const {fields,get,b:source}=concreteFields(this.inputs.scope,t);
      const visit=derivedVisit(source);
      const checks:Row=[];
      if(visit)ensure(fields.size&&[...fields.keys()].every((k,i)=>x.fields[i]?.name===k),"unexpected visitor field order");
      const values:Row=[];
      ensure(fields.size===x.fields.length,"incomplete struct initialization");
      for(const field of x.fields){
        ensure(!field.attrs.length&&fields.has(field.name),"unexpected field");
        const value=field.value?this.expr(field.value):this.locals.get(field.name);
        ensure(value&&equivalent(value.type,get(field.name)),"incorrect field "+field.name);
        this.inputs.member(b,field.name,field.name+": "+this.inputs.internal(value.type)+";");
        values.push(field.name+(field.value?": "+value.ts:""));
        if(visit){
          ensure(value.type.binding&&this.locals.get(value.ts)===value,"expected visitor input");
          visitable(value.type);
          this.inputs.member(value.type.binding,"has_escaping_bound_vars","has_escaping_bound_vars(): boolean;");
          checks.push(value.ts+".has_escaping_bound_vars()");
        }
        fields.delete(field.name);
      }
      if(visit){
        this.inputs.member(b,"has_escaping_bound_vars","has_escaping_bound_vars(): boolean;");
        values.push("has_escaping_bound_vars(){ return "+checks.join(" || ")+"; }");
      }
      if(this.declarations.has(x))return {type:t,annotation:name,ts:"{ "+values.join(", ")+" }"};
      return {type:t,ts:"({ "+values.join(", ")+" } satisfies "+name+")"};
    }
    if(x.kind==="call"&&x.callee.kind==="path"){
      const {segments,args,qualifier}=x.callee.path,[name,key]=segments;
      ensure(!qualifier&&segments.length===2&&args.every(a=>!a.length)&&!this.locals.has(name),"invalid constructor");
      const b=this.inputs.scope.find([name]);
      ensure(b?.owner.local&&b.name===name,"unknown constructor");
      this.inputs.use([name],b);
      const vs=x.args.map(a=>this.expr(a));
      const {ctor,cast,result}=castConstructor(this.inputs,b,key,vs.map(v=>v.type));
      this.inputs.statics.set(name,ctor);
      this.inputs.statics.set("FromProjection",cast);
      return {type:result,ts:name+"."+key+"("+vs.map(v=>v.ts).join(", ")+", new FromProjection<$tcx>())"};
    }
    return super.value(x,want);
  }
}
class Inputs extends BodyInputs{
  debug=true;
  statics=new Map<string,string>();
  protected override imports(names:Row,spec:string){
    return [...super.imports(names.filter(n=>!this.statics.has(n)),spec),...Array.from(this.statics,([name,path])=>'import { '+name+' } from '+JSON.stringify(path)+';')];
  }
  helpers=new Set<string>();
  override field(base:Type,key:string,vars:Vars){
    if(base.binding?.kind!=="type")return super.field(base,key,vars);
    const field=concreteFields(this.scope,base).get(key);
    this.member(base.binding,key,"readonly "+key+": "+this.internal(field)+";");
    return field;
  }
  override call(base:Type,key:string,values:Type[],vars:Vars,mutable:boolean,want?:Type):Type{
    const b=base.binding;
    if(b?.kind==="type"&&key==="push"&&values.length===1){
      const {params,end}=formals(b),{row}=decl(b),v=b.owner.find([row[end+1]]),g=parametersAt(row,end+2);
      ensure(row[end]==="="&&row[g.end]===";"&&params.length===base.args.length&&g.params.length===1,"unresolved storage");
      const args=parameters(params);
      for(const [i,p] of params.entries())args.types.set(region(p),base.args[i]);
      const item=readType(b.owner,g.params[0],args);
      ensure(mutable&&base.borrow==="mut"&&v&&storageKind(v)==="ThinVec"&&equivalent(item,values[0])&&
        includes(v.owner.packageTokens?.()??[],"pub fn push(&mut self,val:T)"),"unverified vector push");
      this.member(b,key,"push(value: "+this.internal(values[0])+"): void;");
      return ty("()");
    }
    if(b&&key==="into"&&!values.length&&want&&this.scope.prelude("Into")){
      fromValue(base,want);
      this.member(b,key,"into(): "+this.internal(want)+";");
      return want;
    }
    if(b&&!values.length&&(b.kind==="type"||base.args.some(a=>a.binding))){
      const result=concreteCall(this.scope,base,key);
      this.member(b,key,key+"(): "+this.internal(result)+";");
      return result;
    }
    return super.call(base,key,values,vars,mutable,want);
  }
}
function functionItem(d:Declaration,view:Inputs,model?:ReturnType<typeof implementation>){
  const fn=method(d,true,true);
  ensure(fn?.body&&d.row[d.start]==="fn"&&d.attrs.every(a=>metadataAttribute(a))&&
    !fn.predicates.length&&!!model===!!fn.receiver,"expected plain function or method");
  ensure(model||fn.name!=="main","entry point requires main dispatch");
  const args=[...model?.params??[],...fn.generics];
  ensure(args.every(p=>p.length===(p[0]==="'"?2:1)),"unsupported method bounds");
  const vars=parameters(args),fields:Row=[];
  if(model)vars.types.set("Self",model.self);
  const result=readType(view.scope,fn.result,vars),checker=new Methods(view,vars,result);
  if(model){
    const borrow=fn.receiver==="mut"?"mut" as const:fn.receiver==="shared"?"shared" as const:undefined;
    checker.bind("self",{ts:"self",type:{...model.self,borrow},mutable:borrow==="mut"});
    fields.push("self: "+view.type(model.receiver,model.self));
  }
  for(const [i,p] of fn.params.entries()){
    const name=p.name==="_"?"_"+i:typeName(p.name),type=readType(view.scope,p.type,vars);
    checker.bind(name,{ts:name,type,mutable:type.borrow==="mut"});
    fields.push(name+": "+view.type(p.type,type));
  }
  const body=checker.body(fn.body);
  const returns=result.name==="()"?"":": "+view.type(fn.result,result);
  const key=typeName(fn.name),code=(d.vis?"export ":"")+"function "+key+types(args.map(region))+
    "("+fields.join(", ")+")"+returns+" {\n"+indent(body)+"\n}";
  return {key,code};
}
export function inherentModule(tokens:Row,ctx:RecordIndex,debug=true){
  const m=bodyItems(tokens);
  if(tokens.includes("struct_span_code_err")&&tokens.includes("match")&&m.uses.some(u=>u.glob)&&m.items.every(d=>d.row[d.start]==="fn"))return diagnosticFunctions(m,ctx,debug);
  if(m.uses.some(u=>u.glob)&&tokens.includes("Cow")&&tokens.includes("format")&&tokens.includes("match")&&m.items.every(d=>d.row[d.start]==="fn"))return widthFunctions(m,ctx);
  if(tokens.includes("where")&&tokens.includes("filter_map")&&tokens.includes("Option")&&m.items.every(d=>d.row[d.start]==="fn"))return iteratorQueries(m,ctx);
  // Let the module resolver keep the original named import or re-export
  // for pure forwarding functions. An identity or a plain field read does
  // not require a second, local contract for the imported receiver.
  if(m.items.every(d=>{
    if(d.row[d.start]!=="fn")return false;
    const body=method(d)?.body;
    if(!body?.length)return false;
    let i=0;
    if(body[i]==="return")i++;
    if(!identifierToken(body[i]))return false;
    i++;
    while(body[i]==="."&&i+1<body.length)i+=2;
    return i===body.length||i+1===body.length&&body[i]===";";
  }))throw SyntaxError("forwarded input uses the ordinary import path");
  const view=new Inputs(ctx,m.uses),keys=new Set(m.uses.map(u=>u.local)),out:Row=[];
  view.debug=debug;
  if(tokens.includes("?")&&tokens.includes("match")&&tokens.includes("Option")&&m.items.every(d=>d.row[d.start]==="fn"))return optionFunctions(m,ctx);
  for(const d of m.items){
    const model=d.row[d.start]==="impl"?implementation(ctx.scope,d):undefined;
    if(model)ensure(model.b.owner!==ctx.scope,"local implementation");
    out.push(...d.notes);
    for(const item of model?members(d.row,model.open):[d]){
      const fn=functionItem(item,view,model);
      ensure(!keys.has(fn.key),"duplicate function "+fn.key);keys.add(fn.key);
      out.push(fn.code,"");
    }
  }
  ensure(out.length,"empty functions module");
  for(const helper of view.helpers)ensure(!keys.has(helper),"shadowed helper");
  const helpers=view.helpers.size?['import { '+[...view.helpers].join(", ")+' } from "@rc2ts/compat";']:[];
  return [...m.header,...view.publish(),...helpers,"",...out,...m.footer].join("\n").trimEnd()+"\n";
}

export function inherentBodies(tokens:Row,index:()=>RecordIndex,debug=true){
  if(!tokens.includes("fn")||!tokens.includes("use"))return;
  try{return inherentModule(tokens,index(),debug);}
  catch(error){if(!(error instanceof SyntaxError))throw error;}
}
