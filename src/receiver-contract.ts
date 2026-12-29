import {paddingPredicates} from "./receiver-padding";
import {externalResults,returnType,type ResultOps} from "./receiver-result";
import {uniqueField} from "./receiver-search";
import {enumConversions} from "./receiver-conversion";
import {fieldEnum,indexedCases} from "./receiver-field-enum";
import type {contextAccessors} from "./payload-context";
import {payloadLayouts} from "./payload-layout";
import {checkedMethods} from "./record-checked";
import {RecordFunctions} from "./record-functions";
import {RecordSchema} from "./record-schema";
import {Factories} from "./receiver-factory";
import {type Directives,readDirective} from "./use";
import {collectFactories} from "./receiver-into";
import {provider,providerItems,providerInput,type Provider} from "./receiver-provider";
import {scalarClasses} from "./receiver-scalar";
import {metadataAttribute} from "./item-attributes";
import {scalarOperators,type Operators} from "./payload-operators";
import {groupEnd} from "./rust";
import {type Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import {memberName,structure,variants} from "./record-fields";
import {copied} from "./receiver-enum";
import {type RecordBinding,type RecordIndex,type RecordScope} from "./record-index";
import {indent,type Imports} from "./record-code";
import {projectionUses} from "./record-projection";
import {checkSimilarity} from "./similarity";
import {tsName} from "./rust";
import {boundOperations,id,inputShapes,outerInputs,implementations,operations,optionalRecord,type Input,type Operation} from "./receiver-inputs";
import {scalar,bind,constraints,decl,equal,formals,members,method,region,render,resolve,ty,types,wherePredicates,
  type Method,type Scope,type Type} from "./receiver-types";

export type Bound=Map<string,Type>;
export type Signature={fn:Method;params:Type[];result:Type};
export function signature(s:RecordScope,fn:Method,vars:Scope):Signature{
  if(fn.decl.attrs.some(a=>!metadataAttribute(a))||fn.decl.row[fn.decl.start]!=="fn"||
      fn.params.some(p=>["this","self","super","BigInt"].includes(p.name))||
      new Set(fn.params.map(p=>tsName(p.name))).size!==fn.params.length)throw SyntaxError("invalid method "+fn.name);
  return {fn,params:fn.params.map(p=>resolve(s,p.type,vars)),result:resolve(s,fn.result,vars)};
}

export function contract(b:RecordBinding){
  const d=decl(b);
  if(b.kind!=="trait"||!b.owner.local||d.attrs.some(a=>!metadataAttribute(a)))throw SyntaxError("expected a visible trait");
  const {params,end}=formals(b);
  if(!params.length||params.some(r=>r[0]!=="'"&&r.length!==1))throw SyntaxError("unsupported trait parameters");
  const generics=bind(params),vars=new Map(generics);
  vars.set("Self",ty("Self"));
  const w=wherePredicates(d.row,end),bounds=constraints(b.owner,w.rows,vars);
  const methods=new Map<string,Signature>();
  for(const item of members(d.row,w.end)){
    const fn=method(item);
    if(!fn||fn.generics.length||fn.predicates.length||methods.has(fn.name)||item.vis||
       !fn.receiver&&(fn.result.join("")!=="Self"||fn.body))throw SyntaxError("unsupported trait item");
    methods.set(fn.name,signature(b.owner,fn,vars));
  }
  if(!methods.size)throw SyntaxError("empty trait");
  return {b,params,generics,bounds,methods};
}
export type Contract=ReturnType<typeof contract>;

export function argumentsText(sig:Signature,text:(t:Type)=>string){
  return sig.params.map((p,i)=>tsName(sig.fn.params[i].name)+": "+text(p)).join(", ");
}
function traitInstance(t:Type,name:string,selfTypes:ReadonlySet<string>){
  return t.binding&&selfTypes.has(id(t.binding))?{...t,args:[...t.args,ty(name)]}:t;
}
export function genericText(params:Row[],bounds:Bound,text:(t:Type)=>string,selfTypes:ReadonlySet<string>){
  return types(params.map(p=>{
    const name=region(p),value=bounds.get(name);
    return name+(value?" extends "+[value,...value.additional??[]].map(t=>text(traitInstance(t,name,selfTypes))).join(" & "):"");
  }));
}
export function boolBody(fn:Method){
  if(fn.result.join("")!=="bool"||!fn.body||fn.body.length!==1||!["true","false"].includes(fn.body[0]))
    throw SyntaxError("unsupported default method "+fn.name);
  return "{ return "+fn.body[0]+"; }";
}

export class Portion{
  compat=new Set<string>();
  aliases=new Map<string,string>();
  qualified=new Set<string>();
  privateInto=false;
  nativeUses=new Map<string,RecordBinding>();
  forward=new Set<string>();
  typeExports=new Map<string,string>();
  valueExports=new Set<string>();
  indexes=new Map<string,string>();
  functions=new Map<string,{rs:string;ts:string}>();
  items=new Map<string,{rs:string;ts:string}>();
  imports=new Map<string,{spec:string;binding:RecordBinding;original:string}>();
  constructor(readonly scope:RecordScope,readonly spec:string,readonly key:string){}
  add(b:RecordBinding,rs:string,ts:string){
    if(this.items.has(b.name))throw SyntaxError("duplicate receiver type "+b.name);
    this.items.set(b.name,{rs,ts});
  }
  request(b:RecordBinding,name:string,spec:string,original=b.name){
    const found=this.imports.get(name);
    if(found&&(found.spec!==spec||found.original!==original||id(found.binding)!==id(b)))throw SyntaxError("conflicting type "+name);
    this.imports.set(name,{spec,binding:b,original});
    return name;
  }
  header(order:string[],compat=this.compat,shared:string[]=[]){
    const groups=new Map<string,string[]>();
    for(const name of new Set([...order,...this.imports.keys()])){
      const entry=this.imports.get(name);
      if(!entry){
        const spec=this.typeExports.get(name);
        if(this.shared&&spec&&[...this.imports.values()].some(x=>x.spec===spec)){
          const names=groups.get(spec)??[];
          names.push(name);
          groups.set(spec,names);
        }
        continue;
      }
      const names=groups.get(entry.spec)??[];
      names.push(entry.original+(entry.original===name?"":" as "+name));
      groups.set(entry.spec,names);
    }
    if(compat.size)groups.set("@rc2ts/compat",[...compat].map(name=>{
      if(this.imports.has(name)||this.items.has(name))throw SyntaxError("shadowed runtime import "+name);
      const id=this.aliases.get(name);
      return id?id+" as "+name:name;
    }));
    const lines=[...groups].map(([spec,values])=>({names:spec==="@rc2ts/compat"?[...compat]:values,
      ts:"import { "+values.join(", ")+" } from "+JSON.stringify(spec)+";"}));
    const forwards=new Map<string,{spec:string;prefix:string;names:Row}>();
    for(const name of order){
      const spec=this.typeExports.get(name);
      if(!spec)continue;
      const prefix=this.valueExports.has(name)?"export ":"export type ";
      const key=prefix+spec;
      const local=this.imports.get(name)?.spec===spec||this.shared&&groups.get(spec)?.includes(name);
      const group=forwards.get(key+Number(local))??{spec:local?"":spec,prefix,names:[]};
      group.names.push(name);
      forwards.set(key+Number(local),group);
    }
    for(const {spec,prefix,names} of forwards.values())
      lines.push({names,ts:prefix+"{ "+names.join(", ")+" }"+(spec?" from "+JSON.stringify(spec):"")+";"});
    if(this.forward.size)lines.push({names:[...this.forward],ts:"export { "+[...this.forward].join(", ")+" };"});
    if(this.shared){
      const index=(names:Row)=>order.findIndex(k=>names.includes(k));
      lines.sort((a,b)=>index(a.names)-index(b.names));
    }
    // Shared declarations are part of the local module. Place them before
    // forwarding nested modules so each import/export pair stays together.
    const first=lines.findIndex(row=>row.names.some(n=>this.forward.has(n)||this.typeExports.has(n)));
    const out=lines.map(v=>v.ts);
    out.splice(first<0?out.length:first,0,...shared);
    return out;
  }
  shared?:Portion;
  output(){
    const keys=[...this.scope.source().items.keys()],shared=this.shared;
    const body=keys.flatMap(key=>shared?.items.has(key)?[]:this.items.get(key)??[]);
    const extra:string[]=[];
    const compat=new Set(this.compat),native=new Set(this.nativeUses.keys());
    if(shared){
      const ids=new Set(body.flatMap(v=>v.ts.match(/[\p{ID_Start}_][\p{ID_Continue}_]*/gu)??[]));
      for(const name of compat)if(!ids.has(name))compat.delete(name);
      for(const name of shared.nativeUses.keys())native.delete(name);
      for(const name of shared.items.keys())if(this.typeExports.has(name)||this.imports.has(name)||this.forward.has(name))
        throw SyntaxError("duplicate shared export "+name);
      const names=keys.filter(k=>shared.items.has(k)&&ids.has(k));
      if(names.length)extra.push("import { "+names.join(", ")+" } from "+JSON.stringify(shared.spec)+";");
      extra.push("export * from "+JSON.stringify(shared.spec)+";");
    }
    const imports:Imports=new Map([...this.imports].map(([k,v])=>[k,{id:v.binding.name,value:false}]));
    for(const name of [...compat,...this.typeExports.keys(),...native])imports.set(name,{id:name,value:false});
    const {lines,order}=projectionUses(this.scope,imports);
    if([...this.imports.keys()].some(name=>!order.includes(name)&&this.imports.get(name)!.binding.owner!==this.scope))throw SyntaxError("missing projected import");
    for(const [name,max] of this.indexes)extra.push("const "+name+" = new Index<"+name+">("+max+");");
    body.push(...this.functions.values());
    const source=[...lines,...body.map(v=>v.rs)].join("\n");
    const header=this.shared?this.header(order,compat,extra):[...this.header(order,compat),...extra];
    const ts=[...header,"",...body.map(v=>v.ts+"\n")].join("\n");
    return {source,ts};
  }
}

export class ReceiverGraph{
  readonly checkedConstructors=new Map<string,Type>();
  readonly localVariants=new Map<string,RecordBinding>();
  results:ResultOps=new Map();
  inputs=inputShapes();
  roots=new Map<string,RecordBinding>();
  constants=new Map<string,Set<string>>();
  providers=new Map<string,Provider>();
  operators=new Map<string,Operators>();
  readonly selfTypes=new Set<string>();
  conversions:ReturnType<typeof enumConversions>;
  fieldInputs=new Map<string,Input>();
  fieldTags=new Map<string,ReturnType<typeof variants>>();
  sections=new Map<RecordScope,Portion>();
  caller:Portion;
  base:Portion;
  classes:ReturnType<typeof scalarClasses>;
  factories:ReturnType<typeof collectFactories>;
  payloads:ReturnType<typeof payloadLayouts>;
  accessors:ReturnType<typeof contextAccessors>=new Map();
  private readonly contract?:Contract;
  get api(){
    if(!this.contract)throw SyntaxError("missing receiver contract");
    return this.contract;
  }
  constructor(readonly ctx:RecordIndex,api:Contract|RecordBinding){
    if(!("methods" in api)){
      this.base=this.section(api.owner);
      this.caller=new Portion(api.owner,"","");
      const uses:Directives={uses:[],modules:[]};
      for(const row of api.owner.source().uses)
        if(readDirective(row,0,uses)!==row.length)throw SyntaxError("unsupported product import");
      for(const use of uses.uses){
        const dep=api.owner.find(use.path);
        if(!dep)continue;
        if(dep.name!==use.local||use.glob||dep.owner===api.owner)throw SyntaxError("expected shared factory input");
        if(dep.kind==="struct"){
          this.inputs.visit(dep);
          this.roots.set(id(dep),dep);
        }
      }
      this.classes=scalarClasses(this.inputs.shapes.values());
      this.factories=new Factories(this,true);
      const model=this.factories.prepare(api);
      for(const dep of this.inputs.shapes.values())this.section(dep.b.owner);
      for(const use of uses.uses){
        const dep=api.owner.find(use.path)!;
        if(dep?.kind!=="enum")continue;
        for(const arm of variants(decl(dep).row.slice(formals(dep).end+1,-1)).values())
          for(const row of arm.tuple??[]){
            const item=dep.owner.find(row);
            if(item?.kind==="struct")this.publicTuple(item);
          }
      }
      this.factories.project(model);
      this.projectProviders();
      this.conversions=enumConversions(this);
      this.payloads={tables:new Map(),inputs:new Map(),aliases:new Map(),keyed:new Set()};
      for(const input of this.inputs.shapes.values())this.projectInput(input);
      return;
    }
    this.contract=api;
    this.caller=new Portion(ctx.scope,"","");
    this.base=this.section(api.b.owner);
    this.roots.set(id(api.b),api.b);
    for(const bound of api.bounds.values())this.roots.set(id(bound.binding!),bound.binding!);
    for(const {params} of api.methods.values())for(const input of params){
      if(input.borrow&&input.binding?.kind==="struct")this.inputs.visit(input.binding);
    }
    if(!this.inputs.shapes.size)throw SyntaxError("expected a method with a borrowed parameter");
    outerInputs(api.b.owner,this.inputs.shapes);
    for(const input of this.inputs.shapes.values()){
      this.roots.set(id(input.b),input.b);
      this.section(input.b.owner);
    }
    for(const input of this.inputs.shapes.values())for(const entry of input.ops.values())
      for(const t of entry.params){
        const b=t.name==="Option"?t.args[0]?.binding:t.binding;
        if(b&&!b.indexType&&!this.inputs.shapes.has(id(b)))this.publicTuple(b);
      }
    for(const bound of api.bounds.values())this.projectBound(bound.binding!);
    this.classes=scalarClasses(this.inputs.shapes.values());
    this.factories=collectFactories(this);
    this.projectProviders();
    this.conversions=enumConversions(this);
    this.payloads=payloadLayouts(this);
    for(const input of this.inputs.shapes.values())this.projectInput(input);
    for(const [key,input] of this.payloads.inputs)this.inputs.shapes.set(key,input);
    for(const [key,input] of this.fieldInputs)this.inputs.shapes.set(key,input);
    for(const context of this.providers.values()){
      const name=id(context.record);
      if(this.inputs.shapes.has(name))throw SyntaxError("conflicting context provider");
      this.inputs.shapes.set(name,providerInput(context));
    }
    this.projectTrait();
    // Each standalone constructor family can discover its own borrowed
    // scalars without depending on which trait consumer translated first.
    for(const {b} of this.factories.models.values()){
      if(b.owner===api.b.owner||!b.owner.source().macros.size)continue;
      const standalone=new ReceiverGraph({...ctx,scope:b.owner},b);
      for(const [scope,p] of standalone.sections){
        if(p===standalone.base)continue;
        const parent=this.sections.get(scope);
        if(!parent||parent.shared)throw SyntaxError("ambiguous shared scalar provider");
        for(const [name,item] of p.items){
          const other=parent.items.get(name);
          if(other?.ts!==item.ts||other.rs!==item.rs)throw SyntaxError("incompatible shared scalar "+name);
        }
        parent.shared=p;
      }
    }
    paddingPredicates(this);
  }

  private projectProviders(){
    for(const [owner,group] of this.classes){
      const p=this.section(owner);
      for(const cls of group.values())for(const context of cls.providers.values()){
        if(p.items.has(context.trait.name))continue;
        const known=new Map<string,unknown>(group);
        for(const name of p.items.keys())known.set(name,true);
        for(const f of structure(decl(context.record))?.values()??[]){
          if(f.vis!=="pub"||f.initial||f.type.length!==1||known.has(f.type[0]))continue;
          const item=owner.find(f.type);
          if(!item||item.owner!==owner||item.kind!=="enum"||decl(item).vis!=="pub"||!copied(item))continue;
          const {params,end}=formals(item);
          if(params.length||[...variants(decl(item).row.slice(end+1,-1)).values()].some(v=>v.fields||v.tuple))continue;
          this.factories.enums.add(item);
          known.set(item.name,true);
        }
        const full=provider(owner,context.trait.name,known);
        this.providers.set(id(full.trait),full);
        for(const item of providerItems(full,name=>{p.compat.add(name);return name;})){
          this.roots.set(id(item.b),item.b);
          p.add(item.b,item.rs,item.ts);
        }
      }
    }
  }
  publicTuple(b:RecordBinding){
    if(this.roots.has(id(b))||!this.sections.has(b.owner))return;
    const {row}=decl(b),{end}=formals(b);
    if(row[end]!=="("||groupEnd(row,end)!==end+4||row[end+1]!=="pub"||!scalar(row[end+2]))return;
    const part=this.section(b.owner),text=this.text(part,resolve(b.owner,[row[end+2]],new Map()));
    this.roots.set(id(b),b);
    const source:Row=[],lines=["export type "+b.name+" = readonly ["+text+"];"];
    const keys=new Set<string>(),constants:Row=[];
    for(const {row,open,trait} of implementations(b)){
      if(trait.length)continue;
      const entries:Row=[];
      for(const d of members(row,open)){
        const item=d.row.slice(d.start);
        if(d.vis!=="pub"||d.attrs.some(a=>!metadataAttribute(a))||item.length!==10||item[0]!=="const"||
           item.slice(2,5).join("")!==":Self="||![b.name,"Self"].includes(item[5])||
           item[6]!=="("||item.slice(8).join("")!==");")continue;
        const key=memberName(item[1]),value=typedIntegerText(item[7],text);
        if(keys.has(key)||!value)throw SyntaxError("invalid tuple constant "+key);
        keys.add(key);
        entries.push(d.row.join(" "));
        constants.push("    export const "+key+": "+b.name+" = ["+value+"];");
      }
      if(entries.length)source.push(row.slice(0,open+1).join(" "),...entries,"}");
    }
    if(keys.size){
      this.constants.set(id(b),keys);
      lines.push("export namespace "+b.name+" {",...constants,"}");
    }
    part.add(b,[row.join(" "),...source].join("\n"),lines.join("\n"));
  }
  section(s:RecordScope,visiblePath?:string){
    const item=this.sections.get(s);
    if(item)return item;
    const key=s===this.contract?.b.owner?this.api.b.name:this.contract||s===this.ctx.scope?"receivers":"scalars";
    if(key==="scalars")visiblePath="@/"+s.id.replaceAll("::","/")+"/scalars";
    const part=new Portion(s,visiblePath??"@/"+s.id.replaceAll("::","/"),key);
    this.sections.set(s,part);
    return part;
  }

  text(part:Portion,t:Type,discriminant=false):string{
    if(part!==this.caller&&!t.binding&&(scalar(t.name)||t.name==="Option")){
      part.compat.add(t.name);
      return t.name+types(t.args.map(a=>this.text(part,a)));
    }
    return render(t,(b,name)=>{
      if(part===this.caller&&b.owner===this.ctx.scope&&this.roots.has(id(b)))return name;
      if(!discriminant&&(this.fieldTags.has(id(b))||this.payloads?.tables.has(id(b))&&!this.payloads.inputs.has(id(b)))){
        if(part.scope!==b.owner)throw SyntaxError("unexpected external payload type "+name);
        return b.name+"Data";
      }
      if(b.flags&&this.constants.has(id(b))){
        if(part===this.base)return b.name;
        return part.request(b,name,part===this.caller?this.ctx.relative(this.base.scope,this.base.key,this.directory()):this.base.spec);
      }
      const via=part===this.caller&&this.payloads?.aliases.get(id(b));
      if(via)return part.request(b,name,via.spec);
      if(!this.roots.has(id(b)))return part.request(b,name,this.ctx.typeImport(b.owner,[b.name]));
      if(part===this.caller&&this.directory()&&this.base.forward.has(b.name)&&id(this.base.imports.get(b.name)!.binding)===id(b))
        return part.request(b,name,this.ctx.relative(this.base.scope,this.base.key,true));
      const from=this.section(b.owner);
      if(from===part)return b.name;
      const local=part===this.caller&&from===this.base;
      const spec=local?this.ctx.relative(b.owner,from.key,this.directory()):from.spec;
      return part.request(b,name,spec);
    });
  }
  directory(){
    return this.api.b.owner.directory()&&this.ctx.scope.id.split("::").slice(0,-1).join("::")===this.api.b.owner.id;
  }

  operation(p:Portion,op:Operation,self?:Input,variable?:string,conversion?:RecordBinding){
    const text=(t:Type)=>this.text(p,t);
    const {fn}=op;
    const named=fn.params.map((r,i)=>(r.name==="this"?"$this":tsName(r.name))+": "+text(op.params[i]));
    if(self&&!op.bounds.size){
      const receiver=self.inherited?"Self":self.params.length?"this":self.b.name;
      named.unshift("this: "+receiver);
    }
    if(self&&op.bounds.size){
      const args=self.params.map(r=>{
        const key=region(r),bound=op.bounds.get(key);
        return key+(bound?" & "+text(traitInstance(bound,key,this.selfTypes)):"");
      });
      const requirement=variable&&op.bounds.get(variable);
      if(variable&&requirement&&op.bounds.size===1){
        named.unshift("this: this & where<"+variable+", "+text(traitInstance(requirement,variable,this.selfTypes))+">");
      }else named.unshift("this: "+self.b.name+types(args));
    }
    const generics=op.into?[region(fn.generics[0])+" extends "+(conversion?"Into<"+conversion.name+">":op.into.map(text).join(" | "))]:fn.generics.map(r=>{
      const name=region(r),bound=op.bounds.get(name);
      return name+(bound?" extends "+text(bound):"");
    });
    const ext=self&&this.results.get(id(self.b)+"::"+fn.name);
    const result=ext?returnType(this,p,ext):self&&fn.result.join("")==="Self"?"this":text(op.result);
    return memberName(fn.name)+types(generics)+"("+named.join(", ")+"): "+result+";";
  }
  projectBound(b:RecordBinding){
    const part=this.section(b.owner);
    const {row}=decl(b),{params,items}=boundOperations(b,this.inputs.shapes);
    for(const op of items){
      const record=optionalRecord(op.result,this.roots);
      if(!record)continue;
      this.roots.set(id(record.b),record.b);
      this.inputs.shapes.set(id(record.b),record);
    }
    const rs=row.slice(0,row.indexOf("{")+1).join(" ")+items.map(v=>v.fn.signature).join("\n")+"}";
    this.selfTypes.add(id(b));
    const ts=["export interface "+b.name+types([...params.map(region),"Self"])+" {",
      ...items.map(v=>indent(this.operation(part,v))),"}"].join("\n");
    part.add(b,rs,ts);
  }
  projectInput(info:Input){
    const {b,params,fields,ops,base}=info,p=this.section(b.owner);
    const cls=this.classes.get(b.owner)?.get(b.name);
    if(cls){
      const schema=new RecordSchema(),root=schema.include(b);
      const code=new RecordFunctions(schema,b.owner,this.ctx.env);
      const table=new Map<string,Set<string>>();
      for(const [name,other] of cls.peers)table.set(name,new Set(other.methods.keys()));
      const checked=checkedMethods(code,root,table);
      const {ops:traits,original,methods}=scalarOperators(p,b,cls.methods,cls.width);
      const body=cls.emit(checked?.emitted,traits.ord);
      if(body){
        if(checked){
          for(const [name,item] of code.imports){
            if(item.scope||p.compat.has(name)&&(p.aliases.get(name)??name)!==item.id)throw SyntaxError("conflicting runtime import "+name);
            p.compat.add(name);
            if(name!==item.id)p.aliases.set(name,item.id);
          }
          for(const [key,fn] of checked.signatures){
            const arg=fn.params[0];
            if(fn.vis==="pub"&&fn.result.name==="Result"&&!fn.result.def&&fn.result.args[0]?.def===root&&
               fn.params.length===1&&!arg.borrow&&!arg.shared&&!arg.iterator&&!arg.type.def&&scalar(arg.type.name))
              this.checkedConstructors.set(id(b)+"::"+key,ty(arg.type.name));
          }
          for(const [def,item] of checked.errors)p.add(def,item.source,item.ts);
        }
        for(const name of body.imports)p.compat.add(name);
        this.operators.set(id(b),traits);
        if(methods.length){
          body.rs+="\n"+original.join("\n");
          body.ts=body.ts.slice(0,-1)+methods.join("\n")+"\n}";
        }
        for(const [name,{instance,fn,type,params}] of body.methods){
          if(!instance||fn.generics.length||ops.has(name)||fn.predicates.length||
             params.some(n=>!scalar(n)&&!cls.peers.has(n))||!scalar(type)&&!cls.peers.has(type))continue;
          const from=(s:string)=>resolve(b.owner,[s],new Map());
          ops.set(name,{fn,params:params.map(from),result:from(type),bounds:new Map()});
        }
        p.add(b,body.rs,body.ts);
        return;
      }
    }
    const {row}=decl(b),{end}=formals(b);
    const text=(t:Type)=>this.text(p,t);
    const generics=params.map(region);
    const parent=info.wrapped??(base&&{...base,args:[...base.args,ty(b.name,generics.map(k=>ty(k)),b)]});
    if(info.transparent&&parent){
      p.add(b,row.join(" "),"export type "+b.name+types(generics)+" = "+text(parent)+";");
      return;
    }
    const parents=parent?" extends "+text(parent):"";
    if(info.inherited)generics.push("Self");
    const declaration=base||info.fieldsOnly?"interface":"declare abstract class";
    const access=base||info.fieldsOnly?"":"public ";
    const lines=["export "+declaration+" "+b.name+types(generics)+parents+" {"];
    const rs=[row.slice(0,end+1).join(" ")],methods:string[]=[];
    for(const [key,f] of fields){
      rs.push(f.row.join(" ")+",");
      if(f.boxedSlice){lines.push(indent(access+key+": "+text(f.type)+"[];"));continue;}
      let members="";
      const nested=f.type.binding;
      if(nested?.kind==="enum"&&nested.owner===b.owner&&f.type.args.length&&!this.roots.has(id(nested))){
        const args=formals(nested).params,ops=new Map([...operations(nested,bind(args))].filter(([,op])=>
          op.fn.receiver==="shared"&&!op.fn.generics.length&&
            (!op.fn.params.length&&scalar(op.result.name)||op.params.length===1&&op.params[0].name==="usize"&&
             !!op.result.binding&&this.roots.has(id(op.result.binding))&&copied(op.result.binding))));
        if(ops.size||indexedCases(nested)){
          const input={b:nested,params:args,fields:new Map(),inherited:false,ops};
          this.fieldInputs.set(id(nested),input);
          if(!ops.size||[...ops.values()].some(op=>op.params.length))fieldEnum(this,p,nested,ops);
          else members=" & { "+[...ops.values()].map(op=>{
            methods.push(op.fn.signature);
            return this.operation(p,op);
          }).join(" ")+" }";
        }
      }
      lines.push(indent(access+key+": "+text(f.type)+members+";"));
    }
    rs.push("}");
    // Multiple Into<T> methods may share an identical set of conversions.
    // The private alias is instantiated only with the checked local target.
    const conversions=[...ops.values()].filter(op=>op.into);
    const first=conversions[0],target=first?.target;
    const shared=!p.privateInto&&target&&target.owner.id===b.owner.id&&conversions.length>1&&
      first.into!.at(-1)?.binding&&id(first.into!.at(-1)!.binding!)===id(target)&&first.into!.every(t=>t.name!=="T")&&
      !params.some(r=>r[0]==="Into")&&!p.imports.has("Into")&&
      conversions.every(op=>op.target&&id(op.target)===id(target)&&op.into!.length===first.into!.length&&
        op.into!.every((t,i)=>equal(t,first.into![i]))&&op.fn.generics[0][0]!=="Into");
    if(shared)p.privateInto=true;
    if(shared)lines.unshift("type Into<T> = "+first.into!.slice(0,-1).map(text).concat("T").join(" | ")+";");
    const extra=externalResults(this,info);
    if(extra)lines.unshift("type where<T, U> = { "+extra.field+": T & U };");
    for(const op of ops.values()){
      if(op.result.name==="Option"&&op.result.args[0]?.name==="(,)"){
        if(!extra)throw SyntaxError("missing indexed search constraint");
        uniqueField(this,p,info,op,extra.variable);
        continue;
      }
      rs.push(op.fn.signature);
      const ext=this.results.get(id(info.b)+"::"+op.fn.name);
      if(ext)rs.push(ext.access.fn.signature);
      lines.push(indent(access+this.operation(p,op,info,extra?.variable,shared?target:undefined)));
    }
    lines.push("}");
    p.add(b,[...methods,...rs].join("\n"),lines.join("\n"));
  }
  projectTrait(){
    const p=this.base,{b,params,bounds,methods}=this.api;
    const text=(t:Type)=>this.text(p,t);
    const lines=["export abstract class "+b.name+genericText(params,bounds,text,this.selfTypes)+" {"];
    for(const sig of methods.values()){
      const f=sig.fn;
      // TypeScript has no abstract static methods. Check every factory
      // signature against the source trait at the implementation site.
      if(!f.receiver)continue;
      const header=memberName(f.name)+"("+["this: this",argumentsText(sig,text)].filter(Boolean).join(", ")+"): "+text(sig.result);
      lines.push(indent(f.body?header+" "+boolBody(f):"abstract "+header+";"));
    }
    lines.push("}");
    const {row}=decl(b);
    const rs=[...row.slice(0,row.indexOf("{")+1),...[...methods.values()].filter(x=>x.fn.receiver).flatMap(x=>x.fn.decl.row),"}"];
    p.add(b,rs.join(" "),lines.join("\n"));
  }
  publish(){
    const plan=[...this.sections.values()].flatMap(p=>p.shared?[p,p.shared]:[p]).map(p=>({p,...p.output()}));
    for(const {p,source,ts} of plan)checkSimilarity(p.spec,source,ts);
    for(const {p,ts} of plan)this.ctx.provide(p.scope,p.key,ts,p.spec,p===this.base&&this.directory());
  }
}
