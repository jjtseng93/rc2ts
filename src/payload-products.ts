// Project a From implementation which delegates to a typed record factory.
// Follow the actual constructor bodies, including defaults and constants.
import {attributes,recordDeclarations,type RecordBinding,type RecordScope} from "./record-index";
import {groupEnd,itemEnd} from "./rust";
import {visibility} from "./use";
import {parts,parametersAt,type Row} from "./item-syntax";
import {decl,equal,formals,members,method,scalar,ty,type Type,type Method} from "./receiver-types";
import {metadataAttribute} from "./item-attributes";
import {structure,typeName} from "./record-fields";
import {recordInitializer} from "./record-syntax";
import {id,implementations} from "./receiver-inputs";
import {indent} from "./record-code";
import {projectionUses} from "./record-projection";
import {typedIntegerText} from "./package-constants";
import {arrayVector} from "./payload-vectors";
import {forwarding,vectorFactories,vectorPrefix} from "./payload-forward";
import {flagsObject,flagSetters} from "./payload-flags";
import type {Factories,Model} from "./receiver-factory";

type Product=Model&{source:Row;headers:Row;methods:Map<string,string>;selected:Map<Row,Map<string,string|undefined>>};
// Keep one source block per actual impl, in declaration order, even when a
// nested constructor is discovered before its enclosing factory.
function include(p:Product,row:Row,item:Row,key?:string){
  const kept=p.selected.get(row)??new Map<string,string|undefined>();
  kept.set(item.join(" "),key);
  p.selected.set(row,kept);
}
function source(p:Product){
  const lines=[...p.source],methods:Row=[];
  for(const {row,open} of implementations(p.b)){
    const items=p.selected.get(row);
    if(!items)continue;
    const body=[...members(row,open)].map(d=>d.row.join(" ")).filter(item=>items.has(item));
    if(body.length!==items.size)throw SyntaxError("ambiguous factory declaration");
    for(const statement of body){
      const name=items.get(statement);
      if(name)methods.push(p.methods.get(name)!);
    }
    lines.push(row.slice(0,open+1).join(" ")+" "+body.join("\n")+" }");
  }
  if(lines.length!==p.source.length+p.selected.size)throw SyntaxError("missing factory declaration");
  if(methods.length!==p.methods.size||methods.some(m=>!m))throw SyntaxError("missing factory body");
  return {rs:lines.join("\n"),methods};
}
const concrete=(b:RecordBinding)=>ty(b.name,[],b);

// A re-exported tuple struct in an inline module can supply derived Default
// without giving its callers access to the private scalar field.
function inlineDefault(scope:RecordScope,b:RecordBinding){
  if(b.kind!=="struct"||b.owner.file!==scope.file||b.owner.local||!scope.prelude("Default"))return;
  const tokens=scope.source().tokens;
  for(let i=0;i<tokens.length;){
    const at=visibility(tokens,attributes(tokens,i).end).end,end=itemEnd(tokens,at);
    if(end<=i)throw SyntaxError("invalid module declaration");
    if(tokens[at]==="mod"&&tokens[at+2]==="{"&&b.owner.id===scope.id+"::"+tokens[at+1]&&
       scope.find([tokens[at+1],b.name])?.owner===b.owner){
      const local=recordDeclarations(tokens.slice(at+3,end-1)),d=local.items.get(b.name);
      const {lines}=projectionUses(scope,new Map([[b.name,{id:b.name,value:true}]]),
        u=>u.vis==="pub"&&scope.find(u.path)?.owner===b.owner);
      if(lines.length!==1||local.items.has("Default")||local.uses.some(r=>r.includes("Default")))return;
      if(!d||d.vis!=="pub"||d.row[d.start]!=="struct"||d.row[d.start+2]!=="("||d.row.length!==d.start+6||
         d.attrs.some(a=>a[0]!=="derive"&&!metadataAttribute(a))||
         !d.attrs.some(a=>a[0]==="derive"&&parts(a.slice(2,-1)).some(p=>p.join("")==="Default")))return;
      const field=d.row[d.start+3];
      if(!scope.primitive(field)||!scalar(field)||local.items.has(field)||local.uses.some(r=>r.includes(field)))return;
      const value=field==="bool"?"false":field.endsWith("64")?"0n":"0";
      const rs=lines[0]+"\n"+tokens.slice(at,at+3).join(" ")+" "+d.row.join(" ")+(b.flags?" "+b.flags.source:"")+" }";
      return {field,rs,ts:flagsObject(b,field,value)};
    }
    i=end;
  }
}

