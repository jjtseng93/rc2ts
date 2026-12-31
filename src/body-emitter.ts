// Build the complete signature table before translating any expression.
// Emit only if every entry, impl and body can be checked in its source scope.
import {bodyDeclarations,type Item,type FnItem,type Generics,type StructItem,type EnumItem,type ImplItem} from "./body-declarations";
import {renderData} from "./body-data";
import {BodyExpressions,brace} from "./body-expressions";
import {BlockItems} from "./body-block-items";
import {TestFunctions} from "./body-tests";
import {ident,parameterId,variables,value,term,unit,show,primitive,type Term,type Signature,type Variables} from "./body-values";
import {BodyBindings} from "./body-bindings";
import {inlineBounds,standardBounds} from "./body-bound-default";
import {callableParameter} from "./body-callables";
import {sharedOwner} from "./body-container-calls";
import {BodyExtensions,receiverParameters,traitRegions} from "./body-extensions";
import {sameRow} from "./body-obligations";
import {StandardBindings} from "./body-standard-bindings";
import {StandardExpressions} from "./body-standard-expressions";
import {StandardImpls} from "./body-trait-impls";
import type {ConstantCalls} from "./body-constant-calls";
import {ensure} from "./body-inputs";
import {stringToken} from "./record-code";
import {metadataAttribute,attributeError,attributeComment} from "./item-attributes";
import {types} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import type {Row} from "./item-syntax";
import type {Expr} from "./body-syntax";
import {functionProvider} from "./body-function-provider";
import type {ResolveUse,Visibility} from "./use";

