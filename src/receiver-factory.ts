// Constructor families shared by consumers of Into<T>. Resolve signatures
// before reading any literals, including those produced by macro_rules.
import {functionHeader,parts,type Row} from "./item-syntax";
import {metadataAttribute} from "./item-attributes";
import {expandImports,importRules,type Rule} from "./macro-imports";
import {typedIntegerText} from "./package-constants";
import {indent} from "./record-code";
import {memberName,structure,typeName} from "./record-fields";
import {declaration,type Declaration,type RecordBinding} from "./record-index";
import {groupEnd} from "./rust";
import {type Portion,type ReceiverGraph} from "./receiver-contract";
import {copied,valueType,ValueEnums} from "./receiver-enum";
import {id,implementations} from "./receiver-inputs";
import {decl,equal,members,method,ty,type Type} from "./receiver-types";

export type Constructor={params:Type[];result:Type};
export type Model={b:RecordBinding;fields:Map<string,Type>;constructors:Map<string,Constructor>;conversion?:{alias:string;type:Type};setters?:Map<string,import("./payload-flags").Setter>};
type Capture={name:string;kind:string;type?:string;actual?:string};
type Macro={name:string;args:Capture[];rule:Rule;ts:string};
const check=(type:Type,wanted?:Type)=>{
  if(!wanted||!equal(type,wanted))throw SyntaxError("expected constructor field of type "+type.name);
};

class Initializer{
  locals=new Map<string,Type>();
  constructor(readonly family:Factories,readonly p:Portion,readonly result:Model,readonly args=new Map<string,Capture>()){}
  expression(row:Row,expected:Type):string{
    const [name,op,key]=row;
    if(row.length===1&&(name==="true"||name==="false")){
      check(expected,ty("bool"));
      return name;
    }
    if(this.locals.has(name)){
      const type=this.locals.get(name)!;
      if(row.length===1){check(expected,type);return name;}
      if(row.length===3&&op==="."&&type.binding){
        const model=this.family.models.get(id(type.binding));
        check(expected,model?.fields.get(key));
        return name+"."+key;
      }
      throw SyntaxError("invalid constructor operand "+name);
    }
    const b=name==="Self"?this.result.b:this.p.scope.find([name]);
    if(!b||name!=="Self"&&name!==b.name)throw SyntaxError("unknown value in constructor "+name);
    check(expected,ty(b.name,[],b));
    const {graph,enums}=this.family;
    if(op==="{"&&groupEnd(row,1)===row.length&&id(b)===id(this.result.b))
      return this.fields(row.slice(2,-1),this.result.fields);
    if(op!=="::")throw SyntaxError("expected associated constructor");
    if(b.kind==="struct"){
      const cls=graph.classes.get(b.owner)?.get(b.name),fn=cls?.methods.get(key);
      if(!fn||fn.instance||fn.type!==b.name||fn.params.join()!=="TryInto<u64>"||row.length!==6||
         row[3]!=="("||row[5]!==")")throw SyntaxError("unsupported scalar conversion "+name+"::"+key);
      const arg=this.args.get(row[4]);
      if(!arg||!["literal","expr"].includes(arg.kind)||arg.type)throw SyntaxError("expected scalar constructor argument");
      arg.type="number";
      return graph.text(this.p,expected)+"."+key+"("+arg.name+")";
    }
    const info=enums.add(b),choice=info.cases.get(key),capture=this.args.get(key);
    if(capture&&capture.kind==="ident"&&!capture.type&&row.length===3&&info.mode==="named"){
      capture.type=graph.text(this.p,expected);
      capture.actual=id(b);
      return capture.name;
    }
    if(!choice)throw SyntaxError("invalid variant "+b.name+"::"+key);
    if(choice.fields){
      if(row[3]!=="{"||groupEnd(row,3)!==row.length)throw SyntaxError("expected variant fields");
      const fields=new Map([...choice.fields].map(([k,f])=>[k,valueType(b,f.type)]));
      return "{ "+key+": "+this.fields(row.slice(4,-1),fields)+" }";
    }
    const prefix=graph.text(this.p,expected)+"."+key;
    if(choice.tuple){
      if(row[3]!=="("||groupEnd(row,3)!==row.length)throw SyntaxError("expected tuple variant");
      const args=parts(row.slice(4,-1),true);
      if(args.length!==choice.tuple.length)throw SyntaxError("wrong tuple arity");
      return prefix+"("+args.map((a,i)=>this.expression(a,valueType(b,choice.tuple![i]))).join(", ")+")";
    }
    if(row.length!==3)throw SyntaxError("unexpected unit payload");
    return info.mode==="named"?JSON.stringify(key):prefix;
  }
  fields(body:Row,types:Map<string,Type>){
    const seen=new Set<string>(),lines:string[]=[];
    for(const arg of parts(body,true)){
      const key=memberName(arg[0]),t=types.get(key);
      if(!t||seen.has(key)||arg.length>1&&arg[1]!==":")throw SyntaxError("unexpected initializer "+key);
      seen.add(key);
      const value=this.expression(arg.length===1?arg:arg.slice(2),t);
      lines.push(arg.length===1?key:key+": "+value);
    }
    if(seen.size!==types.size)throw SyntaxError("incomplete record initializer");
    return "{ "+lines.join(", ")+" }";
  }
}

