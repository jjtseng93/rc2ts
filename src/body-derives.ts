// Compile a derive from the checked Rust field types, before erasing
// references, aliases or Option's nullable representation. Unbound type
// parameters take a typed operation for that specific trait. The caller
// supplies it only after checking the concrete type argument.
import type {StructItem,EnumItem,Shape,Case} from "./body-declarations";
import type {StandardBindings} from "./body-standard-bindings";
import {ensure} from "./body-inputs";
import {argumentsOf,big,id,ident,integer,numeric,parameterId,plain,show,type Term} from "./body-values";
import {parts,type Row} from "./item-syntax";
import {metadataAttribute} from "./item-attributes";
import {types} from "./receiver-types";
import type {RecordScope} from "./record-index";
import {deriveHash} from "./body-hash-derive";
import {phantom} from "./body-marker";
import {sequenceDefault} from "./body-container-calls";
import {derivesInput,standardDerive} from "./body-derive-input";

export type DataItem=StructItem|EnumItem;
type Operation="clone"|"eq"|"debug"|"default"|"cmp";
const traits=new Map<Operation,string>([
  ["clone","Clone"],["eq","PartialEq"],["debug","Debug"],["default","Default"],["cmp","PartialOrd"]
]);
const supported=new Set([...traits.values(),"Ord","Eq","Copy","Hash"]);
const numericEnum=(d:DataItem)=>d.kind==="enum"&&d.cases.every(c=>c.form==="unit");
const fieldName=(s:Shape,i:number)=>s.form==="tuple"?"_"+i:s.fields[i].name;
const quote=(s:string)=>JSON.stringify(s);
const typeParams=(d:DataItem)=>d.params.filter(p=>p.kind==="type").map(parameterId);
const selected=(c:Case)=>c.attrs.filter(a=>a.length===1&&a[0]==="default").length;

export function derivedTraits(scope:RecordScope,d:DataItem){
  const active=new Set<string>();
  for(const a of d.attrs){
    if(a[0]!=="derive")continue;
    ensure(a[1]==="("&&a.at(-1)===")","invalid derive attribute");
    const paths=parts(a.slice(2,-1));
    ensure(paths.length,"empty derive");
    for(const p of paths){
      const name=p[0];
      ensure(p.length===1&&supported.has(name)&&!active.has(name)&&standardDerive(scope,name),"unsupported derive "+name);
      active.add(name);
    }
  }
  const pairs=[["Copy","Clone"],["PartialOrd","PartialEq"],["Eq","PartialEq"],["Ord","PartialOrd"],["Ord","Eq"]];
  for(const [a,b] of pairs)ensure(!active.has(a)||active.has(b),a+" requires "+b);
  if(d.kind==="enum"){
    const count=d.cases.reduce((n,c)=>n+selected(c),0);
    ensure(count===Number(active.has("Default"))&&d.cases.every(c=>!selected(c)||c.form==="unit"),
      "expected exactly one unit #[default] for enum Default");
  }
  return active;
}
function parameters(space:StandardBindings,d:DataItem,op:Operation){
  return typeParams(d).map(p=>{
    const param="$"+op+p+": ";
    switch(op){
      case "default":return param+"() => "+p;
      case "clone":return param+"(value: "+p+") => "+p;
      case "eq":return param+"(a: "+p+", b: "+p+") => boolean";
      case "debug":return param+"(value: "+p+") => "+space.useNative("std")+".fmt.Field";
      case "cmp":throw SyntaxError("generic comparison needs an ordering bound");
    }
  });
}
const declaration=(t:Term)=>{
  const d=t.def;
  ensure(d&&(d.kind==="struct"||d.kind==="enum"),"expected data type "+show(t));
  return d;
};
function simple(t:Term){
  return !t.parameter&&!t.def&&!t.binding&&(numeric(t.name)||["char","bool","()"].includes(t.name));
}
export function canCopy(space:StandardBindings,t:Term,checking=new Set<DataItem>()):boolean{
  if(t.borrow)return t.borrow==="shared";
  if(t.parameter||t.indexed==="Idx"||phantom(t)||simple(t))return true;
  const concrete=(v:Term)=>v.region||canCopy(space,v,checking);
  if(t.binding){
    const d=t.def,owner=t.binding.owner;
    if(!d||d.kind!=="struct"&&d.kind!=="enum"||checking.has(d)||!derivesInput(owner,d,"Copy")||
        !derivesInput(owner,d,"Clone")||!t.args.every(concrete))return false;
    const vars=argumentsOf(t),fields=d.kind==="enum"?d.cases.flatMap(c=>c.fields):d.fields;
    checking.add(d);
    try{return fields.every(f=>canCopy(space,space.infer.resolve(f.type,vars,owner),checking));}
    finally{checking.delete(d);}
  }
  if(t.def)return !!space.derives.get(t.name)?.has("Copy")&&t.args.every(concrete);
  return ["Option","tuple","array"].includes(t.name)&&t.args.every(concrete);
}

