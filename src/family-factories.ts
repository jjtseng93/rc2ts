// Static calls cannot be synthesized from input contracts. Follow an
// actual From impl to a complete provider, including its constructor
// projection. Only an exported converter for the exact source type can
// serve as the projection's conversion argument.
import {projectedConstructor} from "./alias-relations-api";
import {bodyDeclaration} from "./body-declarations";
import {ensure} from "./body-inputs";
import {sameRow} from "./body-obligations";
import type {Expr} from "./body-syntax";
import {contextParam,FamilyData,implementations} from "./family-data";
import {path,type Value} from "./family-patterns";
import {safe} from "./family-types";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import type {RecordBinding,RecordScope} from "./record-index";

function conversion(from:RecordBinding,to:RecordBinding,s:RecordScope){
  const found=[];
  for(const scope of s.implScopes?.(to)??[]){
    if(!scope.local||!scope.prelude("From"))continue;
    for(const row of scope.source().implementations){
      const head=row.row.slice(0,row.row.indexOf("{"));
      if(!head.includes("From")||!head.includes(to.name)||!head.includes(from.name))continue;
      const d=bodyDeclaration(row,{signaturesOnly:true});
      if(d.kind!=="impl"||d.trait?.kind!=="path"||!sameRow(d.trait.path.segments,["From"])||
        d.self.kind!=="path"||!sameBinding(scope.find(d.self.path.segments),to))continue;
      const args=d.trait.path.args[0],input=args[0];
      if(args.length!==1||input.kind!=="type"||input.type.kind!=="path"||
        !sameBinding(scope.find(input.type.path.segments),from))continue;
      const p=d.params[0],m=d.items[0];
      ensure(d.params.length===1&&d.items.length===1&&!d.predicates.length&&!d.modifiers.length&&!d.negative&&
        !d.vis&&!d.attrs.length&&sameRow(d.self.row,[to.name,"<",p.name,">"])&&
        sameRow(input.row.slice(-4),[from.name,"<",p.name,">"])&&m.kind==="fn"&&m.name==="from"&&
        !m.modifiers.length&&!m.params.length&&!m.predicates.length&&!m.receiver&&!m.variadic&&
        m.args.length===1&&sameRow(m.args[0].type.row,input.row)&&m.result&&sameRow(m.result.row,["Self"]),
        "unexpected conversion implementation");
      found.push({scope,d,parameter:p.name});
    }
  }
  ensure(found.length===1,"missing or ambiguous family conversion");
  return found[0];
}
type Request={owner:RecordScope;name:string;kind:RecordBinding;method:string;input:RecordBinding};
export class FamilyFactories{
  readonly requests:Request[]=[];
  readonly routes=new Map<string,{name:string;owner:RecordScope;target:RecordBinding}>();
  private readonly values=new Set<string>();
  private readonly constructors=new Set<string>();
  private readonly converters=new Map<string,string>();
  constructor(readonly data:FamilyData){}
  call(p:Row,args:Expr[],want:string,expr:(e:Expr)=>Value){
    const {types}=this.data,ext=types.external.get(want),method=p.at(-1)!;
    ensure(ext?.binding.kind==="type"&&p.length>=2&&sameBinding(types.scope.find(p.slice(0,-1)),ext.binding)&&
      args.length===3,"invalid exported constructor "+p.join("::"));
    const b=ext.binding,name=safe(b.name),items=[...implementations(types,b,method)];
    ensure(items.length===1,"missing constructor "+method);
    const {scope,d,fn}=items[0],I=types.variable;
    ensure(!fn.receiver&&d.params.length===1&&sameRow(d.self.row,[name,"<",I,">"])&&
      fn.result&&sameRow(d.self.row,fn.result.row),"invalid constructor target");
    contextParam(types,scope,d,I);
    const sig=types.familyMethod(fn,types.environment(I,scope)),item=args[1],kinds=types.external.get(sig.args[1]);
    ensure(sig.args.length===3&&!sig.params.length&&sig.result===want&&item.kind==="struct"&&!item.defaults&&
      !item.base&&kinds,"missing constructor payload");
    const variant=this.data.variant(sig.args[1],path(item.path));
    ensure(variant.form==="struct"&&variant.fields.length===item.fields.length,"wrong constructor case");
    const fields=variant.fields.map((f,i)=>{
      const x=item.fields[i];
      ensure(!x.attrs.length&&x.name===f.name,"unexpected constructor field");
      const field=this.data.field(variant,i);
      const v=expr(x.value??{kind:"path",path:{segments:[x.name],args:[[]]},at:item.at,end:item.end});
      ensure(v.type===field.type,"wrong field type for "+field.name);
      return v.code===field.name?field.name:field.name+": "+v.code;
    });
    const cx=expr(args[0]),values=expr(args[2]);
    ensure(cx.type===sig.args[0]&&values.type===sig.args[2],"invalid constructor argument types");
    this.requests.push({owner:scope,name,kind:kinds.binding,method,input:b});
    const tag="{ tag: "+JSON.stringify(variant.name)+", "+fields.join(", ")+" }";
    const into=this.converters.get(name)??"$into"+(this.converters.size||"");
    this.converters.set(name,into);
    return {type:want,code:name+"."+method+"("+cx.code+", "+tag+", "+values.code+", "+into+")"};
  }
  convert(x:Value,want:string):Value{
    const {types}=this.data,{input}=types,ctx=input.ctx;
    const from=types.external.get(x.type),to=types.external.get(want);
    ensure(x.dynamic&&from?.binding.kind==="type"&&to?.binding.kind==="type"&&
      sameRow(from.args,[types.variable])&&sameRow(to.args,from.args),"invalid family alias conversion");
    const b=from.binding,target=to.binding;
    const {scope,d,parameter}=conversion(b,target,types.scope);
    contextParam(types,scope,d,parameter);
    const code=ctx.load(scope),T=safe(target.name),A=safe(b.name);
    ensure(code&&code.includes("export class "+T+"<I extends Interner> extends ty."+T+"<I>"),
      "missing executable alias provider "+T);
    const methods=[...code.matchAll(/static (\w+)<I extends Interner>\(\w+:ty\.(\w+)<I>\):(\w+)<I>\{/g)]
      .filter(m=>m[2]===A&&m[3]===T);
    ensure(methods.length===1,"unknown exported conversion "+A);
    const method=methods[0][1],param=input.param;
    this.routes.set(A,{owner:scope,name:method,target});
    this.values.add(T);
    input.imports.add("import type { Interner as $Alias, ty as $types } from "+JSON.stringify(ctx.relative(scope,"api"))+";");
    input.imports.add("import type { "+T+" as $"+T+" } from "+JSON.stringify(ctx.relative(scope))+";");
    input.definitions.set(input.context.name,"export type "+input.context.name+"<"+param+"> = $Base<"+types.variable+"> & $Alias & $Methods<"+types.variable+">;");
    input.definitions.set(from.name,"export type "+A+"<"+param+"> = $types."+A+"<"+types.variable+">;");
    input.definitions.set(to.name,"export type "+T+"<"+param+"> = $"+T+"<"+types.variable+">;");
    return {type:want,code:T+"."+method+"<"+types.variable+">("+x.code+")"};
  }
  finish(){
    const {types}=this.data,{ctx}=types.input,imports:string[]=[];
    let provider:RecordScope|undefined;
    for(const {owner,name,kind,input,method} of this.requests){
      const route=this.routes.get(name);
      ensure(route&&(!provider||provider===route.owner),"missing matching constructor conversion");
      provider=route.owner;
      const source=ctx.load(provider);
      ensure(source?.includes("export function "+route.name+"<I extends Interner>(value:ty."+kind.name+"<I>):")&&
        projectedConstructor(owner,source,name,method)&&sameBinding(provider.find(["ty",name]),input)&&
        sameBinding(provider.find(["ty",kind.name]),kind)&&kind.owner===owner,"wrong constructor provider");
      this.values.add(route.name+" as "+this.converters.get(name));
      this.constructors.add("import { "+name+" } from "+JSON.stringify(ctx.relative(owner,"construct"))+";");
    }
    for(const route of this.routes.values()){
      ensure(!provider||provider===route.owner,"ambiguous alias providers");
      provider=route.owner;
    }
    if(provider)imports.push("import { "+[...this.values].join(", ")+" } from "+JSON.stringify(ctx.relative(provider))+";");
    return [...imports,...this.constructors];
  }
}