function localRule(d:Declaration,model:Model,impl:Row){
  const s=model.b.owner.source(),name=d.row[0],def=s.macros.get(name);
  if(!def||def[2]!==name||d.start!==0||d.row[1]!=="!"||d.row[2]!=="("||
      groupEnd(d.row,2)!==d.row.length-1||d.row.at(-1)!==";")throw SyntaxError("invalid associated macro");
  const defs=s.tokens.reduce((n,t,i)=>n+Number(t==="macro_rules"&&s.tokens[i+1]==="!"&&s.tokens[i+2]===name),0);
  const at=s.tokens.findIndex((t,i)=>t==="macro_rules"&&s.tokens[i+1]==="!"&&s.tokens[i+2]===name);
  const call=s.tokens.findIndex((t,i)=>t===impl[0]&&impl.every((token,j)=>s.tokens[i+j]===token));
  if(defs!==1||at<0||call<at+def.length)throw SyntaxError("ambiguous constructor macro "+name);
  const rules=importRules(def.slice(4,-1),true);
  if(rules.length!==1)throw SyntaxError("expected a single constructor rule");
  return {def,name,rule:rules[0]};
}

export class Factories{
  models=new Map<string,Model>();
  enums:ValueEnums;
  constructor(readonly graph:ReceiverGraph,readonly standalone=false){this.enums=new ValueEnums(graph);}
  prepare(b:RecordBinding){
    const d=decl(b),data=structure(d);
    if(!data||!data.size||!copied(b)||d.vis!=="pub")throw SyntaxError("expected a Copy product type");
    const fields=new Map<string,Type>();
    for(const [name,f] of data){
      if(f.initial||f.vis!=="pub")throw SyntaxError("inaccessible constructor field "+name);
      fields.set(name,valueType(b,f.type));
    }
    const model:Model={b,fields,constructors:new Map()};
    this.models.set(id(b),model);
    this.graph.roots.set(id(b),b);
    return model;
  }
macro(p:Portion,m:Model,name:string,rule:Rule):Macro{
    const args=parts(rule.pattern).map((r):Capture=>{
      if(r.length!==4||r[0]!=="$"||r[2]!==":")throw SyntaxError("unsupported factory matcher");
      return {name:typeName(r[1]),kind:r[3]};
    });
    if(!args.length||args[0].kind!=="ident"||new Set(args.map(a=>a.name)).size!==args.length)
      throw SyntaxError("expected unique constructor captures");
    const bindings=new Map(args.map((a,i)=>["__capture_"+i,a])),names=[...bindings.keys()];
    if(rule.expansion.some(x=>bindings.has(x)))throw SyntaxError("conflicting constructor capture");
    const template=rule.expansion.flatMap((x,i)=>{
      if(x==="$")return [];
      if(rule.expansion[i-1]!=="$")return [x];
      const slot=args.findIndex(a=>a.name===x);
      if(slot<0)throw SyntaxError("unknown constructor capture");
      return [names[slot]];
    });
    const d=declaration(template),fn=method(d);
    if(d.vis!=="pub"||d.attrs.some(a=>!metadataAttribute(a))||!fn?.body||fn.name!==names[0]||fn.receiver||fn.params.length||
       fn.generics.length||fn.predicates.length||![m.b.name,"Self"].includes(fn.result.join("")))
      throw SyntaxError("invalid constructor expansion");
    bindings.delete(names[0]);
    const body=new Initializer(this,p,m,bindings).expression(fn.body,ty(m.b.name,[],m.b));
    args[0].type="string";
    if(args.some(a=>!a.type||p.imports.has(a.name)||p.compat.has(a.name)||a.name===m.b.name||a.name==="namedFn"))
      throw SyntaxError("unbound factory capture");
    // A second family of callbacks to namedFn would conflate the
    // constructor closures of the whole module and of its projection.
    // A standalone factory can give its returned closure the macro's
    // identifier directly using the same name descriptor.
    if(this.standalone){
      if(args.some(a=>a.name==="Object")||p.imports.has("Object")||m.b.name==="Object"||name==="Object")
        throw SyntaxError("shadowed Object");
      return {name,args,rule,ts:"function "+name+"("+args.map(x=>x.name+": "+x.type).join(", ")+") {\n"+
        '    return Object.defineProperty((): '+m.b.name+' => ('+body+'), "name", { value: '+args[0].name+' });\n}'};
    }
    p.compat.add("namedFn");
    return {name,args,rule,ts:"function "+name+"("+args.map(x=>x.name+": "+x.type).join(", ")+") {\n"+
      "    return namedFn("+args[0].name+", (): "+m.b.name+" => ("+body+"));\n}"};
  }
  expand(row:Row,m:Model,macro:Macro){
    const input=row.slice(3,-2),values=parts(input);
    const expanded=expandImports([macro.rule],input);
    if(!expanded||values.length!==macro.args.length||values.some(x=>x.length!==1))throw SyntaxError("invalid constructor invocation");
    const key=memberName(values[0][0]);
    if(key!==values[0][0]||key==="constructor")throw SyntaxError("unsupported constructor name");
    const fn=method(declaration(expanded));
    if(!fn?.body||fn.name!==key||m.constructors.has(key))throw SyntaxError("conflicting constructor "+key);
    const args=values.map(([token],i)=>{
      if(!i)return JSON.stringify(key);
      const a=macro.args[i];
      if(a.actual){
        const item=this.enums.tables.get(a.actual)?.cases.get(token);
        if(!item||item.fields||item.tuple)throw SyntaxError("expected unit case "+token);
        return JSON.stringify(token);
      }
      const value=typedIntegerText(token,"u64");
      if(!value||BigInt(value.slice(0,-1).replaceAll("_",""))>BigInt(Number.MAX_SAFE_INTEGER))
        throw SyntaxError("invalid conversion literal");
      return value.slice(0,-1);
    });
    m.constructors.set(key,{params:[],result:ty(m.b.name,[],m.b)});
    return key+": "+macro.name+"("+args.join(", ")+"),";
  }
  project(m:Model){
    const {b,fields}=m,p=this.graph.section(b.owner),type=ty(b.name,[],b);
    const source=[decl(b).row.join(" ")],declarationText=["export interface "+typeName(b.name)+" {"];
    for(const [key,t] of fields){
      const text=this.enums.field(p,t);
      declarationText.push("    "+key+": "+text+";");
    }
    declarationText.push("}");
    const methods:string[]=[],macros=new Map<string,Macro>();
    for(const {row,open,trait} of implementations(b)){
      const from=trait.length===4&&trait[0]==="From"&&trait[1]==="<"&&trait[3]===">"&&b.owner.prelude("From");
      if(trait.length&&!from)continue;
      const original:string[]=[];
      for(const item of members(row,open)){
        const r=item.row;
        if(r[1]==="!"){
          const {name,def,rule}=localRule(item,m,row);
          let macro=macros.get(name);
          if(!macro){
            macro=this.macro(p,m,name,rule);
            macros.set(name,macro);
            source.push(def.join(" "));
            declarationText.push("",macro.ts);
          }
          methods.push(this.expand(r,m,macro));
          original.push(r.join(" "));
          continue;
        }
        if(!from&&item.vis!=="pub")continue;
        const header=functionHeader(r,item.start);
        if(!header||header.generics.length||header.predicates.length||header.params.some(v=>v.includes("self"))||
           ![b.name,"Self"].includes(header.result.join("")))continue;
        const fn=method(item);
        if(!fn?.body||fn.receiver||item.attrs.some(a=>!metadataAttribute(a))||m.constructors.has(fn.name))
          throw SyntaxError("invalid constructor "+header.name);
        if(from&&(fn.name!=="from"||fn.params.length!==1||fn.params[0].type.join("")!==trait[2]||
            item.vis||![m.b.name,"Self"].includes(fn.body[0])||fn.body[1]!=="{"))
          throw SyntaxError("expected a record From implementation");
        const init=new Initializer(this,p,m);
        const args=fn.params.map(arg=>{
          const t=valueType(b,arg.type),name=typeName(arg.name);
          if(init.locals.has(name)||t.binding&&!copied(t.binding))throw SyntaxError("invalid factory parameter "+name);
          init.locals.set(name,t);
          return name+": "+this.enums.field(p,t);
        });
        const literal=init.expression(fn.body,type);
        methods.push(memberName(fn.name)+"("+args.join(", ")+"): "+b.name+" {\n    return "+literal+";\n},");
        m.constructors.set(fn.name,{params:[...init.locals.values()],result:type});
        original.push(r.join(" "));
      }
      if(original.length)source.push(row.slice(0,open+1).join(" ")+" "+original.join("\n")+" }");
    }
    if(!methods.length)throw SyntaxError("missing product constructors");
    declarationText.push("","export const "+b.name+" = {",...methods.map(indent),"};");
    p.add(b,source.join("\n"),declarationText.join("\n"));
  }
}
