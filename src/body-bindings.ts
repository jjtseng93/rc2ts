// A projection describes values the caller receives, never a substitute
// for an imported function or constructor. Resolve executable imports only
// after every local body has succeeded, to keep failed probes independent.
import {BodyValues,id,ident,parameterId,show,term,type Term,type Definition,type Signature,type Value} from "./body-values";
import {convertArgument} from "./body-conversion";
import {constantProvider,scalarInput,type ConstantInput} from "./body-constant-input";
import {BodyInference,type InferredMethod} from "./body-inference";
import {BodyObligations,sameRow} from "./body-obligations";
import {readIndex} from "./body-input-index";
import {inputFormatter} from "./body-format-input";
import {specializeInput,instanceGuard} from "./body-specialized";
import {BodyDeref,type DerefStep} from "./body-deref";
import {forwardedInput} from "./body-into";
import {container,requireOperation} from "./body-containers";
import {metadataAttribute} from "./item-attributes";
import {BodyNamespaces} from "./body-namespaces";
import {numericCases,type NumericCases} from "./body-enum-input";
import {BodyModules} from "./body-modules";
import {RecordEnums,type RecordEnum} from "./body-record-enums";
import {BodySymbols} from "./body-symbols";
import {construction,associated,exportsValue,freeFunction} from "./body-providers";
import {ensure} from "./body-inputs";
import type {Item,Import,Field,Case,FnItem} from "./body-declarations";
import {sameBinding} from "./input-shapes";
import type {RecordBinding,RecordIndex} from "./record-index";
import type {Use,ResolveUse} from "./use";
import type {Row} from "./item-syntax";
import {types} from "./receiver-types";
import {indent} from "./record-code";

type Surface={
  name:string;binding:RecordBinding;def:Definition;fields:Map<string,string>;
  methods:Map<string,string>;used:boolean;numeric?:Row;spec?:string;namespace?:string;
  staticInput?:()=>string;
  sequence?:string;
  ordinal?:string;
  attribute?:boolean;
  nominal?:boolean;
  formatter?:boolean;
  equality?:boolean;
  instances?:Map<string,Map<string,string>>;
  overloads?:Map<string,Row>;
  trait?:string;
  traitParams?:string[];
  parameter?:boolean;
  proofs?:Map<string,{bound:Surface;head:string;fields:Map<string,string>;methods:Set<string>}>;
  witness?:boolean;
  slots?:Map<string,Map<string,string>>;
  variants?:Map<Case,Map<string,string>>;
  mixed?:NumericCases;record?:RecordEnum;
};
type Link={binding:RecordBinding;name:string;local:string;namespace?:string;path:Row;fn?:Signature["fn"];constant?:ConstantInput};
const standard=(t:Term)=>/^(?:bool|char|str|[iu](?:8|16|32|64|128|size)|f(?:32|64)|Vec|Option|Result)$/.test(t.name);
function put(map:Map<string,string>,name:string,text:string){
  ensure(!map.has(name)||map.get(name)===text,"inconsistent use of "+name);
  map.set(name,text);
}
function alias(name:string,local:string){return name+(name===local?"":" as "+local);}