// These are the only field reads synthesized outside the declaring module.
// A derive on the input authorizes its structural operation. The existing
// projection also checks the field's own visibility and generic substitution.
class OperationCode{
  private active=new Set<string>();
  private next=0;
  constructor(readonly space:StandardBindings,readonly op:Operation,readonly formals:ReadonlySet<string>=new Set()){}
  private debug(){return this.space.useNative("Debug");}
  private external(t:Term,left:string,right:string){
    const d=declaration(t),b=t.binding!,key=id(b),op=this.op;
    const span=op==="eq"&&key==="rustc_span::span_encoding::Span";
    // Field equality is independent of the C/transparent layout or the
    // lint governing how an input should be passed into a function.
    ensure(d.attrs.every(a=>a[0]==="derive"||metadataAttribute(a)||op==="eq"&&
      (["repr(C)","repr(transparent)","rustc_pass_by_value","lint::pass_by_value"].includes(a.join(""))||
        span&&a.join("")==="repr(packed(4))"||metadataAttribute(a,"crate")&&a[0]==="rustc_diagnostic_item"))&&
      !this.active.has(key),"unsupported input "+key);
    ensure(derivesInput(b.owner,d,traits.get(op)!),"missing derive on "+key);
    if(numericEnum(d)&&d.kind==="enum"){
      for(const c of d.cases)this.space.inputVariant(t,[t.name,c.name]);
      ensure(op!=="default"&&op!=="debug","missing external enum implementation "+key);
      return this.scalar(t,left,right);
    }
    ensure(d.kind==="struct"&&(op==="eq"||op==="debug"),"missing external constructor or method "+key);
    if(span){
      this.space.inputSpan(t);
      return this.scalar(t,left+".bits",right+".bits");
    }
    if(op==="eq"&&d.fields.some(f=>!this.space.ctx.scope.accessible(b.owner,f.vis))){
      this.space.inputEquality(t);
      return left+".eq("+right+")";
    }
    this.active.add(key);
    const fields=d.fields.map(f=>{
      ensure(f.attrs.every(a=>metadataAttribute(a,"member"))&&!f.default,"unverified input field "+f.name);
      const field=this.space.field(t,f.name);
      ensure(field.name,"unresolved input field "+f.name);
      return this.field(field.type,left+"."+field.name,right+"."+field.name);
    });
    this.active.delete(key);
    if(op==="eq")return fields.length?"("+fields.join(" && ")+")":"true";
    return this.debug()+"."+(d.form==="tuple"?"tuple":"record")+"("+quote(d.name)+", ["+
      fields.map((v,i)=>d.form==="tuple"?v:"["+quote(d.fields[i].name)+", "+v+"]").join(", ")+"])";
  }
  private scalar(t:Term,a:string,b:string){
    const n=t.name;
    switch(this.op){
      case "clone":return a;
      case "eq":return a+" === "+b;
      case "default":
        if(n==="()")return "undefined";
        if(n==="bool")return "false";
        if(n==="char")return '"\\0"';
        if(n==="String")return '""';
        ensure(numeric(n),"no scalar default "+n);
        return big(n)?"0n":"0";
      case "debug":
        ensure(n!=="char"&&!/^f(?:32|64)$/.test(n),"missing scalar Debug implementation "+n);
        return n==="()"?this.debug()+".unit(\"()\")":a;
      case "cmp":{
        ensure(n!=="()"&&!/^f(?:32|64)$/.test(n),"non-total comparison "+n);
        const compare=["char","String","str"].includes(n)?"text":n==="bool"?"bool":big(n)?"cmp":"integer";
        return this.space.useNative("Ord")+"."+compare+"("+a+", "+b+")";
      }
    }
  }
  private arguments(t:Term){
    const op=this.op,d=declaration(t),args:Row=[];
    for(const [i,p] of d.params.entries()){
      if(p.kind!=="type")continue;
      const a=t.args[i];
      ensure(a&&!a.region,"missing concrete argument for "+p.name);
      const params=op==="default"?"()":op==="eq"?"(x, y)":"x";
      args.push(params+" => "+this.field(a,"x","y"));
    }
    return args;
  }
  call(t:Term,a:string,b=""):string{
    const d=declaration(t),op=this.op,name=ident(d.name);
    ensure(!t.binding&&this.space.derives.get(t.name)?.has(traits.get(op)!),"missing "+op+" on "+show(t));
    const args=this.arguments(t);
    if(op==="default")return name+".default"+types(t.args.map(t=>this.space.spelling(t)))+"("+args.join(", ")+")";
    if(numericEnum(d)){
      if(op==="debug")return "(($sink) => $sink.complete("+name+".fmt("+a+", $sink)))("+this.debug()+".buffer())";
      return this.scalar(t,a,b);
    }
    if(op==="clone")return a+".clone("+args.join(", ")+")";
    if(op==="debug")return "(($sink) => $sink.complete("+a+".fmt("+["$sink",...args].join(", ")+")))("+this.debug()+".buffer())";
    return a+"."+(op==="eq"?"eq":"partial_cmp")+"("+[b,...args].join(", ")+")";
  }
  field(t:Term,a:string,b=""):string{
    const op=this.op;
    if(t.borrow){
      if(op==="clone"){ensure(t.borrow==="shared","cannot clone a mutable borrow");return a;}
      if(op==="default"){
        if(t.borrow==="shared"&&t.name==="str")return '""';
        if(t.borrow==="shared"&&t.name==="slice")return "[]";
        throw SyntaxError("no default for "+show(t));
      }
      return this.field(plain(t),a,b);
    }
    if(t.parameter){
      ensure(this.formals.has(t.name)&&op!=="cmp","unproven "+op+" for "+t.name);
      return "$"+op+t.name+"("+(op==="default"?"":op==="eq"?a+", "+b:a)+")";
    }
    if(phantom(t)){
      if(op==="clone")return a;
      if(op==="eq")return "true";
      if(op==="cmp")return "0";
      if(op==="default")return this.space.markers.reference(true);
      throw SyntaxError("marker Debug requires its Rust type name");
    }
    if(t.indexed==="Idx"){
      ensure(op==="clone"||op==="eq"||op==="cmp"&&t.binding?.owner.orderedIndex?.([t.binding.name]),
        "unverified "+op+" on index "+t.name);
      return this.scalar(t,a,b);
    }
    if(op==="eq"&&t.binding?.indexType){
      const ordinal=(ts:string)=>this.space.indexOrdinal({type:t,ts});
      return this.scalar(t,ordinal(a),ordinal(b));
    }
    if(op==="default"){
      const seq=t.container?t:this.space.sequenceAlias(t);
      if(seq)return sequenceDefault(this.space,seq);
    }
    if(t.binding)return this.external(t,a,b);
    if(t.def)return this.call(t,a,b);
    const n=t.name;
    if(simple(t)||n==="str"||n==="String")return this.scalar(t,a,b);
    if(n==="Box")return this.field(t.args[0],a,b);
    if(n==="Option"){
      const inner=t.args[0];
      ensure(inner.name!=="Option"&&inner.name!=="()","ambiguous Option representation");
      if(op==="default")return "null";
      const child=this.field(inner,a,b);
      if(op==="clone")return child===a?a:"("+a+" === null ? null : "+child+")";
      if(op==="eq")return "("+a+" === null ? "+b+" === null : "+b+" !== null && "+child+")";
      if(op==="debug")return "("+a+" === null ? "+this.debug()+".unit(\"None\") : "+this.debug()+".tuple(\"Some\", ["+child+"]))";
    }
    if(n==="Vec"||n==="slice"||n==="array"){
      ensure(n!=="slice"||op!=="clone","unsized clone");
      const child=t.args[0],slot=this.next++,v="$item"+slot,index="$index"+slot;
      if(op==="default"){
        if(n==="Vec")return "[]";
        ensure(n==="array"&&t.length!==undefined&&t.length<=32,"unsupported array default");
        return "["+Array.from({length:t.length},()=>this.field(child,"")).join(", ")+"]";
      }
      if(op==="clone"){
        const item=this.field(child,v);
        const result="$values"+slot;
        return "(() => { const "+result+": "+this.space.spelling(t)+" = []; for (const "+v+" of "+a+") "+
          result+".push("+item+"); return "+result+"; })()";
      }
      if(op==="eq")return "("+a+".length === "+b+".length && "+a+".every(("+v+", "+index+") => "+this.field(child,v,b+"["+index+"]")+"))";
      if(op==="debug")return this.debug()+".list("+a+".map("+v+" => "+this.field(child,v)+"))";
    }
    if(n==="tuple"){
      const fields=t.args.map((field,i)=>this.field(field,a+"["+i+"]",b+"["+i+"]"));
      if(op==="clone"||op==="default")return "["+fields.join(", ")+"]";
      if(op==="eq")return "("+fields.join(" && ")+")";
      if(op==="debug")return this.debug()+".tuple(\"\", ["+fields.join(", ")+"])";
    }
    throw SyntaxError("missing "+op+" implementation on "+show(t));
  }
}

