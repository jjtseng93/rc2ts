// Type-only input contracts. Only types observed at a field read or
// method call expose members. Other inputs remain nominally distinct.
// Keep the underlying Rust identity even when reexported by another crate.
import {basename} from "node:path";
import type {RecordBinding,RecordIndex} from "./record-index";
import {id} from "./receiver-inputs";
import {indexBrand} from "./index-type";
import {equal,formals,region,scalar,types,type Type} from "./receiver-types";
import {associatedItems,concreteDefault,parameters,recordVars,inputType,substitute,substitutions,type Vars} from "./input-shapes";
import type {InputField,InputOperation} from "./input-operations";
import {typeName,variants} from "./record-fields";
import {shape} from "./record-repetitions";
import {indent} from "./record-code";

type Item={cloneField?:Type;display?:boolean;overloads?:InputOperation[];b:RecordBinding;fields:Map<string,Type>;ops:Map<string,InputOperation>;
  associated:Set<string>;variants?:Map<string,Map<string,Type>>;constraints?:string[];view?:RecordBinding};
type Use=(b:RecordBinding)=>string;
export function supplied(t:Type,use:Use):string{
  if(t.binding)return use(t.binding)+types(t.args.map(a=>supplied(a,use)));
  if(t.name==="()")return "void";
  if(t.name==="str"&&t.borrow==="shared")return "string";
  if(t.name==="bool")return "boolean";
  if(t.name==="$_")return "'_'";
  if(t.name==="$static")return "'static'";
  if(scalar(t.name))return t.name.endsWith("64")?"bigint":"number";
  if(t.name==="[]")return "ReadonlyArray<"+supplied(t.args[0],use)+">";
  if(t.name==="Vec<>")return "Array<"+supplied(t.args[0],use)+">";
  if(t.name==="$iterator")return 'import("@rc2ts/host").Iterator<'+supplied(t.args[0],use)+">";
  if(t.name==="impl Iterator")return "Iterable<"+supplied(t.args[0],use)+">";
  if(t.name==="Result")return 'import("@rc2ts/compat").Result<'+t.args.map(a=>supplied(a,use)).join(", ")+">";
  if(t.name==="(,)")return "{ "+t.args.map((a,i)=>"_"+i+": "+supplied(a,use)).join(", ")+" }";
  if(t.name==="Option")return supplied(t.args[0],use)+" | null";
  const [key,item]=t.name.split("::");
  if(item)return key+'["'+item+'"]';
  return key;
}

function constraints(vars:Vars,name:string,use:Use){
  const shorter=vars.outlives.get(name);
  if(shorter)return " extends "+shorter;
  const trait=vars.bounds.get(name);
  if(!trait)return "";
  const args=[...trait.args,...trait.bindings.values()].map(t=>supplied(t,use));
  return " extends "+use(trait.trait)+types(args);
}

function opaque(b:RecordBinding,view?:RecordBinding){
  // Use the same checked scalar representation as other type-only imports.
  if(b.symbolType&&!view)return "export type "+b.name+" = string;\n";
  if(b.indexType&&!view)return "export type "+b.name+" = number & "+indexBrand(id(b))+";\n";
  const params=b.indexType?[]:formals(b).params.map(region);
  const signature=b.indexType?[]:formals(b).params.map((p,i)=>{
    const t=p[1]==="="?concreteDefault(b,p.slice(2)):undefined;
    return params[i]+(t?" = "+supplied(t,ref=>'import("type:'+id(ref)+'::@input").'+ref.name):"");
  });
  const base=view?'import("type:'+id(view)+'::@input").'+view.name+types(params)+' & ':"";
  const tag=['"'+id(b)+'"',...params];
  return `declare const $rustType: unique symbol;
export type ${b.name}${types(signature)} = ${base}{ readonly [$rustType]: readonly [${tag.join(", ")}] };
`;
}