class Products{
  readonly scope:RecordScope;
  readonly products=new Map<string,Product>();
  readonly defaults=new Map<string,string>();
  constructor(readonly family:Factories){
    this.scope=family.graph.api.b.owner;
  }
  field(row:Row,product:Product):Type{
    const [name]=row,g=parametersAt(row,1),base=this.family.graph.base;
    if(g.end!==row.length)throw SyntaxError("unsupported converted field "+name);
    if(!g.params.length&&scalar(name)&&this.scope.primitive(name))return ty(name);
    if(name==="Option"&&this.scope.prelude(name)&&g.params.length===1)
      return ty(name,[this.field(g.params[0],product)]);
    const b=this.scope.find([name]);
    if(!b||b.name!==typeName(name))throw SyntaxError("unknown factory dependency "+name);
    if(arrayVector(b)){
      const size=g.params[1]?.[0],limit=size&&typedIntegerText(size,"u32");
      if(g.params.length!==2||g.params[1].length!==1||!limit)throw SyntaxError("invalid vector capacity");
      base.compat.add("ArrayVec");
      return ty("ArrayVec",[this.field(g.params[0],product),ty(limit)]);
    }
    if(g.params.length||b.kind!=="struct"&&b.kind!=="enum")throw SyntaxError("invalid converted type "+name);
    if(!this.family.graph.roots.has(id(b))&&!this.defaults.has(id(b))){
      const value=inlineDefault(this.scope,b);
      if(value){
        base.compat.add(value.field);
        this.defaults.set(id(b),value.field);
        if(b.flags)this.family.graph.constants.set(id(b),b.flags.members);
        product.source.unshift(value.rs);
        product.headers.push(value.ts);
      }else this.product(b);
    }
    return concrete(b);
  }
  text(t:Type):string{
    if(t.binding&&this.defaults.has(id(t.binding)))return t.name;
    if(!t.binding&&t.name==="ArrayVec")return "ArrayVec<"+this.text(t.args[0])+", "+t.args[1].name+">";
    return this.family.graph.text(this.family.graph.base,t);
  }
  product(b:RecordBinding){
    const cached=this.products.get(id(b));
    if(cached)return cached;
    if(b.owner!==this.scope||b.kind!=="struct"||formals(b).params.length)throw SyntaxError("unsupported conversion record "+b.name);
    const d=decl(b),fields=structure(d);
    if(!fields?.size||d.vis!=="pub"||d.attrs.some(a=>a[0]!=="derive"&&!metadataAttribute(a)))
      throw SyntaxError("expected a public conversion record "+b.name);
    const p:Product={b,fields:new Map(),constructors:new Map(),source:[d.row.join(" ")],headers:[],methods:new Map(),selected:new Map()};
    this.products.set(id(b),p);
    this.family.graph.roots.set(id(b),b);
    for(const [key,f] of fields){
      if(f.vis!=="pub"||f.initial)throw SyntaxError("unavailable conversion field "+key);
      p.fields.set(key,this.field(f.type,p));
    }
    p.setters=flagSetters(p,(row,item)=>include(p,row,item),this.defaults,this.family.graph.base.compat);
    return p;
  }
  expression(p:Product,locals:Map<string,Type>,row:Row,want:Type):string{
    const [name,op,key]=row;
    if(name==="Some"&&op==="("&&row.length===4&&row[3]===")"&&this.scope.prelude("Some")&&
       !want.binding&&want.name==="Option"&&locals.has(key)&&equal(want.args[0],locals.get(key)!)){
      this.family.graph.base.compat.add("Some");
      return "Some("+key+")";
    }
    if(locals.has(name)){
      if(row.length===5&&row.slice(1).join("")===".into()"&&want.binding&&this.scope.prelude("Into")){
        const target=this.family.models.get(id(want.binding))?.constructors.get("from");
        if(target?.params.length===1&&equal(target.params[0],locals.get(name)!)&&equal(want,target.result))
          return this.text(want)+".from("+name+")";
      }
      if(row.length===1&&equal(want,locals.get(name)!))return name;
      throw SyntaxError("invalid conversion operand "+name);
    }
    if(row.length===1){
      if(["false","true"].includes(name)&&equal(want,ty("bool")))return name;
      if(name==="None"&&!want.binding&&want.name==="Option"&&this.scope.prelude("None")){
        this.family.graph.base.compat.add("None");
        return "None";
      }
    }
    if(name==="Default"&&row.join("")==="Default::default()"&&this.scope.prelude(name)&&
       !want.binding&&want.name==="ArrayVec")return "new "+this.text(want)+"("+want.args[1].name+")";
    const b=name==="Self"?p.b:this.scope.find([name]);
    if(!b||!equal(want,concrete(b)))throw SyntaxError("unknown or mistyped factory value "+name);
    if(op==="{"&&id(b)===id(p.b)&&groupEnd(row,1)===row.length){
      const {fields,base}=recordInitializer(row.slice(2,-1),p.fields.keys());
      if(base)throw SyntaxError("unexpected update in factory");
      const args=fields.map(f=>{
        const value=this.expression(p,locals,f.value,p.fields.get(f.key)!);
        return f.shorthand?value:f.key+": "+value;
      });
      for(const fn of p.setters?.values()??[])args.push(fn.body);
      return "{ "+args.join(", ")+" }";
    }
    if(op!=="::")throw SyntaxError("expected static factory");
    if(row.length===3){
      const cls=this.family.graph.classes.get(b.owner)?.get(b.name);
      if(!cls?.items.some(item=>item.code&&item.d.row[item.d.start+1]===key))
        throw SyntaxError("unknown constructor constant "+key);
      return this.text(want)+"."+key;
    }
    if(row[3]!=="("||groupEnd(row,3)!==row.length)throw SyntaxError("invalid conversion call");
    if(this.defaults.has(id(b))&&key==="default"&&row.length===5)return b.name+".default()";
    const target=this.products.get(id(b)),args=parts(row.slice(4,-1),true);
    const ctor=target&&key!=="from"?this.method(target,key):this.family.models.get(id(b))?.constructors.get(key);
    if(!ctor||!equal(ctor.result,want))throw SyntaxError("unverified static constructor "+key);
    if(args.length!==ctor.params.length)throw SyntaxError("incorrect factory arity");
    return b.name+"."+key+"("+args.map((a,i)=>this.expression(p,locals,a,ctor.params[i])).join(", ")+")";
  }
  method(p:Product,key:string){
    const old=p.constructors.get(key);
    if(old)return old;
    let selected:Method|undefined,owner:Row|undefined;
    for(const {row,open,trait} of implementations(p.b)){
      const from=key==="from";
      if(from?trait.length!==4||trait[0]!=="From"||trait[1]!=="<"||trait[3]!==">":trait.length)continue;
      for(const d of members(row,open)){
        if(d.row[d.start]!=="fn"||d.row[d.start+1]!==key)continue;
        const fn=method(d);
        if(!fn?.body||fn.receiver||fn.generics.length||fn.predicates.length||
           d.attrs.some(a=>!metadataAttribute(a))||![p.b.name,"Self"].includes(fn.result.join("")))
          throw SyntaxError("invalid factory signature "+key);
        if(from){
          if(fn.params.length!==1||fn.params[0].type.join("")!==trait[2]||d.vis||
             !this.scope.prelude("From"))throw SyntaxError("unverified conversion "+key);
          if(fn.body[0]!=="Self"||fn.body[1]!=="::"||fn.body[2]===key)continue;
        }else if(d.vis!=="pub")continue;
        if(selected)throw SyntaxError("ambiguous conversion "+key);
        selected=fn;
        owner=row;
      }
    }
    if(!selected||!owner||p.methods.has(key))throw SyntaxError("missing or recursive constructor "+key);
    const locals=new Map<string,Type>();
    for(const arg of selected.params){
      const type=this.field(arg.type,p),name=typeName(arg.name);
      if(locals.has(name))throw SyntaxError("duplicate conversion argument");
      locals.set(name,type);
    }
    include(p,owner,selected.decl.row,key);
    p.methods.set(key,"");
    const args=[...locals].map(([k,t])=>k+": "+this.text(t));
    const result=concrete(p.b),params=[...locals.values()];
    const {lines,tail}=vectorPrefix(p,selected,locals,t=>this.text(t));
    lines.push("return "+this.expression(p,locals,tail,result)+";");
    p.methods.set(key,key+"("+args.join(", ")+"): "+p.b.name+" {\n"+lines.map(indent).join("\n")+"\n},");
    const ctor={params,result};
    p.constructors.set(key,ctor);
    return ctor;
  }
  // A consuming setter moves its argument directly into a single public
  // field. A static method avoids duplicating functions on each literal.
  setters(p:Product){
    for(const {row,open,trait} of implementations(p.b)){
      if(trait.length===4&&trait[0]==="From"&&trait[1]==="<"&&trait[3]===">"&&!p.methods.has("from")){
        const input=this.scope.find([trait[2]]);
        if(!input||!this.defaults.has(id(input))||!this.scope.prelude("From"))continue;
        const funcs=[...members(row,open)],fn=funcs.length===1?method(funcs[0]):undefined;
        if(!fn||fn.name!=="from"||fn.decl.vis||fn.decl.attrs.some(a=>!metadataAttribute(a))||
           fn.receiver||fn.generics.length||fn.predicates.length||fn.result.join("")!=="Self"||
           fn.params.length!==1||fn.params[0].type.join("")!==input.name||fn.body?.[1]!=="{")continue;
        const arg=typeName(fn.params[0].name),init=fn.body;
        const base=[...p.selected].find(([,m])=>[...m.values()].includes("new"));
        if(!base||arg==="self"||arg===p.b.name)continue;
        const original=[...base[1]].find(([,k])=>k==="new")![0].split(" ");
        const start=original.indexOf("{");
        if(original.slice(0,start).join("")!=="pubfnnew()->Self"||original[start+1]!==p.b.name||
           init[0]!=="Self"||groupEnd(init,1)!==init.length)continue;
        const old=parts(original.slice(start+3,-2),true),next=parts(init.slice(2,-1),true);
        const key=next[0]?.[0],field=p.fields.get(key);
        if(!field||!equal(field,concrete(input))||next[0].join("")!==key+":"+arg||
           old[0].join("")!==key+":"+input.name+"::default()"||
           old.length!==next.length||old.slice(1).some((item,i)=>item.join(" ")!==next[i+1].join(" ")))continue;
        include(p,row,fn.decl.row,"from");
        p.methods.set("from","from("+arg+": "+input.name+"): "+p.b.name+" { const self = "+p.b.name+".new(); self."+key+" = "+arg+"; return self; },");
        p.constructors.set("from",{params:[field],result:concrete(p.b)});
      }
      if(trait.length)continue;
      for(const d of members(row,open)){
        if(d.vis!=="pub"||d.attrs.some(a=>!metadataAttribute(a))||!d.row.join(" ").includes("( mut self ,"))continue;
        const fn=method(d,false,false,true);
        if(!fn||fn.receiver!=="value"||fn.generics.length||fn.predicates.length||
           fn.params.length!==1||fn.result.join("")!=="Self"||fn.body?.length!==7)continue;
        const arg=typeName(fn.params[0].name),key=fn.body[2],field=p.fields.get(key);
        if(!field?.binding||fn.params[0].type.join("")!==field.name||fn.body.join(" ")!=="self . "+key+" = "+arg+" ; self")continue;
        if(p.methods.has(fn.name))throw SyntaxError("duplicate receiver method "+fn.name);
        include(p,row,d.row,fn.name);
        p.methods.set(fn.name,fn.name+"(self: "+p.b.name+", "+arg+": "+this.text(field)+") { self."+key+" = "+arg+"; return self; },");
      }
    }
  }
  publish(){
    for(const p of this.products.values()){
      forwarding(this.family,p,(row,item,key)=>include(p,row,item,key));
      vectorFactories(p,name=>this.method(p,name));
      this.setters(p);
      this.family.models.set(id(p.b),p);
      const lines=[...p.headers,"export interface "+p.b.name+" {"];
      for(const [key,t] of p.fields)lines.push("    "+key+": "+this.text(t)+";");
      for(const fn of p.setters?.values()??[])lines.push("    "+fn.decl);
      lines.push("}");
      const {rs,methods}=source(p);
      if(methods.length)lines.push("","export const "+p.b.name+" = {",...methods.map(indent),"};");
      this.family.graph.base.add(p.b,rs,lines.join("\n"));
    }
  }
}

export function projectConversions(family:Factories,targets:Iterable<RecordBinding>){
  const products=new Products(family),supported=new Set<string>();
  for(const b of targets){
    if(family.models.has(id(b)))continue;
    const delegate=[...implementations(b)].some(({row,trait,open})=>{
      if(trait[0]!=="From")return false;
      const [item]=members(row,open),body=item&&method(item)?.body;
      return body?.[0]==="Self"&&body[1]==="::"&&body[2]!=="from"&&body[3]==="(";
    });
    if(!delegate)continue;
    products.method(products.product(b),"from");
    supported.add(id(b));
  }
  products.publish();
  return supported;
}