export function derivedCall(space:StandardBindings,op:Operation,t:Term,a:string,b=""){
  return new OperationCode(space,op).call(t,a,b);
}
export function equalFields(space:StandardBindings,t:Term,a:string,b:string){
  return new OperationCode(space,"eq").field(t,a,b);
}
export function defaultFor(space:StandardBindings,t:Term){
  return new OperationCode(space,"default").field(t,"");
}

export function derivedMethods(space:StandardBindings,d:DataItem){
  const active=space.derives.get(d.name),code:Row=[];
  if(!active?.size)return code;
  const {vars,heads}=space.parametersOf.data(d),name=ident(d.name),names=d.params.map(parameterId);
  const params=types(names),target=name+params;
  const generic=types(names.map(k=>heads.has(k)?k+" extends "+heads.get(k):k));
  const numeric=numericEnum(d),mixed=d.kind==="enum"&&!numeric,formals=new Set(typeParams(d));
  const shapes:Shape[]=d.kind==="enum"?d.cases:[d];
  ensure(shapes.length,"cannot derive on an empty enum");
  const all=shapes.map(s=>s.fields.map(f=>space.resolve(f.type,vars)));
  if(active.has("Hash"))code.push(deriveHash(space,d,target,all));
  if(active.has("Copy"))ensure(all.flat().every(t=>canCopy(space,t)),"a field is not Copy in "+d.name);
  if(active.has("Eq")){
    const equivalent=(t:Term):boolean=>{
      if(t.borrow)return equivalent(plain(t));
      if(t.parameter)return true;
      if(t.def){
        const supports=t.binding?derivesInput(t.binding.owner,declaration(t),"Eq")&&
          derivesInput(t.binding.owner,declaration(t),"PartialEq"):space.derives.get(t.name)?.has("Eq");
        return !!supports&&t.args.every(a=>a.region||equivalent(a));
      }
      return !/^f(?:32|64)$/.test(t.name)&&t.args.every(equivalent);
    };
    ensure(all.flat().every(equivalent),"Eq requires reflexive fields in "+d.name);
  }
  for(const [op,trait] of traits){
    if(!active.has(trait))continue;
    // A unit enum is represented by its numeric discriminant. It already
    // supports value copying, equality and total order without allocation.
    if(numeric&&op!=="default"&&op!=="debug")continue;
    const operation=new OperationCode(space,op,formals);
    const args=parameters(space,d,op);
    const fmt=op==="debug"?space.useNative("std")+".fmt":"";
    const comparison=op==="eq"||op==="cmp";
    if(comparison)args.unshift("other: "+target);
    if(op==="debug")args.unshift("f: "+fmt+".Formatter");
    if(op!=="default"){
      if(mixed)args.unshift("this: "+target);
      if(numeric)args.unshift("value: "+target);
    }
    const method=op==="debug"?"fmt":op==="cmp"?"partial_cmp":op;
    const header=(numeric||op==="default"?"static ":"")+method+(op==="default"?generic:"")+"("+args.join(", ")+")";
    if(d.kind==="enum"&&op==="default"){
      const c=d.cases.find(c=>selected(c));
      ensure(c,"missing enum default");
      code.push(header+": "+target+" { return "+name+"."+c.name+"; }");
      continue;
    }
    const lines:Row=[];
    if(d.kind==="enum")lines.push("switch ("+(numeric?"value":"this.tag")+") {");
    for(const [index,shape] of shapes.entries()){
      const variant=d.kind==="enum"?d.cases[index]:undefined;
      const label=variant?.name??d.name;
      const fields=shape.fields.map((_,i)=>fieldName(shape,i));
      const values=all[index].map((t,i)=>operation.field(t,"this."+fields[i],"other."+fields[i]));
      if(variant){
        lines.push("case "+(numeric?name+"."+label:quote(label))+":");
        if(op==="eq")lines.push("if (other.tag !== "+quote(label)+") return false;");
        if(op==="cmp"){
          const earlier=d.kind==="enum"?d.cases.slice(0,index).map(c=>"other.tag === "+quote(c.name)):[];
          const order=earlier.length?earlier.join(" || ")+" ? 1 : -1":"-1";
          lines.push("if (other.tag !== "+quote(label)+") return "+order+";");
        }
      }
      let body:string;
      if(op==="debug"){
        const tuple=shape.form==="tuple";
        const builder=tuple?"debug_tuple":"debug_struct";
        const chain=values.map((v,i)=>".field("+(tuple?"":quote(fields[i])+", ")+v+")").join("");
        body=values.length?"f."+builder+"("+quote(label)+")"+chain+".finish()":"f.write_str("+quote(label)+")";
      }else if(op==="eq")body=values.join(" && ")||"true";
      else if(op==="cmp")body=values.join(" || ")||"0";
      else{
        const payload=shape.form==="struct"?"{ "+values.map((v,i)=>fields[i]+": "+v).join(", ")+" }":values.join(", ");
        body=variant?name+"."+label+(shape.form==="unit"?"":params+"("+payload+")"):"new "+target+"("+payload+")";
      }
      lines.push("return "+body+";");
    }
    if(d.kind==="enum")lines.push("}");
    const annotation=d.kind==="enum"||d.params.length||all.flat().some(t=>t.def||t.args.length)?
      ": "+(op==="eq"?"boolean":op==="cmp"?"-1 | 0 | 1":op==="debug"?fmt+".Result":target):"";
    code.push(header+annotation+" { "+lines.join(" ")+" }");
    if(op==="cmp"&&active.has("Ord")){
      const receiver=mixed?"this: "+target+", ":"";
      code.push("cmp("+receiver+"other: "+target+") { return this.partial_cmp(other); }");
    }
  }
  return code;
}