export class InputContracts{
  private items=new Map<string,Item>();
  private additional=new Map<string,string[]>();
  get guarded(){return this.additional.size>0;}
  requirements(b:RecordBinding,fields:string[]){
    this.item(b);
    const key=id(b);
    if(this.additional.has(key))throw SyntaxError("conflicting conditional input");
    this.additional.set(key,fields);
  }
  private unions=new Map<string,string>();
  union(b:RecordBinding,fields:string){
    this.item(b);
    if(this.unions.has(id(b)))throw SyntaxError("conflicting input union");
    this.unions.set(id(b),fields);
  }
  private alternatives=new Map<string,ReadonlyMap<string,Type|undefined>>();
  variants(b:RecordBinding,types:ReadonlyMap<string,Type|undefined>){
    if(b.kind!=="enum"||!types.size)throw SyntaxError("expected input alternatives");
    this.item(b);
    this.alternatives.set(id(b),types);
  }
  constructor(private ctx:RecordIndex){}
  private item(b:RecordBinding){
    const key=id(b);
    const cached=this.items.get(key);
    if(cached)return cached;
    const data:Item={b,fields:new Map(),ops:new Map(),associated:new Set()};
    this.items.set(key,data);
    return data;
  }
  observe(t:Type,env:Vars){
    if(t.binding)this.item(t.binding);
    for(const a of t.args)this.observe(a,env);
    if(!t.binding&&t.name.includes("::")){
      const [name,member]=t.name.split("::"),trait=env.bounds.get(name)?.trait;
      if(!trait||!associatedItems(trait).has(member))throw SyntaxError("unknown associated input "+t.name);
      this.item(trait).associated.add(member);
    }
  }
  bounds(env:Vars){
    for(const constraint of env.bounds.values()){
      const item=this.item(constraint.trait);
      const keys=[...constraint.bindings.keys()];
      if(item.constraints&&item.constraints.join(" ")!==keys.join(" "))
        throw SyntaxError("conflicting associated argument lists");
      item.constraints=keys;
      for(const t of [...constraint.args,...constraint.bindings.values()])this.observe(t,env);
    }
  }
  field(field:InputField){
    this.item(field.b).fields.set(field.key,field.declared);
    this.observe(field.declared,recordVars(field.b).vars);
  }
  // Project only payload fields observed by this consumer. All alternatives
  // keep their original discriminants, including those it never opens.
  variant(t:Type,vars:Vars,key:string,record:boolean){
    const b=t.binding;
    if(!b||b.kind!=="enum")throw SyntaxError("expected a supplied enum");
    const input=recordVars(b),v=variants(input.row.slice(input.open+1,-1)).get(key);
    if(!v||v.tuple||!!v.fields!==record||v.fields?.has("tag"))
      throw SyntaxError("wrong variant shape "+key);
    const fields=new Map<string,Type>(),actual=new Map<string,Type>(),map=substitutions(t,vars);
    for(const [name,field] of v.fields??[]){
      if(field.vis||field.initial)throw SyntaxError("unsupported enum field");
      const type=inputType(b.owner,field.type,input.vars);
      fields.set(name,type);
      this.observe(type,input.vars);
      actual.set(name,substitute(type,map,vars));
    }
    (this.item(b).variants??=new Map()).set(key,fields);
    return actual;
  }
  view=(vector:RecordBinding,slice:RecordBinding)=>{
    this.item(slice);
    this.item(vector).view=slice;
  };
  operation(op:InputOperation,specialized=false){
    const item=this.item(op.b),ops=item.ops,old=ops.get(op.fn.name);
    const same=(other:InputOperation)=>other.params.join()===op.params.join()&&other.formal.length===op.formal.length&&
      other.formal.every((p,i)=>equal(p.type,op.formal[i].type));
    if(old&&!same(old)){
      // One generic operation can project different associated outputs
      // for different concrete inputs. Only the input view uses overloads.
      if(!specialized||!op.fn.generics.length||op.params.length||old.params.length||
         old.fn.decl.row.join(" ")!==op.fn.decl.row.join(" "))
        throw SyntaxError("incompatible method projections for "+op.fn.name);
      const alternatives=item.overloads??=[];
      const previous=alternatives.find(x=>x.fn.name===op.fn.name&&same(x));
      if(previous&&!equal(previous.returns,op.returns))throw SyntaxError("ambiguous result "+op.fn.name);
      if(!previous)alternatives.push(op);
    }else{
      if(old&&!equal(old.returns,op.returns))throw SyntaxError("incompatible method projections for "+op.fn.name);
      ops.set(op.fn.name,op);
    }
    const vars=op.b.kind==="trait"?parameters(formals(op.b).params):recordVars(op.b).vars;
    for(const p of op.formal)this.observe(p.type,vars);
    this.observe(op.returns,vars);
  }
  hasRefinement(b:RecordBinding){
    return this.items.has(id(b));
  }
  display(b:RecordBinding){
    this.item(b).display=true;
  }
  cloneField(b:RecordBinding,field:Type){
    this.item(b).cloneField=field;
  }
  generics(env:Vars,use:Use){
    return types([...env.types.keys()].map(key=>key+constraints(env,key,use)));
  }
  // A lifetime-only input with no observed members can also be passed
  // through another consumer's checked interface for that same struct.
  private publishItem(item:Item){
    const {b}=item;
    const fallback=b.kind==="struct"&&!b.indexType&&!b.symbolType&&!item.view&&
      formals(b).params.every(p=>p[0]==="'"&&p.length===2)
      ?{base:opaque(b),head:"export interface "+b.name+types(formals(b).params.map(region))+" {\n"}:undefined;
    this.ctx.contractType(b,this.declaration(item),fallback);
  }
  private declaration(item:Item){
    const {b,fields,ops,associated}=item;
    if(b.kind!=="trait"&&!fields.size&&!ops.size&&!item.variants)return opaque(b,item.view);
    const use=(other:RecordBinding)=>{
      if(b.owner===other.owner&&b.name===other.name)return b.name;
      if(!this.items.has(id(other)))throw SyntaxError("missing input dependency "+other.name);
      return 'import("type:'+id(other)+'::@input").'+other.name;
    };
    const header:string[]=[],lines:string[]=[];
    if(b.kind==="trait"){
      const named=item.constraints??[];
      for(const p of formals(b).params){
        if(p[0]!=="'"||p.length!==2)throw SyntaxError("unhandled generic trait contract");
        header.push(region(p));
      }
      for(const name of named){
        typeName(name);
        header.push(name);
        lines.push("readonly "+name+": "+name+";");
      }
      for(const name of [...associated].sort()){
        if(!named.includes(name))lines.push("readonly "+typeName(name)+": unknown;");
      }
    }else{
      const {params,vars}=recordVars(b);
      for(const p of params){
        const name=region(p);
        let suffix=constraints(vars,name,use);
        const concrete=p[1]==="="?concreteDefault(b,p.slice(2)):undefined;
        if(concrete)suffix+=" = "+supplied(concrete,use);
        else if(p[1]==="="){
          const match=shape(p.slice(2),"<@t as @trait>::@item");
          if(!match||!vars.bounds.get(match.t)?.bindings.has(match.item))
            throw SyntaxError("unsupported associated default");
          suffix+=' = '+match.t+'["'+match.item+'"]';
        }
        header.push(name+suffix);
      }
      for(const [key,t] of [...fields].sort(([a],[b])=>a.localeCompare(b)))
        lines.push(key+": "+supplied(t,use)+";");
    }
    if(item.variants){
      if(fields.size||ops.size)throw SyntaxError("mixed enum operations");
      const {row,open}=recordVars(b),alternatives:string[]=[];
      for(const [key,v] of variants(row.slice(open+1,-1))){
        const tag=JSON.stringify(key);
        const payload=["readonly tag: "+tag];
        for(const [k,t] of item.variants.get(key)??[])payload.push("readonly "+k+": "+supplied(t,use));
        alternatives.push("{ "+payload.join("; ")+" }");
      }
      return "export type "+b.name+types(header)+" =\n    | "+alternatives.join("\n    | ")+";\n";
    }
    for(const [key,op] of [...ops].sort(([a],[b])=>a.localeCompare(b))){
      const args=op.formal.map(p=>p.name+": "+supplied(p.type,use));
      lines.push(key+types(op.params)+"("+args.join(", ")+"): "+supplied(op.returns,use)+";");
    }
    if(!lines.length)return opaque(b);
    return "export interface "+b.name+types(header)+" {\n"+lines.map(indent).join("\n")+"\n}\n";
  }
  // Intersect a nominal type import with exactly the operations and
  // reads checked for this caller. Elided receiver lifetimes stay local.
  refinement(b:RecordBinding,use:(b:RecordBinding,args?:Type[])=>string,seen=new Set<string>(),regions:Type[]=[],local?:(b:RecordBinding)=>string|undefined):string{
    const item=this.items.get(id(b));
    if(!item)return "";
    const lines:string[]=[...this.additional.get(id(b))??[]];
    const key=id(b),branches=this.alternatives.get(key);
    if(seen.has(key))throw SyntaxError("recursive input contract "+key);
    const union=this.unions.get(key);
    if(union){
      if(branches||lines.length||item.fields.size||item.ops.size)throw SyntaxError("inconsistent enum contract "+key);
      return " & ("+union+")";
    }
    const actual=new Map<string,Type>();
    if(regions.length)for(const [i,p] of formals(b).params.entries())actual.set(region(p),regions[i]);
    const type=(t:Type):string=>{
      if(!t.binding&&t.name==="Result")return 'import("@rc2ts/compat").Result<'+t.args.map(type).join(", ")+">";
      if(!t.binding&&t.name==="(,)")return "{ "+t.args.map((a,i)=>"_"+i+": "+type(a)).join(", ")+" }";
      if(!t.binding&&t.name==="Option")return type(t.args[0])+" | null";
      if(!t.binding&&t.name==="[]")return "ReadonlyArray<"+type(t.args[0])+">";
      if(!t.binding&&t.name==="Vec<>")return "Array<"+type(t.args[0])+">";
      if(!t.binding&&t.name==="$iterator")return 'import("@rc2ts/host").Iterator<'+type(t.args[0])+">";
      if(!t.binding&&t.name==="impl Iterator")return "Iterable<"+type(t.args[0])+">";
      if(t.binding&&t.args.every(a=>a.name.startsWith("$"))){
        const args=t.args.map(a=>actual.get(a.name)??a);
        const alias=!args.length&&local?.(t.binding);
        return alias||use(t.binding,args)+this.refinement(t.binding,use,new Set([...seen,key]),args,local);
      }
      if(t.name.startsWith("$")||!t.binding&&t.name.includes("::"))
        throw SyntaxError("unresolved lifetime or associated input");
      return supplied(t,use);
    };
    if(item.display)lines.push("to_string(): string;");
    if(item.cloneField){
      const inner=type(item.cloneField);
      lines.push("readonly _0: "+inner+" & { clone(): "+inner+" };");
    }
    for(const [key,t] of item.fields)lines.push("readonly "+key+": "+type(t)+";");
    for(const op of [...item.ops.values(),...item.overloads??[]]){
      const key=op.fn.name;
      if(op.params.length||op.args.length!==op.formal.length)
        throw SyntaxError("unresolved input operation "+key);
      const args=op.formal.map(p=>p.name+": "+type(p.type));
      lines.push(key+"("+args.join(", ")+"): "+type(op.returns)+";");
    }
    const variants=branches?[...branches].map(([name,t])=>indent("| { readonly tag: "+JSON.stringify(name)+
      (t?"; readonly v0: "+type(t):"")+" }")):[];
    return (lines.length?" & {\n"+lines.map(indent).join("\n")+"\n}":"")+
      (variants.length?" & (\n"+variants.join("\n")+"\n)":"");
  }
  // A consumer can declare both its own data and methods on an
  // external input. Expose the exact observed calls here, without
  // replacing the input used by another consumer of the same Rust type.
  localInput(receiver:RecordBinding,local:ReadonlySet<string>,name:string){
    const scope=this.ctx.scope,host=this.item(receiver),key=id(receiver);
    const spec=(b:RecordBinding)=>"type:"+id(b)+"::@input";
    const use=(b:RecordBinding)=>{
      if(b.owner===scope&&local.has(b.name))
        return 'import('+JSON.stringify("./"+basename(scope.file,".rs"))+').'+b.name;
      if(id(b)===key)return name;
      if(!this.items.has(id(b)))throw SyntaxError("unknown input dependency "+b.name);
      return 'import('+JSON.stringify(spec(b))+').'+b.name;
    };
    if(host.fields.size||!host.ops.size)throw SyntaxError("expected a supplied method");
    const lines:string[]=[];
    for(const [method,op] of host.ops){
      if(op.params.length||op.args.length!==op.formal.length)
        throw SyntaxError("unresolved generic receiver method");
      const args=op.args.map((type,i)=>op.formal[i].name+": "+supplied(type,use));
      lines.push(method+"("+args.join(", ")+"): "+supplied(op.result,use)+";");
    }
    for(const item of this.items.values()){
      const {b}=item;
      if(id(b)===key||b.owner===scope&&local.has(b.name))continue;
      if(item.ops.size||item.fields.size||b.kind==="trait")throw SyntaxError("unexpected external access "+b.name);
      this.publishItem(item);
    }
    return "export interface "+name+" {\n"+lines.map(indent).join("\n")+"\n}";
  }
  publish(exclude:ReadonlySet<string>=new Set()){
    for(const {b,fields,ops} of this.items.values()){
      if(b.kind!=="trait"&&(fields.size||ops.size))this.bounds(recordVars(b).vars);
      if(!b.indexType&&b.kind!=="trait"&&!b.symbolType)
        for(const p of formals(b).params){
          const t=p[1]==="="?concreteDefault(b,p.slice(2)):undefined;
          if(t?.binding)this.item(t.binding);
        }
    }
    for(const [key,item] of this.items)if(!exclude.has(key))this.publishItem(item);
  }
}