function exported(vis:Visibility){
  return !!vis&&vis!=="self"&&vis!=="in self";
}
function comments(item:Item,checked:(attr:Row)=>boolean){
  const lines=item.notes.map(line=>line.replace(/\r$/,"").replace(/[\r\u2028\u2029]/g,"$&//"));
  for(const attr of item.attrs){
    if(!checked(attr))throw attributeError(attr);
    lines.push(attributeComment(["#","[",...attr,"]"]));
  }
  return lines;
}
function constraints(g:Generics,sig?:Signature,vars=sig?.vars,defaults?:Map<string,string>){
  ensure(!g.predicates.length||sig?.verifiedWhere,"unresolved where clause");
  return g.params.map(p=>{
    const bound=sig?.constraints?.get(parameterId(p));
    const t=vars?.get(parameterId(p));
    ensure(p.kind!=="const"&&(!p.bounds.length||bound||t?.defaultBound||t?.staticBound||t?.traitKey)&&
      (p.kind==="lifetime"||!p.default||defaults?.has(parameterId(p))),"unresolved generic "+p.name);
    return parameterId(p)+(bound?" extends "+bound:"");
  });
}
export type BodyOptions=Pick<ResolveUse,"visibilityLimit"|"binaryRoot"|"compatPath"|"cfg">;
export class BodyEmitter {
  readonly space:BodyBindings;
  protected constCalls?:ConstantCalls;
  private anonymous=0;
  readonly docs=new Map<Item,Row>();
  readonly constants=new Set<string>();
  readonly globals=new Set<string>();
  protected readonly regionHeads=new WeakMap<FnItem,string>();
  private readonly methodHeads=new WeakMap<Signature,string>();
  private readonly extensions=new BodyExtensions();
  private readonly emittedExtensions=new Set<string>();
  private readonly tests=new TestFunctions();
  constructor(readonly items:Item[],readonly ctx:RecordIndex,readonly opts:BodyOptions,space?:BodyBindings){
    this.space=space??new BodyBindings(ctx,items);
    if(typeof opts==="function")this.space.resolveUse=opts as ResolveUse;
    for(const d of items)if(d.kind==="mod")this.space.modules.declare(d);
    for(const d of items)if(d.kind==="use")this.space.register(d);
  }
  private visibility(vis:Visibility){
    if(vis)this.opts.visibilityLimit?.(vis,[]);
    if(!this.opts.visibilityLimit)ensure(!vis||["pub","self","crate","in self","in crate"].includes(vis),"unchecked restricted visibility");
  }
  private validate(d:Item){
    this.visibility(d.vis);
    this.docs.set(d,comments(d,a=>d.kind==="fn"&&this.tests.attribute(d,a)||this.attribute(d,a)));
    ensure(!d.modifiers.length||d.kind==="fn"&&d.modifiers.join("")==="const","unsupported modifier "+d.modifiers.join(" "));
  }
  protected attribute(d:Item,a:Row){return metadataAttribute(a);}
  protected members(d:ImplItem,on:Term,vars:Variables){
    ensure(!d.trait,"trait implementation required "+d.trait?.row.join(""));
    return d.items;
  }
  protected generated(d:StructItem|EnumItem,methods:Row){return methods;}
  protected ordered(){return this.items;}
  private methodSet(d:ImplItem){
    ensure(!d.negative&&!d.vis,"negative or public impl");
    if(!d.trait&&!d.items.length)
      ensure(this.ctx.scope.source().implementations.some(i=>sameRow(i.row,d.row)),"unindexed empty impl");
    const vars=variables(d);
    const bounds=this.space instanceof StandardBindings?inlineBounds(d):d;
    const {space}=this;
    const outer=space instanceof StandardBindings?space.parametersOf.extensionParams(bounds,
      space.parametersOf.parameters(bounds,d.trait?vars:standardBounds(bounds,vars,this.ctx.scope))):undefined;
    const on=this.space.resolve(d.self,vars);
    if(on.binding){
      const params=constraints(bounds,undefined,vars);
      ensure(![...vars.values()].some(t=>t.defaultBound||t.staticBound),"unchecked external impl bound");
      for(const item of d.items)this.validate(item);
      const select=d.trait&&space instanceof StandardBindings?()=>space.traits.extension(d,on,vars):undefined;
      return this.extensions.collect(space,d,on,params,vars,select,outer);
    }
    const params=constraints(bounds,undefined,vars);
    ensure((on.def?.kind==="struct"||on.def?.kind==="enum")&&!on.binding&&!on.borrow,"expected local receiver "+show(on));
    receiverParameters(d,on,params,vars);
    if(outer?.size&&space instanceof StandardBindings){
      const {heads}=space.parametersOf.data(on.def);
      for(const name of outer.keys())ensure(heads.has(name),"specialized inherent trait bound "+name);
    }
    vars.set("Self",on);
    const methods=this.space.methods.get(on.name)??{on,vars,items:new Map<string,Signature>()};
    this.space.methods.set(on.name,methods);
    const regions=traitRegions(d,on,vars);
    for(const item of d.items)this.validate(item);
    for(const item of this.members(d,on,vars)){
      ensure(item.kind==="fn","unsupported associated item "+item.kind);
      ensure(!methods.items.has(item.name),"duplicate method "+item.name);
      const sig=this.space.signature(item,vars);
      if(regions.length){
        const head=this.regionHeads.get(item)??(space instanceof StandardBindings?space.traits.regionHeads.get(item):undefined);
        ensure(item.receiver&&head,"missing trait region contract "+item.name);
        sig.inputRegions=[...regions,...sig.inputRegions??[]];
        this.methodHeads.set(sig,head);
      }
      methods.items.set(item.name,sig);
    }
  }
  private collect(d:Item){
    if(this.opts.cfg?.has("test")&&!this.opts.binaryRoot&&d.kind==="fn")this.tests.collect(d,this.space);
    this.validate(d);
    if(d.kind==="impl")return this.methodSet(d);
    if(d.kind==="const"&&d.name==="_"){
      ensure(this.constCalls&&!d.vis&&!d.mutable&&d.init&&this.space.resolve(d.type,new Map())===unit,
        "expected an anonymous unit constant");
      return;
    }
    if("name" in d){
      const key=ident(d.name);
      ensure(!this.globals.has(key),"duplicate identifier "+key);
      this.globals.add(key);
    }
    switch(d.kind){
      case "use":case "mod":break;
      case "fn":
        ensure(!d.receiver,"receiver outside impl");
        this.space.functions.set(d.name,this.space.signature(d));
        break;
      case "const":case "static":
        ensure(!d.mutable&&d.init,"unsupported static or const "+d.name);
        this.space.constants.set(d.name,this.space.resolve(d.type,new Map()));
        if(d.kind==="const"&&this.space.constants.get(d.name)?.def?.kind==="struct")
          this.space.copiedConstants.add(d.name);
        break;
      case "enum":case "struct":case "type":case "trait":break;
      default:throw SyntaxError("unsupported module declaration "+d.kind);
    }
  }
  protected expressions(vars:Variables,result:Term){return new BodyExpressions(this.space,vars,result);}
  protected callable(sig:Signature,on?:Term,outer?:{params:Row;head?:string},items?:BlockItems,local?:string):string{
    const {fn,vars,result}=sig,{receiver}=fn;
    ensure(fn.body&&!fn.variadic,"missing or variadic body "+fn.name);
    const generic=[...constraints(inlineBounds(fn),sig),...sig.inputRegions??[]];
    const expr=this.constCalls&&fn.modifiers.join("")==="const"?
      this.constCalls.callable(fn,vars,result):this.expressions(vars,result);
    expr.items=items??new BlockItems(d=>{
      this.validate(d);
      return this.space.signature(d);
    },({sig,local},scope)=>[...this.docs.get(sig.fn)!,this.callable(sig,undefined,undefined,scope,local)],
    ({declaration:d,local,type},scope)=>{
      this.validate(d);
      ensure(!d.mutable&&d.init&&this.initializer(d.init,scope)&&primitive(type.name)&&!type.def&&!type.binding&&
        (!type.borrow||type.borrow==="shared"&&type.name==="str"),"unsupported local constant "+d.name);
      const init=this.expressions(new Map(),type),setup:Row=[];
      init.items=scope;
      const result=init.expr(d.init,setup,type);
      ensure(!setup.length,"local constant setup "+d.name);
      return [...this.docs.get(d)!,"const "+local+": "+this.space.spelling(type)+" = "+result.ts+";"];
    });
    if(items){
      for(const fn of items.functions.values())expr.names.add(fn.local);
      for(const entry of items.constants.values())expr.names.add(entry.local);
      for(const local of items.imports.names())expr.names.add(local);
    }
    const named:Row=[],prologue:Row=[];
    let prefix="";
    if(on){
      if(receiver){
        ensure(!receiver.type&&(!receiver.lifetime||vars.has("$"+receiver.lifetime)),"typed or unbound receiver");
        if(outer)generic.unshift(...outer.params);
        if(outer||on.def?.kind==="enum")named.push("this: "+this.space.spelling(on)+(outer?.head?" & "+outer.head:""));
        const self=receiver.kind==="owned"?on:{...on,borrow:receiver.kind};
        expr.bind("self",value(self,"this",receiver.mutable));
      }else{
        prefix="static ";
        ensure(on.def,"associated function requires a type declaration");
        const bounds=this.space instanceof StandardBindings&&(on.def.kind==="struct"||on.def.kind==="enum")?
          this.space.parametersOf.data(on.def).heads:undefined;
        generic.unshift(...on.def.params.map(p=>{
          const key=parameterId(p),bound=bounds?.get(key);
          return key+(bound?" extends "+bound:"");
        }));
      }
    }else prefix=(exported(fn.vis)||this.tests.has(fn)?"export ":"")+"function ";
    for(const [i,a] of fn.args.entries()){
      const p=a.pattern,t=sig.args[i];
      ensure(a.attrs.every(attr=>metadataAttribute(attr,"member")),"unsupported parameter attribute");
      ensure(t.borrow!=="mut"||!primitive(t.name),"mutable scalar parameter needs a place");
      const simple=p.kind==="binding"&&!p.sub&&!p.byRef&&!p.pinned;
      // A parameter can shadow a module function in both languages.
      // A later let, in contrast, can still read the previous binding.
      const key=simple&&this.space.functions.has(p.name)?ident(p.name):
        simple?expr.local(p.name):p.kind==="wild"?expr.local("_"):expr.fresh();
      named.push(key+": "+callableParameter(sig,t,this.space.spelling(t)));
      if(sharedOwner(t)){
        ensure(simple&&!p.mutable&&!expr.locals.has(p.name),"unsupported shared owner binding");
        expr.names.add(key);
        const held=expr.fresh();
        prologue.push("using "+held+" = "+key+";");
        expr.bind(p.name,{...value(t,held),handle:"scoped"});
        continue;
      }
      if(simple){
        ensure(!expr.locals.has(p.name),"duplicate binding "+p.name);
        expr.bind(p.name,value(t,key,p.mutable||t.borrow==="mut"));
      }else if(p.kind==="wild")expr.names.add(key);
      else prologue.push(...expr.pattern(p,value(t,key,t.borrow==="mut")));
    }
    for(const key of sig.defaults??[])named.push("$default"+key+": () => "+key);
    const ret=fn.result?": "+this.space.spelling(result):"";
    const span=this.space instanceof StandardBindings?this.space.tracing.open(sig,expr):undefined;
    const lines=expr.statements(fn.body,true);
    const name=on?fn.name:local??ident(fn.name);
    return prefix+name+types(generic)+"("+named.join(", ")+")"+ret+" "+brace([...prologue,...span?span(lines):lines]);
  }
  protected parent(d:EnumItem|StructItem){
    return this.space instanceof StandardBindings?this.space.traits.parent(d):undefined;
  }
  protected bases(d:EnumItem|StructItem){
    return this.space instanceof StandardBindings?this.space.traits.bases(d):undefined;
  }
  private data(d:EnumItem|StructItem){
    const scope=this.space instanceof StandardBindings?this.space.parametersOf.data(d):undefined;
    const defaults=this.space instanceof StandardBindings?this.space.parametersOf.defaults(d):undefined;
    const vars=new Map(scope?.vars??variables(d)),ms=this.space.methods.get(d.name);
    const names=constraints(inlineBounds(d),undefined,vars,defaults);
    const params=types(names.map(n=>n+(scope?.heads.has(n)?" extends "+scope.heads.get(n):"")+
      (defaults?.has(n)?" = "+defaults.get(n):"")));
    // An unused Rust lifetime in a data declaration is E0392. Avoid
    // publishing an unconstrained TS type parameter as a verified layout.
    const fields=d.kind==="enum"?d.cases.flatMap(c=>c.fields):d.fields;
    for(const p of d.params)if(p.kind==="lifetime")
      ensure(fields.some(f=>f.type.row.some((t,i)=>t==="'"&&f.type.row[i+1]===p.name)),
        "unused lifetime in "+d.name+" '"+p.name);
    const traits=this.space instanceof StandardBindings?this.space.traits:undefined;
    const methods=ms?[...ms.items.values()].filter(sig=>!traits?.inherited.has(sig)).map(sig=>{
      const head=this.methodHeads.get(sig);
      return this.callable(sig,ms.on,head?{params:[],head}:undefined);
    }):[];
    const self=term(d.name,...names.map(n=>vars.get(n)!));
    self.def=d;
    vars.set("Self",self);
    if(d.kind==="enum"&&methods.length)ensure(!this.space.used.has("Object"),"shadowed Object");
    return renderData(d,{exported:exported(d.vis),params,args:types(names),methods:this.generated(d,methods),
      interfaces:this.bases(d),parent:this.parent(d),
      methodNotes:name=>{
        const fn=ms?.items.get(name)?.fn;
        return fn?this.docs.get(fn)??[]:[];
      },field:f=>{
      this.visibility(f.vis);
      return this.space.spelling(this.space.resolve(f.type,vars));
    }});
  }
  // Module initializers run in source order in JS. Avoid both a read
  // through a temporal dead zone and calls requiring Rust const evaluation.
  private initializer(x:Expr,scope?:BlockItems):boolean{
    switch(x.kind){
      case "literal":return true;
      case "path":{
        const key=x.path.segments.join("::");
        return this.constants.has(key)||!!scope?.constants.get(key)?.ready;
      }
      case "unary":case "cast":return this.initializer(x.value,scope);
      case "group":return this.initializer(x.inner,scope);
      case "binary":return this.initializer(x.lhs,scope)&&this.initializer(x.rhs,scope);
      case "tuple":case "array":return x.items.every(e=>this.initializer(e,scope));
      default:return false;
    }
  }
  protected render(d:Item){
    const pref=exported(d.vis)?"export ":"";
    switch(d.kind){
      case "use":case "mod":return "";
      case "fn":return this.callable(this.space.functions.get(d.name)!);
      case "struct":case "enum":{
        const ts=this.data(d);
        this.constCalls?.ready.add(d.name);
        if(d.kind==="enum"&&d.cases.every(c=>c.form==="unit"))
          for(const c of d.cases)this.constants.add(d.name+"::"+c.name);
        return ts;
      }
      case "trait":
        ensure(this.space instanceof StandardBindings,"trait declaration needs a trait resolver");
        return pref+this.space.traits.declaration(d,(sig,on)=>this.callable(sig,on));
      case "type":{
        ensure(!d.bounds.length&&d.target,"missing alias target "+d.name);
        const t=this.space.resolve(d.target,variables(d));
        return pref+"type "+ident(d.name)+types(constraints(d))+" = "+this.space.spelling(t)+";";
      }
      case "const":case "static":{
        if(d.kind==="const"&&d.name==="_"&&this.constCalls)
          return this.constCalls.initialize("_#"+this.anonymous++,new Map(),unit,d.init!,true)+";";
        const t=this.space.constants.get(d.name)!;
        if(this.space.copiedConstants.has(d.name))
          ensure(!t.binding&&!t.borrow&&!t.args.length&&this.space instanceof StandardBindings&&
            this.space.derives.get(t.name)?.has("Copy"),"constant requires Copy "+d.name);
        if(d.init?.kind==="macro"){
          const {path:p,input}=d.init,scope=this.ctx.scope;
          ensure(!p.qualifier&&p.segments.join("::")==="include_str"&&p.args.every(a=>!a.length)&&
            scope.prelude("include_str")&&!scope.macro(p.segments),"unsupported constant macro");
          const name=ident(d.name),file=input.length?stringToken(input[0]):undefined;
          ensure(file&&!file.includes("\0")&&(input.length===1||input.length===2&&input[1]===",")&&
            t.name==="str"&&t.borrow==="shared"&&!t.pointee&&!t.binding&&!t.def,"invalid include_str! argument or type");
          this.constants.add(d.name);
          return "import "+name+" from "+JSON.stringify(this.ctx.includeText(file))+";"+(pref?"\nexport { "+name+" };":"");
        }
        if(!this.initializer(d.init!)){
          ensure(this.constCalls&&d.kind==="const"&&d.init?.kind==="call"&&
            (primitive(t.name)||t.def?.kind==="struct"&&!t.binding&&this.constCalls.ready.has(t.name)&&
            this.space instanceof StandardBindings&&this.space.derives.get(t.name)?.has("Copy")),
            "constant requires evaluation "+d.name);
          const ts=this.constCalls.initialize(d.name,new Map(),t,d.init!,true);
          this.constants.add(d.name);
          return pref+"const "+ident(d.name)+": "+this.space.spelling(t)+" = "+ts+";";
        }
        const expr=this.expressions(new Map(),t);
        const setup:Row=[];
        const v=expr.expr(d.init!,setup,t);
        ensure(!setup.length,"constant setup "+d.name);
        this.constants.add(d.name);
        return pref+"const "+ident(d.name)+": "+this.space.spelling(t)+" = "+v.ts+";";
      }
      case "impl":{
        const block=this.extensions.definitions.get(d);
        if(!block)return d.items.flatMap(m=>m.kind==="fn"?[]:this.docs.get(m)!).join("\n");
        if(this.emittedExtensions.has(block.name))return "";
        this.emittedExtensions.add(block.name);
        const methods:Row=[];
        for(const group of this.extensions.definitions.values()){
          if(group.name!==block.name)continue;
          for(const sig of group.methods)methods.push(...this.docs.get(sig.fn)!,this.callable(sig,group.on,group)+",");
        }
        return "export const "+block.name+" = "+brace(methods)+";";
      }
      default:throw SyntaxError("unsupported declaration "+d.kind);
    }
  }
  run(rebind?:()=>string):string{
    ensure(this.items.some(i=>i.kind==="fn"||i.kind==="impl"&&i.items.some(m=>m.kind==="fn")||
      ["struct","enum","const","static","type","trait"].includes(i.kind)),"no data or function declarations");
    for(const d of this.items)this.collect(d);
    const output:Row=[];
    for(const d of this.ordered()){
      const ts=this.render(d);
      const code=[...this.docs.get(d)!,ts].join("\n").trimEnd();
      if(code)output.push(code);
    }
    this.constCalls?.check();
    if(this.opts.binaryRoot){
      const entry=this.space.functions.get("main");
      ensure(entry&&!entry.args.length&&entry.result===unit&&!entry.fn.params.length,"missing binary main");
      output.push("main();");
    }
    const tests=this.tests.main(this.space);
    if(tests.length)output.push("if (import.meta.main) "+brace(tests));
    const names:Row=[],iter:Row=[],stdio:Row=[];
    for(const k of this.space.helpers){
      if(k==="print"||k==="eprint"){stdio.push(k);continue;}
      const list=["Iter","seq","utf8","whileSome","ok_or","ok_or_else","IterView","Iterator","IntoIterator",
        "DoubleEndedIterator","ExactSizeIterator"].includes(k)?iter:names;
      list.push((this.space.helperValues.has(k)?"":"type ")+k);
    }
    if(iter.length)output.unshift('import { '+iter.join(", ")+' } from "@rc2ts/std-iter";');
    if(stdio.length)output.unshift('import { '+stdio.join(", ")+' } from "@rc2ts/stdio";');
    if(names.length)output.unshift("import { "+names.join(", ")+" } from "+JSON.stringify(this.opts.compatPath??"@rc2ts/compat")+";");
    if([...this.space.needsOwner].some(k=>!this.space.ownerParams.has(k))){
      ensure(rebind,"missing generic owner for associated method");
      return rebind();
    }
    const imports=this.space.publish();
    if(imports.length)output.unshift(imports.join("\n"));
    return output.join("\n\n")+"\n";
  }
}
export class StandardEmitter extends BodyEmitter {
  readonly impls:StandardImpls;
  constructor(items:Item[],ctx:RecordIndex,opts:BodyOptions){
    const bindings=new StandardBindings(ctx,items,opts.cfg);
    super(items,ctx,opts,bindings);
    this.impls=new StandardImpls(bindings);
    this.constCalls=this.impls.calls;
  }
  protected override expressions(vars:Variables,result:Term){return new StandardExpressions(this.impls.space,vars,result);}
  protected override attribute(d:Item,a:Row){return this.impls.space.tracing.attribute(d,a)||this.impls.attribute(d,a);}
  protected override members(d:ImplItem,on:Term,vars:Variables){return this.impls.members(d,on,vars);}
  protected override generated(d:StructItem|EnumItem,methods:Row){return this.impls.generated(d,methods);}
  protected override ordered(){return this.impls.space.traits.ordered(this.impls.ordered());}
}
export function bodyModule(row:Row,ctx:RecordIndex,options:BodyOptions={},original?:string){
  function compile(source:Row,index:RecordIndex,active:ReadonlySet<RecordScope>):string{
    const items=bodyDeclarations(source);
    function render(owners?:Set<string>):string{
      const emitter=new StandardEmitter(items,index,index===ctx?options:{cfg:options.cfg,
        visibilityLimit:vis=>ensure(index.scope.accessible(index.scope,vis),"invalid provider visibility")});
      if(index===ctx)emitter.impls.space.bugs.source=original;
      if(owners)for(const key of owners)emitter.space.ownerParams.add(key);
      emitter.space.projectFunction=functionProvider(index,active,compile);
      return emitter.run(owners?undefined:()=>render(emitter.space.needsOwner));
    }
    return render();
  }
  return compile(row,ctx,new Set([ctx.scope]));
}
