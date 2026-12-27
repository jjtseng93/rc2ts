// Project the concrete types and const functions reached by a table of
// immutable statics. Keep them in the provider's Rust scope: the caller can
// rename an imported item without changing references inside its definition.
import {InputContracts} from "./input-contracts";
import {parameters} from "./input-shapes";
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {indent,type Imports} from "./record-code";
import {memberName,structure,typeName,variants,type Field,type Variant} from "./record-fields";
import type {Declaration,RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {projectionUses} from "./record-projection";
import {metadata,shape} from "./record-repetitions";
import {recordInitializer} from "./record-syntax";
import {ty} from "./receiver-types";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {unitEnum} from "./unit-enum";


type Body=(row:Row,expected:Row)=>string;
type Method={used:boolean;name:string;public:boolean;receiver:boolean;params:Row[];code:string;body:Row};
type Local={order:number;source:Row;code:string};
const equal=(a:Row,b:Row)=>a.join(" ")===b.join(" ");
export const staticText=(row:Row)=>row.join(" ")==="& ' static str";
export function innerOption(row:Row){
  if(row[0]==="Option"&&row[1]==="<"&&row.at(-1)===">")return row.slice(2,-1);
}

export class StaticProvider {
  freezes=false;
  readonly fields:Map<string,Field>;
  readonly defaults=new Set<string>();
  readonly required:Row=[];
  readonly used=new Set<string>();
  private native=new Set<string>();
  private extern=new Map<string,RecordBinding>();
  private selected=new Map<string,Local>();
  private methods=new Map<string,{d:Declaration;entries:Method[]}>();
  private enums=new Map<string,Map<string,Variant>>();
  private active=new Set<string>();

  constructor(readonly index:RecordIndex,readonly owner:RecordScope,readonly name:string,
              readonly compat:string,private aliases:ReadonlyMap<string,string>){
    this.fields=this.record(name);
    const params:Row=[],lines:Row=[];
    for(const f of this.fields.values()){
      const field="readonly "+f.name+": "+this.type(f.type);
      if(f.initial){
        const value=f.initial[0];
        if(f.initial.length!==1)throw SyntaxError("unsupported computed field default");
        if(innerOption(f.type)&&value==="None"&&owner.prelude(value))this.native.add(value);
        else if(f.type.join(" ")!=="bool"||value!=="true"&&value!=="false")
          throw SyntaxError("unexpected record field default");
        this.defaults.add(f.name);
        lines.push(field+" = "+value+";");
      }else{
        if(lines.length)throw SyntaxError("positional field after optional field");
        params.push(field);
        this.required.push(f.name);
      }
    }
    if(!params.length||!lines.length)throw SyntaxError("expected explicit fields and default fields");
    // Each generated call has already checked the keys against the declared
    // default fields. Freeze the completed record and each owned child at
    // construction, while callers may still change their own vector.
    if(this.fields.has("Object"))throw SyntaxError("shadowed static initializer");
    let opts="opts";
    while(this.fields.has(opts))opts+="_";
    params.push(opts+"?: Partial<"+name+">");
    const body=["Object.assign(this, "+opts+");","Object.freeze(this);"];
    const init="constructor("+params.join(", ")+") {\n"+indent(body.join("\n"))+"\n}";
    this.add(name,this.item(name).row,"export class "+name+" {\n"+indent([init,...lines].join("\n"))+"\n}");
    this.used.add(name);
  }

  private item(name:string){
    const d=this.owner.source().items.get(typeName(name)),b=this.owner.find([name]);
    if(!d||d.vis!=="pub"||!metadata(d.attrs)||b?.owner!==this.owner||b.name!==name)
      throw SyntaxError("missing public provider item "+name);
    for(const attr of d.attrs)if(attr[0]==="derive"){
      for(const path of parts(attr.slice(2,-1))){
        if(path.length===1&&["Clone","Copy","Debug","PartialEq","Eq","Ord","PartialOrd","Hash"].includes(path[0])&&
           (!this.owner.prelude(path[0])||this.owner.macro(path)))throw SyntaxError("shadowed builtin derive");
      }
    }
    return d;
  }
  private record(name:string){
    const fields=structure(this.item(name));
    if(!fields||!fields.size)throw SyntaxError("expected a record "+name);
    for(const f of fields.values())if(f.vis!=="pub"||typeName(f.name)!==f.name||f.name==="constructor")
      throw SyntaxError("unsupported record field "+f.name);
    return fields;
  }
  private add(key:string,row:Row,code:string,source=row){
    const tokens=this.owner.source().tokens;
    const order=tokens.findIndex((t,i)=>row[0]===t&&row.every((v,k)=>tokens[i+k]===v));
    if(order<0||this.selected.has(key))throw SyntaxError("unverified projection "+key);
    this.selected.set(key,{order,source,code});
  }
  private binding(name:string){
    const b=this.owner.find([typeName(name)]);
    if(!b||!b.owner.local||b.name!==name||!["enum","struct"].includes(b.kind))
      throw SyntaxError("unknown field type "+name);
    return b;
  }
  private type(row:Row):string{
    if(staticText(row)&&this.owner.primitive("str")){
      this.native.add("str");
      return "str<'static'>";
    }
    const inner=innerOption(row);
    if(inner&&this.owner.prelude("Option")){
      this.native.add("Option");
      return "Option<"+this.type(inner)+">";
    }
    if(row[0]==="("&&groupEnd(row,0)===row.length){
      const tuple=parts(row.slice(1,-1));
      if(tuple.length<2)throw SyntaxError("expected a tuple");
      return "readonly ["+tuple.map(t=>this.type(t)).join(", ")+"]";
    }
    if(row.length!==1)throw SyntaxError("unsupported projected type "+row.join(" "));
    const name=typeName(row[0]);
    if(["bool","usize"].includes(name)&&this.owner.primitive(name)){
      this.native.add(name);
      return name;
    }
    const b=this.binding(name);
    if(b.owner!==this.owner)this.extern.set(name,b);
    else if(!this.selected.has(name)){
      if(this.active.has(name))throw SyntaxError("recursive static layout");
      this.active.add(name);
      const d=this.item(name);
      if(b.kind==="enum"){
        if(d.row[d.start+2]!=="{")throw SyntaxError("unsupported enum parameters");
        const entries=variants(d.row.slice(d.start+3,-1));
        this.enums.set(name,entries);
        const cases=[...entries.values()];
        if(cases.every(v=>!v.tuple&&!v.fields))
          this.add(name,d.row,unitEnum(name,cases.map(v=>({name:typeName(v.name),docs:[]}))));
        else{
          const arms=cases.map(v=>{
            if(!v.tuple?.length)throw SyntaxError("expected a tuple variant");
            const fields=v.tuple.map(t=>this.type(t));
            const value=fields.length===1?fields[0]:"readonly ["+fields.join(", ")+"]";
            return "| { "+typeName(v.name)+": "+value+" }";
          });
          this.add(name,d.row,"export type "+name+" = Readonly<\n"+indent(arms.join("\n"))+"\n>;");
        }
      }else{
        const fields=[...this.record(name).values()].map(f=>{
          if(f.initial)throw SyntaxError("nested defaulted records");
          return "readonly "+f.name+": "+this.type(f.type)+",";
        });
        this.add(name,d.row,"export interface "+name+" {\n"+indent(fields.join("\n"))+"\n}");
      }
      this.active.delete(name);
    }
    return name;
  }

  vector(alias:string){
    const d=this.item(alias);
    if(!this.owner.prelude("Vec")||!shape(d.row,"pub type @name=Vec<&'static @type>;",{name:alias,type:this.name}))
      throw SyntaxError("expected a vector of static references");
    this.add(alias,d.row,"export type "+alias+" = "+this.name+"[];");
    this.used.add(alias);
  }
  // Enum constants must resolve to the same defining type as the field.
  // Qualified paths and aliases are verified in the caller before this step.
  variant(expected:Row,b:NonNullable<ReturnType<RecordScope["variant"]>>){
    const name=expected[0];
    if(expected.length!==1||b.name!==name||this.binding(name).owner!==b.owner)
      throw SyntaxError("unexpected enum variant");
    const decl=b.owner.source().items.get(name);
    if(!decl||decl.row[decl.start+2]!=="{"||decl.vis!=="pub"||b.owner===this.owner&&!metadata(decl.attrs))throw SyntaxError("invalid unit enum "+name);
    const choices=this.enums.get(name)??variants(decl.row.slice(decl.start+3,-1)),v=choices.get(b.variant);
    if(!v||v.fields||v.tuple)throw SyntaxError("expected a unit variant");
    this.used.add(name);
    return (this.aliases.get(name)??name)+"."+typeName(v.name);
  }
  symbol(expected:Row){
    return expected.length===1&&!!this.extern.get(expected[0])?.symbolType;
  }


  private expression(expr:Row,expected:Row,locals:Map<string,Row>,receiver?:string,nested=false):string{
    const name=expected[0];
    if(expr.length===1){
      const key=expr[0],actual=locals.get(key);
      if(actual&&equal(actual,expected))return key;
      if(expected.length===1&&name==="bool"&&(key==="true"||key==="false"))return key;
    }
    if(expected.length!==1||this.binding(name).owner!==this.owner||locals.has(name))
      throw SyntaxError("unexpected constructor argument");
    const read:Body=(r,t)=>this.expression(r,t,locals,receiver,true);
    if(expr[0]===name&&expr[1]==="::"&&expr[3]==="("&&groupEnd(expr,3)===expr.length){
      const member=memberName(expr[2]),args=parts(expr.slice(4,-1),true);
      const variant=this.enums.get(name)?.get(member);
      if(variant?.tuple){
        const values=this.arguments(args,variant.tuple,read);
        const value=values.length===1?values[0]:"Object.freeze(["+values.join(", ")+"] as const)";
        return "Object.freeze({ "+member+": "+value+" })";
      }
      if(receiver||nested)throw SyntaxError("nested inherent call");
      const call=this.method(name,member,false);
      return name+"."+member+"("+this.arguments(args,call.params,read).join(", ")+")";
    }
    if((expr[0]===name||expr[0]==="Self"&&name===receiver)&&expr[1]==="{"&&groupEnd(expr,1)===expr.length){
      const fields=this.record(name),data=recordInitializer(expr.slice(2,-1),fields.keys());
      const entries:Row=[];
      // Only a by-value self with plain fields can be spread before updates.
      if(data.base){
        if(name!==receiver||!locals.has("self")||!equal(data.base,["self"])||data.fields.some(f=>f.value.length!==1))
          throw SyntaxError("unsupported record update");
        // The Rust fields are known. A dynamic spread loses their shape in
        // Bun AOT once a record contains frozen values.
        for(const key of data.remaining)entries.push(key+": self."+key);
      }
      for(const f of data.fields){
        const code=read(f.value,fields.get(f.key)!.type);
        entries.push(f.shorthand?code:f.key+": "+code);
      }
      const literal="{ "+entries.join(", ")+" }";
      return nested?"Object.freeze("+literal+")":"("+literal+")";
    }
    throw SyntaxError("unsupported static constructor expression");
  }
  private arguments(args:Row[],params:Row[],read:Body){
    if(params.length!==args.length)throw SyntaxError("wrong constructor arity");
    return args.map((arg,n)=>read(arg,params[n]));
  }
  private fn(row:Row,start:number,receiver?:string){
    const h=functionHeader(row,start+1);
    if(row[start]!=="const"||!h||h.generics.length||h.predicates.length||row[h.body]!=="{"||
       h.result.length!==1||receiver&&h.result[0]!=="Self")
      throw SyntaxError("expected a const factory");
    const end=groupEnd(row,h.body),result=receiver??this.type(h.result),locals=new Map<string,Row>();
    const takesSelf=!!receiver&&h.params[0]?.join(" ")==="self";
    const args=h.params.map((arg,i)=>{
      if(!i&&takesSelf){
        locals.set("self",[result]);
        return "self: "+result;
      }
      const p=parameter(arg);
      if(!p||p.mutable||locals.has(p.name)||p.name===result||p.name==="self"||p.name==="Object")throw SyntaxError("invalid constructor parameter");
      locals.set(typeName(p.name),p.type);
      return p.name+": "+this.type(p.type);
    });
    const expression=this.expression(row.slice(h.body+1,end-1),[result],locals,receiver);
    const name=memberName(h.name),head=name+": ("+args.join(", ")+"): "+result+" => ";
    return {name,end,receiver:takesSelf,params:[...locals.values()],args,result,expression,code:head+expression};
  }
  private method(name:string,member:string,receiver:boolean){
    if(this.binding(name).owner!==this.owner||this.enums.has(name))throw SyntaxError("expected local inherent method");
    let methods=this.methods.get(name);
    if(!methods){
      const defs=this.owner.source().implementations.filter(d=>d.row[1]===name&&d.row[2]==="{");
      if(defs.length!==1||defs[0].attrs.length)throw SyntaxError("ambiguous static implementation");
      const d=defs[0],entries:Method[]=[];
      for(let i=3;i<d.row.length-1;){
        const pub=d.row[i]==="pub",fn=this.fn(d.row,i+Number(pub),name);
        if(entries.some(m=>m.name===fn.name))throw SyntaxError("duplicate method");
        entries.push({...fn,public:pub,body:d.row.slice(i,fn.end),used:false});
        i=fn.end;
      }
      methods={d,entries};
      this.methods.set(name,methods);
    }
    const m=methods.entries.find(m=>m.name===member);
    if(!m||m.receiver!==receiver||receiver&&!m.public)throw SyntaxError("unresolved constructor or private method");
    m.used=true;
    return m;
  }
  call(name:string,args:Row[],result:Row,update:string|undefined,read:Body){
    const d=this.item(name),fn=this.fn(d.row,d.start);
    if(fn.end!==d.row.length||fn.name!==name||!equal(functionHeader(d.row,d.start+1)!.result,result))
      throw SyntaxError("wrong factory result");
    if(!this.selected.has(name)){
      const code="export const "+name+" = ("+fn.args.join(", ")+"): "+fn.result+" =>\n"+indent(fn.expression)+";";
      this.add(name,d.row,code);
    }
    this.used.add(name);
    const call=name+"("+this.arguments(args,fn.params,read).join(", ")+")";
    // A by-value update consumes the factory result before its final
    // value is borrowed as a static. Keep the intermediate unshared.
    if(result.length!==1||this.owner.find(result)?.kind!=="struct")throw SyntaxError("expected a record factory");
    this.freezes=true;
    if(!update)return "$freeze("+call+")";
    const m=this.method(result[0],memberName(update),true);
    if(m.params.length!==1)throw SyntaxError("expected a by-value setter");
    this.used.add(result[0]);
    return "$freeze("+result[0]+"."+update+"("+call+"))";
  }

  publish(suffix="statics",reexport=false){
    for(const [name,{d,entries}] of this.methods){
      const used=entries.filter(m=>m.used);
      const source=["impl",name,"{",...used.flatMap(m=>m.body),"}"];
      const code="export const "+name+" = {\n"+indent(used.map(m=>m.code+",").join("\n"))+"\n};";
      this.add(name+"::impl",d.row,code,source);
    }
    for(const reserved of ["Partial","Object","Readonly"])if(this.selected.has(reserved)||this.extern.has(reserved))
      throw SyntaxError("shadowed constructor name "+reserved);
    const imports:Imports=new Map(),contracts=new InputContracts(this.index);
    for(const [id,b] of this.extern)imports.set(id,{id,scope:b.owner,value:this.used.has(id)});
    const {lines,order}=projectionUses(this.owner,imports);
    if(order.length!==imports.size||new Set(order).size!==order.length)throw SyntaxError("unverified type import");
    const head:Row=[],outside=new Map<string,string>();
    for(const name of order){
      const b=this.extern.get(name)!;
      if(b.symbolType&&name==="Symbol"){
        this.native.add(name);
        continue;
      }
      let spec:string;
      if(b.kind==="enum"){
        // typeImport validates an ordinal declaration against either its
        // full translation or a separately checked numeric enum projection.
        spec=this.index.typeImport(this.owner,[name]);
        if(spec!==b.owner.id+"::"+name&&!spec.startsWith("enum:"))throw SyntaxError("expected a numeric enum");
        outside.set(name,spec);
      }else{
        // An opaque type is sufficient only for an absent optional field.
        // No field read, method call or value construction is accepted.
        if(this.used.has(name))throw SyntaxError("opaque field value");
        contracts.observe(ty(name,[],b),parameters([]));
        spec=this.index.contractExport([...b.owner.id.split("::"),name],b);
      }
      head.push("import type { "+name+" } from "+JSON.stringify(spec)+";");
      if(reexport&&outside.has(name)&&this.used.has(name))
        head.push("export { "+name+" } from "+JSON.stringify(spec)+";");
    }
    if(this.native.size)head.push("import { "+[...this.native].join(", ")+" } from "+JSON.stringify(this.compat)+";");
    const selected=[...this.selected.values()].sort((a,b)=>a.order-b.order);
    const raw=[...lines,...selected.map(r=>r.source.join(" "))].join("\n");
    const ts=[...head,"",selected.map(r=>r.code).join("\n\n"),""].join("\n");
    // All types here are part of this same static record's dependency
    // closure. Check exactly those imported paths and used declarations.
    const key=this.name+"."+suffix;
    checkSimilarity(this.owner.id+"::"+key,raw,ts);
    contracts.publish();
    return {spec:this.index.provide(this.owner,key,ts),outside};
  }
}