export class BodyBindings extends BodyValues{
  readonly ownerParams=new Set<string>();
  readonly needsOwner=new Set<string>();
  readonly infer:BodyInference;
  readonly interned=new BodySymbols(this);
  private readonly obligations:BodyObligations;
  private readonly deref:BodyDeref;
  private readonly namespaces:BodyNamespaces;
  readonly modules:BodyModules;
  readonly records:RecordEnums;
  resolveUse?:ResolveUse;
  projectFunction?:(binding:RecordBinding,fn:FnItem)=>string;
  readonly sources=new Map<string,Use>();
  private globs:Use[]=[];
  private anonymousTraits=new Set<string>();
  private variants=new Set<Use>();
  private views=new Map<string,Surface>();
  private symbols=new Set<string>();
  private routes=new Map<string,{name:string;local:string}>();
  private sequences=new Map<string,string>();
  private dependencies=new Map<string,Link>();
  private importsOf=new Map<Use,RecordBinding>();
  private internalTypes=new Set<string>();
  constructor(ctx:RecordIndex,items:Item[]){
    super(ctx,items);
    this.infer=new BodyInference(ctx.scope,(b,d)=>this.view(b,d).name);
    this.infer.localDefinition=(b,indexed)=>this.localDefinition(b,indexed);
    this.obligations=new BodyObligations(this.infer);
    this.deref=new BodyDeref(this.infer,this.obligations);
    this.namespaces=new BodyNamespaces(ctx.scope);
    this.modules=new BodyModules(ctx);
    this.records=new RecordEnums(ctx,this.infer);
  }
  private localDefinition(b:RecordBinding,indexed:Definition){
    if(b.owner!==this.ctx.scope||b.kind!=="struct"&&b.kind!=="enum")return;
    const item=this.local.get(b.name);
    if(!item)return;
    ensure(item.kind===b.kind&&indexed.kind===item.kind&&indexed.name===item.name&&
      sameBinding(this.ctx.scope.find([b.name]),b)&&sameRow(item.row,indexed.row),
      "unverified local declaration "+b.name);
    return item;
  }
  register(d:Import){
    for(const u of d.uses){
      this.modules.forward(u);
      if(u.local==="_"&&!u.glob&&!u.vis&&!u.extern){
        const b=this.ctx.scope.find(u.path);
        ensure(b?.kind==="trait"&&b.owner.local&&!this.anonymousTraits.has(id(b)),
          "unresolved anonymous trait "+u.path.join("::"));
        this.anonymousTraits.add(id(b));
        continue;
      }
      if(u.glob&&!u.extern){
        const key=u.path.join("::"),scope=this.ctx.scope,b=scope.find(u.path);
        ensure(b?.kind==="mod"||b?.kind==="enum"||key==="super"&&scope.parent?.()||key==="crate",
          "unresolved glob import "+key);
        this.globs.push(u);
        continue;
      }
      ensure(!u.glob&&!u.extern&&u.local!=="_"&&!this.sources.has(u.local),
        "unsupported import "+u.path.join("::"));
      if(this.containers.register(u))continue;
      this.sources.set(u.local,u);
    }
  }
  private binding(u:Use){
    let b=this.importsOf.get(u);
    if(b)return b;
    const scope=this.ctx.scope;
    b=scope.find(u.path);
    ensure(b&&sameBinding(scope.find([u.local]),b),"unresolved import "+u.path.join("::"));
    this.importsOf.set(u,b);
    return b;
  }
  private view(b:RecordBinding,d:Definition){
    const key=id(b);
    let v=this.views.get(key);
    if(v){
      ensure(sameBinding(v.binding,b),"conflicting input definitions "+key);
      return v;
    }
    let name=ident(b.name);
    while(this.symbols.has(name)||this.local.has(name)||standard(term(name))||this.containers.has(name))name="$"+name;
    this.containers.reserve(name);
    this.symbols.add(name);
    this.views.set(key,v={name,binding:b,def:d,fields:new Map(),methods:new Map(),used:false});
    return v;
  }
  // Generated index constants are branded numbers. Request that same
  // representation for typed slots only when no object-only member is used.
  ordinalInput(t:Term,repr:string){
    const v=this.surface(t);
    ensure(v.binding.indexType&&v.def.kind==="struct"&&!v.def.params.length&&
      (!v.ordinal||v.ordinal===repr),"invalid ordinal input "+v.name);
    v.ordinal=repr;
  }
  private surface(t:Term){
    ensure(t.binding&&t.def,"expected a named input");
    return this.view(t.binding,t.def);
  }
  override external(b:RecordBinding,path:Row,args:Term[],from=this.ctx.scope):Term{
    const t=this.infer.external(b,args,from);
    if(t.container&&from===this.ctx.scope)return {...t,container:this.containers.named(t.container,path)};
    if(!t.binding||from!==this.ctx.scope)return t;
    const v=this.surface(t);
    const child=this.modules.reference(path,b,true);
    if(child)return {...t,qualifiedName:child+"."+ident(b.name)};
    const qualifier=path.length>1&&this.sources.get(path[0]);
    if(qualifier){
      const qualifiedName=this.namespaces.type(qualifier,path,b,v.name);
      return {...t,qualifiedName};
    }
    if(path.length===1){
      const u=this.sources.get(path[0]);
      if(u){
        ensure(sameBinding(this.binding(u),b),"shadowed type import "+path[0]);
        const local=ident(u.local);
        this.routes.set(local,{name:v.name,local});
        return {...t,name:local};
      }
    }
    return t;
  }
  override spelling(t:Term):string{
    if(t.binding){
      const v=this.surface(t);
      v.used=true;
      if(t.qualifiedName)return t.qualifiedName+types(t.args.map(a=>this.spelling(a)));
      const name=ident(t.name);
      const prior=this.routes.get(name);
      ensure(!prior||prior.name===v.name,"ambiguous import "+name);
      this.routes.set(name,{name:v.name,local:name});
    }
    return super.spelling(t);
  }
  // Static macros can supply a verified, executable type provider.
  // Its concrete class is also the input type used in callback signatures.
  providedStatic(b:RecordBinding,publish:()=>string){
    ensure(b.owner.local&&b.owner!==this.ctx.scope&&b.kind==="struct","invalid static input");
    const t=this.infer.external(b,[],b.owner),v=this.surface(t);
    ensure(!v.staticInput&&!v.spec&&!v.used&&!v.def.params.length&&!v.trait&&!v.numeric,"conflicting static input "+b.name);
    v.staticInput=publish;
    return t;
  }
  inputTrait(b:RecordBinding,path:Row,args:Term[],associated:Term[],
      render:(name:string,print:(t:Term)=>string)=>{code:string;params:string[]}){
    const t=this.external(b,path,args),v=this.surface(t);
    ensure(t.def?.kind==="trait"&&!this.modules.has(path[0]),"invalid input trait "+b.name);
    const {code:contract,params}=render(v.name,ty=>this.internal(ty));
    ensure(params.length===args.length+associated.length,"trait application arity "+b.name);
    ensure(!v.trait||v.trait===contract,"inconsistent trait contract "+b.name);
    v.trait=contract;
    v.traitParams=params;
    return this.spelling({...t,args:[...args,...associated]});
  }
  parameterInput(b:RecordBinding,path:Row,args:Term[],owner?:Term){
    const t=this.external(b,path,args),v=this.surface(t);
    ensure(t.def?.kind==="trait"&&!v.trait&&!this.modules.has(path[0]),"invalid parameter input "+b.name);
    v.parameter=true;
    const explicit=this.ownerParams.has(id(b));
    ensure(!explicit||owner&&!v.def.params.some(p=>parameterId(p)==="$Owner"),"missing or shadowed associated owner "+b.name);
    const head=this.spelling(explicit?{...t,args:[...args,owner!]}:t);
    return {head,
      // No runtime field access is permitted for an associated type. Its
      // concrete type belongs to the implementor, never to the trait itself.
      associated:(slot:string)=>put(v.fields,slot,"readonly "+slot+": unknown;"),
      deref:(slot:string)=>put(v.methods,"deref","deref(): this["+JSON.stringify(slot)+"];"),
      // The nested bound is part of this declaration. Publish the
      // definition's own formal parameters, never caller-specific types.
      requires:(slot:string,member:RecordBinding,params:Term[],targets:Map<string,Term>)=>{
        const nested=this.views.get(id(member));
        ensure(nested?.parameter&&v.fields.has(slot)&&!this.ownerParams.has(id(member)),
          "unverified associated receiver "+slot);
        const ownerType=(t:Term):boolean=>!!t.parameter&&(t.name==="$Owner"||t.projection?.owner==="$Owner")||
          t.args.some(ownerType);
        if([...params,...targets.values()].some(ownerType))this.needsOwner.add(id(b));
        const slots=v.slots??=new Map(),bounds=slots.get(slot)??new Map<string,string>();
        put(bounds,id(member),nested.name+types(params.map(p=>this.internal(p))));
        for(const [name,t] of targets){
          put(bounds,"."+name,"Readonly<Record<"+JSON.stringify(ident(name))+", "+this.internal(t)+">>");
        }
        slots.set(slot,bounds);
      },
      method:(sig:Signature)=>{
        const key=ident(sig.fn.name),params=types(sig.fn.params.map(parameterId));
        const args=sig.args.map((a,i)=>"x"+i+": "+this.internal(a));
        put(v.methods,key,key+params+"("+args.join(", ")+"): "+this.internal(sig.result)+";");
      }
    };
  }
  // An external argument can satisfy a projected input only through its
  // indexed implementation. The bound can acquire additional members
  // later, so verify the final surface again when writing declarations.
  provenParameter(t:Term,trait:RecordBinding,args:Term[],slots:Map<string,Term>,methods:Set<string>){
    const view=this.surface(t),bound=this.views.get(id(trait));
    ensure(bound?.parameter&&sameBinding(bound.binding,trait),"unknown parameter input "+trait.name);
    const head=bound.name+types(args.map(a=>this.internal(a)));
    const proofs=view.proofs??=new Map();
    const prior=proofs.get(id(trait));
    ensure(!prior||prior.head===head,"conflicting input implementations "+trait.name);
    const fields=new Map<string,string>();
    for(const [name,ty] of slots)put(fields,ident(name),this.internal(ty));
    proofs.set(id(trait),{bound,head,fields,methods});
    bound.witness=true;
  }
  private internal(t:Term):string{
    if(t.parameter)return t.name;
    if(t.region)return JSON.stringify(t.name.slice(1));
    if(t.container)return this.containers.internal(t.container)+this.containers.argument(t.container,t.args[0],a=>this.internal(a));
    const args=t.args.map(a=>this.internal(a));
    const runtime=this.infer.runtime?.projection(t,args);
    if(runtime)return runtime;
    if(t.binding)return this.surface(t).name+types(args);
    if(t.def){
      const {scope}=this.ctx,b=scope.find([t.name]);
      ensure(t.def.vis&&t.def.vis!=="self"&&t.def.vis!=="in self","private type escapes module "+t.name);
      ensure(b&&this.localDefinition(b,this.infer.catalog.declaration(b))===t.def&&
        t.def.params.length===args.length,"unverified local input "+t.name);
      // The input declaration sits next to the module it describes. A type
      // query preserves the nominal export, even under a same-named parameter,
      // without introducing a reverse runtime import.
      const path=this.ctx.relative(scope);
      ensure(/^\.\/[^/]+$/.test(path),"non-local input declaration "+t.name);
      return "import("+JSON.stringify(path)+")."+ident(t.name)+types(args);
    }
    if(t.name==="()")return "void";
    if(t.name==="!")return "never";
    if(t.name==="tuple")return "["+args.join(", ")+"]";
    if(t.name==="Iterator")return 'import("@rc2ts/std-iter").IterView'+types([...args,String(!!t.doubleEnded),String(!!t.exactSize),String(!!t.peek)]);
    if(t.name==="IntoIterator")return 'import("@rc2ts/std-iter").IntoIterator'+types(args);
    if(t.name==="fn")return types(t.callbackRegions??[])+"("+args.slice(0,-1).map((a,i)=>"x"+i+": "+a).join(", ")+") => "+args.at(-1);
    if(t.name==="slice"||t.name==="array")return (t.borrow==="shared"?"ReadonlyArray":"Array")+types(args);
    if(t.name==="String")return "string";
    if(t.name==="Box")return args[0];
    if(/^\d+$/.test(t.name))return t.name;
    ensure(standard(t),"unresolved projected input "+show(t));
    this.internalTypes.add(t.name);
    return t.name+types(args);
  }
  private project(steps:DerefStep[],write:boolean){
    const name=write?"deref_mut":"deref";
    for(const step of steps){
      if(write)step.mutable();
      const v=this.surface(step.receiver);
      put(v.methods,name,name+"(): "+this.internal(step.formal)+";");
    }
    return ("."+name+"()").repeat(steps.length);
  }
  protected fieldType(t:Term,_stringField=false):Term{return t;}
  override field(t:Term,key:string,fields?:Field[]){
    if(!t.binding)return super.field(t,key,fields);
    const found=this.deref.field(t,key,fields);
    ensure(found,"E0609 unknown field "+key+" on "+show(t));
    const {receiver,value:result,steps}=found;
    this.records.observe(t,receiver);
    const v=this.surface(receiver);
    if(fields&&v.record){
      const choice=v.def.kind==="enum"&&v.def.cases.find(c=>c.fields===fields);
      ensure(choice&&choice.form==="tuple"&&String(Number(key))===key&&fields[Number(key)]===result.field,
        "unverified record field "+key);
      const type=this.fieldType(result.type);
      return {name:"v"+key,type};
    }
    const formal=this.infer.field(this.infer.generic(receiver),key,fields);
    ensure(formal&&formal.owner===result.owner&&formal.field===result.field,"specialized field "+key);
    let slots=v.fields;
    if(v.def.kind==="enum"||v.variants&&fields){
      const c=v.variants&&[...v.variants.keys()].find(a=>a.fields===fields);
      ensure(c&&v.variants&&v.variants.has(c)&&result.name!=="tag","unverified enum field "+key);
      slots=v.variants.get(c)!;
    }
    const raw=!!receiver.binding&&!!this.ctx.stringField?.(receiver.binding,key);
    const declaration=this.fieldType(formal.type,raw);
    const type=declaration===formal.type?result.type:this.fieldType(result.type,raw);
    ensure(declaration===formal.type||type!==result.type,"mismatched field projection "+key);
    put(slots,result.name,(raw?"readonly ":"")+result.name+": "+this.internal(declaration)+";");
    return {name:result.name,type,path:this.project(steps,false),
      write:raw?()=>{throw SyntaxError("read-only text field "+key);}:steps.length?()=>this.project(steps,true):undefined};
  }
  attributeInput(attribute:Term,id?:Term,cx?:Term){
    const a=this.surface(attribute);
    ensure(a.def.kind==="enum"&&!a.def.params.length,"invalid attribute input");
    a.attribute=true;
    if(id&&cx){
      const v=this.surface(id),context=this.infer.generic(cx);
      const params=context.args.map(a=>a.name);
      const text="get_attrs"+types(params)+"(tcx: "+this.internal(context)+"): ReadonlyArray<"+a.name+">;";
      put(v.methods,"get_attrs",text);
    }
  }
  override recordCases(t:Term){
    return t.binding?this.views.get(id(t.binding))?.record:undefined;
  }
  override orderedInput(t:Term){
    if(!this.records.ordered(t))return false;
    const v=this.surface(t);
    ensure(!v.variants&&!v.fields.size&&!v.methods.size,"conflicting ordered key "+t.name);
    v.record??=this.records.layout(t);
    return true;
  }
  override numericCases(t:Term){
    return t.binding?this.views.get(id(t.binding))?.mixed:undefined;
  }
  override inputVariant(t:Term,path:Row):Case|undefined{
    if(!t.binding||t.def?.kind!=="enum"&&t.def?.kind!=="type")return;
    const {scope}=this.ctx;
    const actual=scope.variant(path),prefix=path.slice(0,-1);
    const viaAlias=!actual&&t.def.kind==="type"&&prefix.length&&sameBinding(scope.find(prefix),t.binding);
    if(!actual&&!viaAlias)return;
    const data=this.infer.representation(t),definition=data.def;
    ensure(data.binding&&definition?.kind==="enum"&&(!actual||actual.owner===data.binding.owner&&actual.name===data.binding.name),
      "wrong enum for "+path.join("::"));
    const name=actual?.variant??path.at(-1)!,entry=definition.cases.find(c=>c.name===name);
    ensure(entry,"no such variant "+name);
    const v=this.surface(t);
    const u=this.sources.get(path[0]);
    // A variant of an enum imported by name may be matched against an
    // alias of that enum. Its type-only use otherwise remains unconsumed.
    if(actual&&u&&!u.vis&&(path.length===1||scope.find([u.local],true)?.kind==="mod"||
        path.length===2&&sameBinding(scope.find([u.local]),data.binding)&&sameBinding(scope.find(u.path),data.binding))){
      const via=scope.variant([...u.path,...path.slice(1)]);
      ensure(via?.owner===actual.owner&&via.name===actual.name&&via.variant===entry.name,"shadowed variant "+u.local);
      this.variants.add(u);
    }
    if(!v.numeric&&!v.variants&&t.def===definition){
      const local=sameBinding(scope.find([t.name]),t.binding)?t.name:
        prefix.length===1&&sameBinding(scope.find(prefix),t.binding)?prefix[0]:undefined;
      const record=local&&this.records.layout(t,ident(local));
      if(record&&local){
        v.record=record;
        v.mixed=record.mixed;
        v.numeric=[local];
      }
    }
    if(v.record&&v.numeric){
      ensure(!v.fields.size&&!v.methods.size,"overlapping record enum "+t.name);
    }else if(definition.cases.every(c=>c.form==="unit")){
      ensure(t.def===definition,"numeric enum alias needs a value provider "+t.name);
      const local=path.slice(0,-1);
      if(t.qualifiedName){
        ensure(u&&local.length===2&&t.qualifiedName===local.map(ident).join(".")&&
          sameBinding(scope.find(local),t.binding)&&(!v.numeric||sameRow(v.numeric,local)),
          "inconsistent numeric enum namespace "+t.name);
        v.namespace=this.namespaces.value(u,local,t.binding);
        v.numeric=local;
      }else if(!v.numeric){
        if(sameBinding(scope.find([t.name]),t.binding))v.numeric=[t.name];
        else if(local.length&&sameBinding(scope.find(local),t.binding))v.numeric=local;
      }else ensure(!v.namespace,"mixed numeric enum paths "+t.name);
      ensure(v.numeric,"missing numeric enum path "+t.name);
    }else{
      if(!v.variants&&!v.mixed&&t.binding.expanded&&sameBinding(scope.find([t.name]),t.binding)){
        const layout=this.resolveUse?.enumPattern?.([t.name],[...this.sources.values(),...this.globs]);
        const mixed=layout&&numericCases(t,layout);
        if(mixed){
          v.mixed=mixed;
          v.numeric=[t.name];
          this.helper("Variant",false);
        }
      }
      ensure(!t.binding.expanded||v.mixed,"unverified expanded variant "+entry.name);
      if(!v.mixed&&!v.variants)v.variants=new Map(definition.cases.map(c=>[c,new Map()]));
    }
    v.used=true;
    return entry;
  }
  private identity(t:Term){
    if(!t.binding)return;
    const view=this.surface(t);
    view.nominal=true;
    for(const arg of t.args)this.identity(arg);
  }
  protected traitInput?(receiver:Term,method:InferredMethod):string;
  inputSpan(t:Term){
    ensure(t.binding&&t.def?.kind==="struct"&&!t.pointee&&!t.borrow&&!t.args.length&&
      !t.binding.symbolType&&t.binding.owner.id==="rustc_span::span_encoding"&&t.binding.name==="Span",
      "expected an owned diagnostic span");
    const v=this.surface(t);
    ensure(!v.staticInput&&t.def.form==="tuple"&&t.def.fields.length===1&&
      t.def.fields[0].type.row.join("")==="u64"&&t.def.attrs.some(a=>a.join("")==="repr(packed(4))"),
      "conflicting span representation");
    put(v.fields,"bits","readonly bits: bigint;");
  }
  // A derived method can be called on a value supplied by the owner.
  // The caller must not read the owner's private fields to implement it.
  inputEquality(t:Term){
    ensure(t.binding&&t.def?.kind==="struct"&&t.def.params.every(p=>p.kind==="lifetime")&&
      !t.def.fields.some(f=>f.name==="eq")&&!t.binding.symbolType&&
      !this.infer.method(t,"eq",{from:t.binding.owner,strict:true})&&
      !this.infer.externalImplementation(t,b=>b.external==="core::cmp::PartialEq"),
      "ambiguous input equality "+t.name);
    const v=this.surface(t);
    v.equality=true;
    put(v.methods,"eq","eq(other: this): boolean;");
  }
  // Keep the callable input in the same form as our handwritten Debug
  // implementations. A second formatter would need a separate trait slot.
  inputDebug(t:Term){
    if(!t.binding||t.def?.kind!=="struct"||t.pointee||t.borrow==="mut"||t.args.length||
       t.binding.symbolType||!inputFormatter(t,"Debug",this.infer))return false;
    const object={...t,borrow:undefined};
    ensure(!t.def.fields.some(f=>f.name==="fmt")&&
      !this.infer.externalImplementation(object,b=>b.external==="core::fmt::Display")&&
      !this.infer.method(object,"fmt",{from:t.binding.owner,strict:true}),
      "conflicting input formatter "+t.name);
    const v=this.surface(t);
    v.formatter=true;
    const fmt='import("@rc2ts/compat").fmt';
    put(v.methods,"fmt","fmt(f: "+fmt+".Formatter): "+fmt+".Result;");
    return true;
  }
  override convertArgument(v:Value,target:Term,trait:RecordBinding){return convertArgument(this,v,target,trait);}
  inputIndex(t:Term){
    const signature=readIndex(this.infer,this.obligations,t);
    if(!signature)return;
    const {formal,concrete}=signature;
    const view=this.surface(t);
    put(view.methods,"index","index(x0: "+this.internal(formal.key)+"): "+this.internal(formal.result)+";");
    return concrete;
  }
  override inputMethod(t:Term,key:string,mutable:boolean,expected?:{trait:RecordBinding;implementation:Row}):Signature|undefined{
    if(!t.binding)return;
    const found=this.deref.method(t,key,mutable);
    if(!found)return;
    const {receiver,value:result,steps}=found;
    if(expected)ensure(!steps.length&&sameBinding(result.trait,expected.trait)&&
      sameRow(result.impl.row,expected.implementation),"ambiguous bound method "+key);
    const v=this.surface(receiver),generic=this.infer.generic(receiver);
    const method=this.infer.method(generic,key,{mutable,static:false,strict:true,trait:result.trait});
    ensure(result.fn.receiver&&(!method||method.owner===result.owner&&method.fn.receiver),
      "mismatched input method "+key);
    const path=this.project(steps,result.fn.receiver.kind==="mut");
    const traitGuard=result.trait&&this.traitInput?.(receiver,result);
    ensure(!result.trait||traitGuard,"unverified trait call "+key);
    const forwardInputs=!!method&&!result.trait&&!!result.conversions&&
      [...result.conversions.values()].some(forwardedInput);
    return {...result,path,traitGuard,forwardInputs,verify:(concrete,provided)=>{
      const signature=method?this.obligations.project(receiver,result,method,concrete,provided,
        !result.trait&&!result.fn.params.length&&receiver.args.some(a=>a.binding)?{mutable}:undefined):
        specializeInput(this.infer,this.obligations,receiver,result,mutable,concrete,provided);
      const args=signature.args.map((a,i)=>"x"+i+": "+this.internal(a));
      const text=key+(signature.on?"":types(signature.params))+"("+args.join(", ")+"): "+this.internal(signature.result)+";";
      if(!signature.on){
        if(forwardInputs){
          const sources=v.overloads??=new Map(),row=sources.get(key);
          ensure(row?sameRow(row,result.fn.row):!v.methods.has(key),"inconsistent opaque method "+key);
          sources.set(key,result.fn.row);
          const lines=new Set(v.methods.get(key)?.split("\n"));
          lines.add(text);
          v.methods.set(key,[...lines].join("\n"));
          return;
        }
        return put(v.methods,key,text);
      }
      this.identity(signature.on);
      const condition=instanceGuard(generic,signature.on,signature.params,t=>this.internal(t));
      const methods=v.instances??=new Map(),group=methods.get(condition)??new Map<string,string>();
      put(group,key,text);
      methods.set(condition,group);
    }};
  }
  private dataProvider(t:Term,path:Row){
    const {ctx}=this,b=t.binding;
    ensure(b&&b.owner.local&&b.owner!==ctx.scope&&!t.borrow&&t.def?.vis&&
      (b.kind==="enum"||b.kind==="struct")&&sameBinding(ctx.scope.find(path),b),
      "unresolved constructor "+path.join("::"));
    const u=this.sources.get(path[0]);
    const source=u&&path.length===1?u.path:path;
    if(u&&path.length===1)ensure(sameBinding(this.binding(u),b),"shadowed constructor "+path[0]);
    ctx.verifyValueExport?.(source,b);
    const code=ctx.load(b.owner);
    ensure(code,"missing data provider "+id(b));
    return {code,link:()=>{
      const namespace=this.modules.reference(path,b)??(u&&path.length>1?this.namespaces.value(u,path,b):undefined);
      const name=ident(b.name),local=namespace?namespace+"."+name:path.length===1?ident(path[0]):name;
      ensure((!t.qualifiedName||t.qualifiedName===local)&&(!this.used.has(local)||!!u&&u.local===path[0])&&
        (!this.dependencies.has(local)||sameBinding(this.dependencies.get(local)?.binding,b)),
        "ambiguous constructor import "+local);
      this.dependencies.set(local,{binding:b,name,local,path:source,namespace});
      const v=this.surface(t);
      v.used=true;
      return local;
    }};
  }
  override inputConstructor(t:Term,path:Row,variant?:Case){
    const provider=this.recordCases(t);
    if(variant&&provider?.ordered){
      ensure(t.binding&&t.def?.kind==="enum"&&t.def.cases.includes(variant)&&sameBinding(this.ctx.scope.find(path),t.binding),
        "unverified record constructor "+variant.name);
      return provider.local+"."+variant.name;
    }
    const dep=this.dataProvider(t,path);
    const form=construction(t,dep.code,variant);
    if(form==="record"){
      this.spelling(t);
      return;
    }
    const local=dep.link();
    return variant?local+"."+variant.name:"new "+local;
  }
  // Preserve a type alias at each use, including the constructor. Only
  // its original declaration can select a native sequence implementation.
  override sequenceAlias(t:Term){
    const {def:d,binding:b}=t;
    if(!b?.owner.local||d?.kind!=="type"||d.target?.kind!=="path"||d.bounds.length||
       d.predicates.length||d.modifiers.length||!d.attrs.every(a=>metadataAttribute(a))||
       d.params.some(p=>p.kind==="const"||p.bounds.length||p.attrs.length||p.kind==="type"&&p.default))return;
    const p=d.target.path;
    if(p.call||p.qualifier||p.args.slice(0,-1).some(x=>x.length)||
        d.params.some(a=>a.name===p.segments[0])||container(b.owner.find(p.segments))?.kind!=="ThinVec")return;
    const actual=this.infer.representation(t);
    ensure(actual.container?.kind==="ThinVec"&&!t.pointee,"unverified sequence alias "+d.name);
    const v=this.surface(t);
    if(!v.sequence){
      const formal=this.infer.representation(this.infer.generic(t));
      ensure(formal.container?.kind==="ThinVec","invalid generic sequence alias "+d.name);
      v.sequence=this.internal(formal);
    }
    return {...actual,borrow:t.borrow};
  }
  override sequenceConstructor(t:Term,path:Row){
    const actual=this.sequenceAlias(t);
    if(!actual?.container)return;
    ensure(t.binding&&!t.borrow&&path.length<=2&&sameBinding(this.ctx.scope.find(path),t.binding)&&
       (!actual.args[0].borrow||actual.args[0].borrow==="shared"),"unsupported alias constructor "+t.name);
    requireOperation(actual.container,"new");
    // The expected return type can be module-qualified while the
    // constructor is imported directly. Keep each spelling independently.
    if(t.qualifiedName&&path.length===1)t=this.external(t.binding,path,t.args);
    const local=path.map(ident).join("."),host=this.containers.reference(actual.container,true);
    ensure(local===(t.qualifiedName??ident(t.name))&&ident(path[0])!==host&&!this.dependencies.has(local)&&
      (!this.sequences.has(local)||this.sequences.get(local)===host),"conflicting sequence import "+local);
    this.spelling(t);
    this.sequences.set(local,host);
    return local+".new<"+this.spelling(actual.args[0])+">()";
  }
  override inputStatic(t:Term,path:Row,key:string){
    const actual=this.infer.method(t,key,{static:true,strict:true});
    if(!actual)return;
    const formal=this.infer.method(this.infer.generic(t),key,{static:true,strict:true});
    ensure(formal&&!actual.fn.receiver&&!actual.trait&&actual.owner===t.binding?.owner&&
       actual.fn.modifiers.every(m=>m==="const"),"unsupported associated function "+key);
    const dep=this.dataProvider(t,path);
    associated(t,dep.code,key,actual.args.length);
    const signature:Signature={...actual,verify:(concrete,provided)=>{
      this.obligations.project(t,actual,formal,concrete,provided);
    }};
    return {signature,local:dep.link()+"."+key};
  }
  override inputConstant(path:Row){
    const [head]=path,u=this.sources.get(head);
    const b=this.ctx.scope.find(path);
    if(b?.kind!=="const"||b.symbolValue!==undefined)return;
    const actual=path.length===1&&u?this.binding(u):b;
    const constant=scalarInput(this.infer,actual);
    if(!constant)return;
    const dep=this.valueLink(path,actual);
    this.dependencies.set(dep.local,{...dep,constant});
    return {type:constant.type,ts:dep.local};
  }
  private valueLink(path:Row,b:RecordBinding){
    const [head]=path,u=this.sources.get(head);
    const namespace=this.modules.reference(path,b)??(u&&path.length>1?this.namespaces.value(u,path,b):undefined);
    const name=ident(b.name),local=namespace?namespace+"."+name:path.length===1?ident(head):name;
    const prior=this.dependencies.get(local);
    ensure((!prior||sameBinding(prior.binding,b))&&(!this.used.has(local)||u&&local===head),"duplicate value import "+local);
    return {binding:b,name,local,namespace,path:path.length===1&&u?u.path:path};
  }
  override inputFunction(path:Row){
    const [head]=path;
    const u=this.sources.get(head);
    const b=path.length===1&&u?this.binding(u):this.ctx.scope.find(path);
    if(!b||b.kind!=="fn"||!b.owner.local||b.owner===this.ctx.scope)return;
    const signature=this.infer.function(b);
    const fn=signature.fn;
    ensure(fn.vis&&!fn.receiver&&fn.modifiers.every(m=>m==="const"),"unsupported external function "+b.name);
    ensure(!fn.predicates.length&&fn.params.every(p=>p.kind!=="const"&&!p.bounds.length),
      "unverified function bounds "+b.name);
    const dep=this.valueLink(path,b);
    this.dependencies.set(dep.local,{...dep,fn});
    return {signature,local:dep.local};
  }
  private declarations(){
    const lines:Row=[];
    const nominal=[...this.views.values()].some(v=>v.nominal);
    let opaque=false,proof=0;
    for(const v of this.views.values()){
      if(v.formatter)ensure(!v.staticInput&&!v.spec&&!v.trait&&!v.sequence,"unsupported input formatter "+v.name);
      if(v.equality)ensure(!v.staticInput&&!v.spec&&!v.trait&&!v.sequence,"unsupported input equality "+v.name);
      const params=v.def.params.map(parameterId);
      if(this.ownerParams.has(id(v.binding))){
        ensure(v.parameter&&v.slots?.size,"missing associated owner "+v.name);
        params.push("$Owner extends "+v.name+types([...params,"$Owner"]));
      }
      const head=v.name+types(params);
      ensure([...v.fields.keys()].every(k=>!v.methods.has(k)),"overlapping field and method "+v.name);
      const fields=Array.from(v.fields,([key,line])=>{
        const bounds=v.slots?.get(key);
        return bounds?"readonly "+key+": "+[...bounds.values()].join(" & ")+";":line;
      });
      const parents:string[]=[];
      if(v.proofs){
        ensure(!v.trait&&!v.staticInput&&!v.spec&&!v.binding.symbolType&&!v.variants&&!v.instances,
          "conflicting parameter evidence "+v.name);
        const slots=new Map<string,string>();
        for(const [key,p] of v.proofs){
          ensure(!this.ownerParams.has(key)&&!p.bound.slots?.size&&
            [...p.bound.methods.keys()].every(name=>p.methods.has(name)&&!v.fields.has(name)&&!v.methods.has(name)),
            "unverified inherited operation "+p.head);
          for(const name of p.bound.fields.keys()){
            const type=p.fields.get(name);
            ensure(type&&!v.fields.has(name)&&!v.methods.has(name),"conflicting type member "+name);
            put(slots,name,"readonly "+name+": "+type+";");
          }
          parents.push(p.head);
        }
        fields.push(...slots.values());
      }
      const members=[...fields,...v.methods.values()];
      if(v.nominal)ensure(!v.staticInput&&!v.spec&&!v.binding.symbolType&&!v.trait,"incompatible specialized input "+v.name);
      if(nominal&&!v.witness&&!v.spec&&!v.staticInput&&!v.binding.symbolType&&!v.trait&&(members.length||v.variants||v.instances)){
        // Distinguish input identities and keep generic arguments
        // invariant, even when their accessed fields are identical.
        opaque=true;
        const tag="readonly ["+[JSON.stringify(id(v.binding)),...params].join(", ")+"]";
        members.unshift("readonly [$rust]?: (args: "+tag+") => "+tag+";");
      }
      if(v.ordinal){
        ensure(!v.nominal&&!v.formatter&&!v.equality&&!v.attribute&&!v.sequence&&!v.staticInput&&!v.spec&&
          !members.length&&!v.variants&&!v.trait&&!v.instances&&!parents.length&&!v.record&&!v.mixed&&
          !v.proofs&&!v.slots,"conflicting ordinal input "+v.name);
        lines.push("export type "+head+" = "+v.ordinal+";");
      }else if(v.attribute){
        ensure(!v.sequence&&!v.staticInput&&!v.spec&&!members.length&&!v.variants&&!v.trait&&!v.instances&&!parents.length,
          "overlapping attribute input "+v.name);
        lines.push("export type "+head+' = import("@rc2ts/compat").ParsedAttribute;');
      }else if(v.sequence){
        ensure(!v.staticInput&&!v.spec&&!members.length&&!v.variants&&!v.trait&&!v.instances&&!parents.length,
          "conflicting sequence alias "+v.name);
        lines.push("export type "+head+" = "+v.sequence+";");
      }else if(v.staticInput){
        ensure(!v.spec&&!members.length&&!v.variants&&!v.trait,"unverified static input operation "+v.name);
        lines.push("import type { "+alias(ident(v.binding.name),v.name)+" } from "+JSON.stringify(v.staticInput())+";");
        if(v.used)lines.push("export type { "+v.name+" };");
      }else if(v.spec&&v.mixed&&!v.record)lines.push('type '+v.name+' = import("@rc2ts/compat").Variant<typeof import('+
        JSON.stringify(v.spec)+').'+ident(v.binding.name)+'>;');
      else if(v.spec)lines.push("import type { "+alias(ident(v.binding.name),v.name)+" } from "+JSON.stringify(v.spec)+";");
      else if(v.binding.symbolType){
        ensure(!members.length&&!v.variants&&!params.length,"invalid symbol view "+v.name);
        lines.push("export type "+v.name+" = string;");
      }else if(v.trait){
        ensure(!members.length&&!v.variants,"overlapping trait contract "+v.name);
        lines.push("export "+v.trait);
      }else if(v.instances){
        ensure(!v.variants,"specialized input with variants "+v.name);
        const base="{\n"+indent(members.join("\n"))+"\n}";
        const arms=[...v.instances].map(([test,methods])=>{
          for(const name of methods.keys())
            ensure(!v.fields.has(name)&&!v.methods.has(name),"overlapping specialized method "+name);
          return "("+test+" {\n"+indent([...methods.values()].join("\n"))+"\n} : {} : {})";
        });
        lines.push("export type "+head+" = "+[base,...arms].join(" & ")+";");
      }else if(v.variants){
        const parts=[...v.variants].map(([c,f])=>"{ readonly tag: "+JSON.stringify(c.name)+"; "+
          [...f.values()].join(" ")+" }");
        const body=parts.join("\n| ");
        const type=members.length?"(\n"+indent(body)+"\n) & {\n"+indent(members.join("\n"))+"\n}":"\n"+indent(body);
        lines.push("export type "+head+" = "+type+";");
      }else if(members.length)lines.push("export interface "+head+(parents.length?" extends "+parents.join(", "):"")+" {\n"+indent(members.join("\n"))+"\n}");
      else{
        const marker=v.witness?"$bound"+proof++:"$rust";
        if(v.witness)lines.push("declare const "+marker+": unique symbol;");
        else opaque=true;
        const identity=[JSON.stringify(id(v.binding)),...params].join(", ");
        lines.push("export type "+head+" = { readonly ["+marker+"]"+(parents.length?"?":"")+": readonly ["+identity+"] }"+
          (parents.length?" & "+parents.join(" & "):"")+";");
      }
    }
    if(opaque)lines.unshift("declare const $rust: unique symbol;");
    lines.push(...this.namespaces.declarations(this.symbols));
    if(this.internalTypes.size)lines.unshift('import type { '+[...this.internalTypes].join(", ")+' } from "@rc2ts/compat";');
    return lines.join("\n")+"\n";
  }
  // A specialized emitter may consume an explicitly checked subset of
  // a glob itself. Registration and indexed source equality still apply.
  protected consumedGlob(_u:Use){return false;}
  publish(){
    const types=new Map<string,string>(),values=new Map<string,string[]>();
    // A snippet may have a different set of imports than the enclosing
    // file. Never borrow an unqualified name from a glob absent here.
    const active=this.ctx.scope.globs?.();
    if(active){
      const paths=new Set(this.globs.map(u=>u.path.join("::")));
      const original=new Set(active.map(p=>p.join("::")));
      ensure(paths.size===original.size&&[...original].every(p=>paths.has(p)),
        "glob imports do not match the indexed Rust scope");
    }
    for(const key of this.anonymousTraits){
      const view=this.views.get(key);
      ensure(view?.used&&(view.trait||view.parameter&&view.methods.size),"unconsumed anonymous trait "+key);
    }
    const numeric=new Set<string>(),mixed:Row=[];
    for(const v of this.views.values())if(v.used&&(v.def.params.length||v.traitParams?.length))
      this.ctx.verifyTypeParameters?.(v.binding,v.traitParams??v.def.params.map(parameterId));
    for(const v of this.views.values())if(v.record){
      ensure(!v.variants&&!v.methods.size&&!v.fields.size,"unverified record methods "+v.name);
      this.records.require();
      v.spec=v.record.spec;
    }
    this.records.publish();
    for(const v of this.views.values())if(v.numeric){
      const spec=v.record?.spec??this.ctx.typeImport(this.ctx.scope,v.numeric,false,!!v.mixed);
      v.spec=spec;
      if(v.namespace){
        ensure(!v.mixed&&!v.record&&![...this.routes.values()].some(x=>x.name===v.name),
          "conflicting numeric enum import "+v.name);
        // typeImport has checked the full declaration and discriminants.
        // A complete provider can also supply functions under the Rust
        // module path. Standalone ordinal projections cannot do that.
        this.namespaces.link(v.namespace,this.ctx.load(v.binding.owner)===undefined?spec:this.ctx.link(v.binding.owner));
        numeric.add(v.name);
        continue;
      }
      const local=ident(v.numeric.length===1?v.numeric[0]:v.name);
      const names=values.get(spec)??[];
      names.push(alias(ident(v.binding.name),local));
      values.set(spec,names);
      numeric.add(v.name);
      if(v.mixed&&!v.record){
        ensure(!v.methods.size&&!v.fields.size&&!v.variants,"unsupported numeric enum methods "+v.name);
        mixed.push("type "+local+" = Variant<typeof "+local+">;");
      }
    }
    for(const [key,u] of this.sources){
      if(this.namespaces.publish(u,types)||this.variants.has(u)||this.interned.imports.has(u))continue;
      if(u.vis&&!this.importsOf.has(u)&&!this.routes.has(ident(key)))continue;
      const b=this.binding(u);
      const dep=this.dependencies.get(ident(key));
      if(dep){
        ensure(sameBinding(dep.binding,b),"inconsistent value import "+key);
        continue;
      }
      const v=this.views.get(id(b));
      ensure(v&&v.used,"unconsumed use "+u.path.join("::"));
      if(!numeric.has(v.name))types.set(ident(key),v.name);
    }
    for(const [local,{name}] of this.routes)if(!numeric.has(name)){
      const dep=this.dependencies.get(local);
      if(dep)ensure(this.views.get(id(dep.binding))?.name===name,"different type and value imports "+local);
      else types.set(local,name);
    }
    ensure(!this.globs.some(u=>!u.vis&&!this.consumedGlob(u))||types.size||values.size||this.dependencies.size,"unresolved glob bindings");
    for(const dep of this.dependencies.values()){
      this.ctx.verifyValueExport?.(dep.path,dep.binding);
      const code=this.ctx.load(dep.binding.owner);
      let spec:string;
      if(dep.constant)spec=constantProvider(this.ctx,dep.binding,dep.constant,code,dep.namespace);
      else if(code===undefined&&this.projectFunction&&dep.fn)spec=this.projectFunction(dep.binding,dep.fn);
      else{
        ensure(code&&exportsValue(code,dep.name),
          "missing executable provider "+id(dep.binding));
        if(dep.fn)freeFunction(code,dep.fn);
        spec=this.ctx.link(dep.binding.owner);
      }
      if(dep.binding.kind!=="fn"&&!dep.constant){
        const view=this.views.get(id(dep.binding));
        ensure(view&&!view.numeric,"missing concrete type "+dep.name);
        view.spec=spec;
      }
      if(dep.namespace){
        if(!this.modules.has(dep.namespace))this.namespaces.link(dep.namespace,spec);
        continue;
      }
      const names=values.get(spec)??[];
      names.push(alias(dep.name,dep.local));
      values.set(spec,names);
    }
    const lines=Array.from(values,([spec,names])=>"import { "+names.join(", ")+" } from "+JSON.stringify(spec)+";");
    lines.push(...mixed);
    lines.unshift(...this.modules.publish(this.resolveUse));
    lines.unshift(...this.namespaces.imports());
    if(types.size){
      const spec=this.ctx.inputs(this.ctx.scope,this.declarations());
      const names=Array.from(types,([local,name])=>alias(name,local));
      lines.unshift("import type { "+names.join(", ")+" } from "+JSON.stringify(spec)+";");
    }
    const factories=new Map<string,Row>();
    for(const [path,host] of this.sequences){
      const [local,member]=path.split(".");
      ensure(!this.dependencies.has(local)&&types.has(local),"missing sequence import "+path);
      if(!member){lines.push("const "+local+" = "+host+";");continue;}
      ensure(!this.sequences.has(local)&&member!=="__proto__","ambiguous sequence import "+path);
      const fields=factories.get(local)??[];
      fields.push(member+": "+host);
      factories.set(local,fields);
    }
    for(const [name,fields] of factories)lines.push("const "+name+" = { "+fields.join(", ")+" };");
    return [...this.containers.publish(),...this.interned.publish(),...lines];
  }
}
