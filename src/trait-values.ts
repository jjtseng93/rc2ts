import type {GroupMethods} from "./trait-group-methods";
import {PairedOptions} from "./trait-paired";
import {KeyedOptions} from "./trait-keyed-options";
import {TupleHelper} from "./trait-tuple-helper";
import {ensure} from "./body-inputs";
import {mappedAdapters} from "./trait-mapping-contract";
import {DirectImports} from "./trait-direct";
import {CrateImports} from "./trait-crate-imports";
import {InputContracts} from "./input-contracts";
import {traitMethod} from "./trait-methods";
import {attributeComment,metadataAttribute} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {memberName,pathAt,typeName} from "./record-fields";
import {attributes,declaration,type RecordBinding,type RecordIndex} from "./record-index";
import {recordInitializer} from "./record-syntax";
import {groupEnd,itemEnd,identifierToken} from "./rust";
import {predicates} from "./symbol-methods";
import {associatedType,constantImplementation,sameAssociatedType,type AssociatedType,type Implementation} from "./trait-constants";
import {TraitProjections} from "./trait-projections";
import {globValueImports,type ValueImport} from "./trait-value-imports";
import {similarity} from "./similarity";
import type {Choice,Choices} from "./trait-variants";
import {readDirective,visibility,type Directives} from "./use";

const comment=(t:string)=>t.startsWith("//");
type Unit={name:string;docs:Row;exported:boolean;body?:Row};

// Select only complete modules composed of imports, unit structs and
// corresponding trait impls. Other items must use the normal item parser.
function units(tokens:Row,extra?:{constants:Row[];helpers:Row[]}){
  const directives:Directives={uses:[],modules:[]};
  const header:Row=[],values=new Map<string,Unit>();
  let docs:Row=[];
  for(let i=0;i<tokens.length;){
    if(comment(tokens[i])){docs.push(tokens[i++]);continue;}
    const attrs=attributes(tokens,i),start=visibility(tokens,attrs.end).end;
    if(!attrs.attrs.every(a=>metadataAttribute(a)))return;
    docs.push(...attrs.attrs.map(a=>attributeComment(["#","[",...a,"]"])));
    const kind=tokens[start];
    if(extra?.helpers.length&&kind!=="fn")return;
    if(kind==="use"&&start===attrs.end&&!values.size){
      const next=readDirective(tokens,start,directives);
      if(next<=i)return;
      header.push(...docs);docs=[];i=next;
    }else if(extra&&!attrs.attrs.length&&attrs.end===start&&kind==="const"&&!values.size){
      const end=itemEnd(tokens,start);
      extra.constants.push([...docs,...tokens.slice(start,end)]);
      docs=[];i=end;
    }else if(extra&&!attrs.attrs.length&&attrs.end===start&&kind==="fn"&&values.size){
      const end=itemEnd(tokens,start);
      if(end<=start)return;
      extra.helpers.push([...docs,...tokens.slice(start,end)]);
      docs=[];i=end;
    }else if(kind==="struct"&&tokens[start+2]===";"){
      const name=typeName(tokens[start+1]);
      if(values.has(name))throw SyntaxError("duplicate unit "+name);
      values.set(name,{name,exported:start>attrs.end,docs});
      docs=[];i=start+3;
    }else if(kind==="impl"&&tokens[start+2]==="for"&&tokens[start+4]==="{"){
      const entry=values.get(tokens[start+3]),end=itemEnd(tokens,start);
      if(!entry||entry.body||end<=start||tokens.slice(start+5,end).find(t=>!comment(t))!=="const")return;
      entry.docs.push(...docs);docs=[];
      entry.body=tokens.slice(start,end);
      i=end;
    }else return;
  }
  if(!values.size||[...values.values()].some(v=>!v.body)||!directives.uses.length||
     directives.uses.some(u=>u.vis||u.extern||u.selfImport))return;
  return {header,values,footer:docs,uses:directives.uses};
}

export class Values{
  constants=new Map<string,AssociatedType>();
  tupleHelper?:TupleHelper|KeyedOptions;
  paired?:PairedOptions;
  groupMethods?:GroupMethods;
  forwards=new Set<string>();
  bodyNotes=new Map<number,Row>();
  factories?:Map<string,string>;
  conversionImports?:{names:Row;ts:string};
  direct?:DirectImports;
  readonly imports=new Map<string,ValueImport>();
  readonly used=new Set<string>();
  readonly constructors=new Map<string,Map<string,string>>();
  readonly functions=new Map<string,string>();
  glob?:{alias:string;names:Set<string>;factories:Map<string,string>;path:Row;direct:Set<string>};
  option(){return this.ref("Option");}
  private ref(id:string){return this.glob?.names.has(id)?this.glob.alias+"."+id:id;}
  namedUnits=false;
  symbols?:Map<string,Map<string,string>>;
  symbol(path:Row,value:string){
    if(!this.symbols||path.length!==2)return JSON.stringify(value);
    const [id,key]=path.map(id=>typeName(id));
    const members=this.symbols.get(id)??new Map<string,string>();
    members.set(key,value);
    this.symbols.set(id,members);
    return this.ref(id)+"."+key;
  }
  readonly host=new Set<string>();
  readonly inputs:InputContracts;
  collection=false;
  optional=false;
  hooks=false;
  readonly diagnosticFunctions:Row=[];
  readonly diagnostics=new Map<string,string>();
  constructor(readonly graph:TraitProjections,readonly ctx:RecordIndex,readonly compact=false,readonly crate=new CrateImports([])){
    this.inputs=new InputContracts(ctx);
  }
  use(b:RecordBinding,value=false,alias=b.name){
    const link=this.graph.lookup(b);
    const name=typeName(alias),group=this.graph.groups.get(b.owner);
    const spec=group&&this.ctx.scope.id.split("::")[0]===b.owner.id.split("::")[0]?
      this.ctx.relative(b.owner,group.key):link.spec;
    const old=this.imports.get(name);
    if(old&&(b.owner!==old.owner||b.name!==old.id||spec!==old.spec))throw SyntaxError("conflicting associated import "+name);
    this.imports.set(name,{id:b.name,spec,owner:b.owner,value:!!old?.value||value});
    return this.ref(name);
  }
  type(t:AssociatedType):string{
    if(t.binding)return this.use(t.binding,false,t.name);
    if(t.name==="tuple"&&t.args.length===2)return "["+t.args.map(a=>this.type(a)).join(", ")+"]";
    if(t.name==="&[]")return "readonly "+this.type(t.args[0])+"[]";
    if(t.name==="bool")return "boolean";
    if(t.name==="&str")return "string";
    if(t.name==="fn"&&t.args.length===2){
      const [input,out]=t.args;
      const param=this.compact&&!this.glob&&!input.param?"_":typeName(input.param??input.name.toLowerCase());
      return "("+param+": "+this.type(input)+") => "+this.type(out);
    }
    throw SyntaxError("unsupported associated type "+t.name);
  }
  variant(path:Row,t:AssociatedType){
    const v=this.ctx.scope.variant(path),b=t.binding;
    if(!b||!v||b.name!==v.name||b.owner!==v.owner)throw SyntaxError("incompatible variant "+path.join("::"));
    this.used.add(path[0]);
    const model=this.graph.lookup(b).model,c=model?.members.get(v.variant);
    if(!model||!c)throw SyntaxError("missing projected constructor "+v.variant);
    return {c,model};
  }
  pointer(row:Row,t:AssociatedType):string{
    const ignore=row.slice(0,3).join("")==="|_|";
    if(!ignore&&row.length===9&&row[0]==="|"&&row[2]==="|"&&row[6]==="("&&row[7]===row[1]&&row[8]===")"){
      const name=typeName(row[1]);
      ensure(name!==row[3],"shadowed constructor");
      return name+" => "+this.pointer(row.slice(3,6),t)+"("+name+")";
    }
    const {path,end}=pathAt(row,ignore?3:0);
    const [arg,out]=t.args;
    if(t.args.length!==2||end!==row.length)throw SyntaxError("expected a constructor function");
    const {c,model}=this.variant(path,out);
    if(c.fields||model.layout!=="tagged"||(ignore?c.args.length!==0:
       c.args.length!==1||!sameAssociatedType(arg,c.args[0])))
      throw SyntaxError("invalid constructor pointer "+c.name);
    return (ignore?"_ => ":"")+this.use(model.binding,true,out.name)+"."+c.name;
  }
  // Constructor aliases introduced by use Enum::Variant belong to the
  // value namespace. Keep their original call sites and typed argument.
  adapter(model:Choices,c:Choice,path:Row){
    const id=memberName(path.at(-1)!),param=this.compact?"v":"value";
    // The surrounding constant retains its exact enum annotation. Infer
    // a literal slice's element from the already checked constructors.
    if(c.args[0].binding)this.crate.adapterTypes.add(c.args[0].name);
    const arrow=this.compact&&c.args[0].name==="&[]"?
      "<T>("+c.name+": T[]) => ({ "+c.name+" })":
      "("+param+": "+this.type(c.args[0])+") => ({ "+c.name+": "+param+" })";
    if(path.length===1){
      if(this.functions.has(id)&&this.functions.get(id)!==arrow)throw SyntaxError("ambiguous constructor "+id);
      this.functions.set(id,arrow);
      return this.ref(id);
    }
    const owner=this.use(model.binding,false,path.at(-2)!);
    let methods=this.constructors.get(owner);
    if(!methods)this.constructors.set(owner,methods=new Map());
    methods.set(c.name,arrow);
    return owner+"."+c.name;
  }
  macro(path:Row,input:Row,t:AssociatedType){
    const scope=this.ctx.scope;
    let row=scope.expand(path,input);
    if(t.binding?.kind==="struct"&&row){
      const record=this.graph.lookup(t.binding).record;
      if(!record)throw SyntaxError("record unavailable "+t.name);
      const seen=new Set<string>();
      for(let depth=0;;depth++){
        if(depth>=32||!row||seen.has(row.join(" ")))throw SyntaxError("recursive macro expansion");
        seen.add(row.join(" "));
        const v=pathAt(row);
        if(row[v.end]!=="!")break;
        if(groupEnd(row,v.end+1)!==row.length)throw SyntaxError("trailing macro arguments");
        row=scope.expand(v.path,row.slice(v.end+2,-1));
      }
      const p=pathAt(row),b=scope.find(p.path);
      if(!b||b.owner!==t.binding.owner||b.name!==t.binding.name||row[p.end]!=="{"||groupEnd(row,p.end)!==row.length)
        throw SyntaxError("unexpected expanded record type");
      const fields=recordInitializer(row.slice(p.end+1,-1),record.fields.keys());
      if(fields.base||fields.fields.some(f=>f.shorthand))throw SyntaxError("unsupported record base");
      this.used.add(path[0]);
      const entries=fields.fields.map(f=>[f.key,this.expression(f.value,record.fields.get(f.key)!)] as const);
      const init="{ "+entries.map(([id,expr])=>id+": "+expr).join(", ")+" }";
      // Preserve a record macro as a call. Only structural defaults may
      // move to its factory, all caller-provided values stay in the call.
      const glob=this.glob&&this.glob.names.has(t.name)&&!this.glob.names.has(path[0])&&!this.glob.direct.has(path[0])?this.glob:undefined;
      const factories=glob?.factories??this.factories;
      if(factories&&path.length===1){
        const actual=scope.macro(path),from=glob?scope.macro([...glob.path,...path]):actual;
        const args=entries.filter(([,expr])=>expr==="false"?input.includes("false"):
          expr==="null"?input.includes("None"):expr==="[]"?input.some((t,i)=>t==="["&&input[i+1]==="]"):true);
        if(from&&from.owner===actual?.owner&&from.name===actual.name&&args.length&&args.length<entries.length){
          const name=typeName(path[0]),keys=new Set(args.map(([key])=>key));
          const params=args.map(([key])=>key+": "+t.name+"["+JSON.stringify(key)+"]").join("; ");
          const body=entries.map(([id,expr])=>id+": "+(keys.has(id)?"args."+id:expr)).join(", ");
          const factory="export const "+name+" = (args: { "+params+" }): "+t.name+" => ({ "+body+" });";
          const prior=factories.get(name);
          if(!prior||prior===factory){
            factories.set(name,factory);
            return (glob?glob.alias+".":"")+name+"({ "+args.map(([id,expr])=>id+": "+expr).join(", ")+" })";
          }
        }
      }
      if(this.compact&&path.length===1&&this.crate.has(path[0])&&input.length===1&&identifierToken(input[0])&&
          this.crate.has(t.name)&&fields.fields.every(f=>!f.value.includes("!")&&!f.value.includes("::")))
        return this.crate.factory(path[0],input[0],t.name,init);
      return init;
    }
    if(!row||row[0]!=="{"||row[1]!=="_"||row[2]!=="="||row.includes("!")||groupEnd(row,0)!==row.length)
      throw SyntaxError("unsupported associated macro "+path.join("::"));
    const item=pathAt(row,3),fn=item.path.pop()!;
    const receiver=scope.find(item.path);
    if(!receiver||row[item.end]!==";"||!predicates(this.ctx,receiver).methods.has(fn))
      throw SyntaxError("unverified method assertion "+fn);
    this.used.add(path[0]);
    const init=row.slice(item.end+1,-1),result=this.expression(init,t);
    if(this.direct&&path.length===1&&input.length===1&&input[0]===fn)
      return this.direct.factory(this,path[0],fn,init,t)??result;
    return result;
  }
  preferRaw=false;
  expression(row:Row,t:AssociatedType):string{
    const constant=row.length===1?this.constants.get(row[0]):undefined;
    if(constant){
      ensure(sameAssociatedType(constant,t),"incompatible shared constant");
      return row[0];
    }
    if(t.name==="fn")return this.pointer(row,t);
    if(!t.binding&&t.name==="Option"&&t.args.length===1&&t.args[0].name!=="Option"){
      if(row.length===1&&row[0]==="None"&&this.ctx.scope.prelude("None"))return "null";
      if(row[0]==="Some"&&row[1]==="("&&groupEnd(row,1)===row.length&&this.ctx.scope.prelude("Some"))
        return this.expression(row.slice(2,-1),t.args[0]);
      throw SyntaxError("invalid accompanying Option value");
    }
    if(!t.binding&&t.name==="bool"&&row.length===1&&["true","false"].includes(row[0]))return row[0];
    if(!t.binding&&t.name==="&str"&&row.length===1){
      const text=stringToken(row[0]);
      if(text!==undefined){
        const value=JSON.stringify(text);
        if(this.preferRaw&&row[0].startsWith("r")&&text.includes('"')&&!text.includes("'"))
          return "'"+value.slice(1,-1).replaceAll('\\"','"')+"'";
        return value;
      }
    }
    if(!t.binding&&t.name==="&[]"&&row[0]==="&"&&row[1]==="["&&groupEnd(row,1)===row.length){
      const items=parts(row.slice(2,-1),true);
      if(items.length<3&&!row.some(comment))return "["+items.map(r=>this.expression(r,t.args[0])).join(", ")+"]";
      const lines:string[]=[];
      for(const r of items){
        const item=r.filter(token=>!comment(token));
        lines.push(...r.filter(comment));
        if(item.length||!r.length)lines.push(this.expression(item,t.args[0])+",");
      }
      return "[\n"+indent(lines.join("\n"))+"\n]";
    }
    const {path,end}=pathAt(row);
    if(t.binding?.symbolType&&end===row.length){
      const symbol=this.ctx.scope.find(path)?.symbolValue;
      if(symbol===undefined)throw SyntaxError("unresolved symbol "+path.join("::"));
      this.used.add(path[0]);
      return this.symbol(path,symbol);
    }
    if(row[end]==="!"&&groupEnd(row,end+1)===row.length)return this.macro(path,row.slice(end+2,-1),t);
    const {c,model}=this.variant(path,t);
    const ctor=()=>this.use(model.binding,true,t.name)+"."+c.name;
    if(!c.args.length){
      if(end!==row.length)throw SyntaxError("unexpected unit payload "+c.name);
      if(this.namedUnits&&model.layout==="object"&&path.length===2&&path[0]===t.name){
        const id=this.use(model.binding,false,t.name);
        const named=this.constructors.get(id)??new Map<string,string>();
        named.set(c.name,JSON.stringify(c.name)+" as const");
        this.constructors.set(id,named);
        return id+"."+c.name;
      }
      return model.layout==="object"?JSON.stringify(c.name):ctor();
    }
    if(groupEnd(row,end)!==row.length)throw SyntaxError("expected a complete constructor");
    if(c.fields){
      if(row[end]!=="{")throw SyntaxError("expected named variant");
      const {fields,base}=recordInitializer(row.slice(end+1,-1),c.fields);
      if(base||fields.some(f=>f.shorthand))throw SyntaxError("expected explicit fields");
      const field=(key:string)=>this.expression(fields.find(f=>f.key===key)!.value,c.args[c.fields!.indexOf(key)]);
      if(model.layout==="external")return ctor()+"("+c.fields.map(field).join(", ")+")";
      const record="{ "+fields.map(f=>f.key+": "+field(f.key)).join(", ")+" }";
      if(model.layout==="object")return "{ "+c.name+": "+record+" }";
      return ctor()+"("+record+")";
    }
    const args=parts(row.slice(end+1,-1),true);
    if(row[end]!=="("||args.length!==1)throw SyntaxError("expected one variant field");
    const name=model.layout==="object"?this.adapter(model,c,path):ctor();
    return name+"("+this.expression(args[0],c.args[0])+")";
  }
  implementation(plan:Implementation,entry:Unit){
    const name=plan.name,base=this.use(plan.trait.binding,true,plan.path[0]);
    const [[item,row]=[]]=plan.types;
    const element=row&&associatedType(this.ctx.scope,row);
    const generic=element?"<"+this.type(element)+">":"";
    const lines=[...entry.docs,(entry.exported?"export ":"")+"const "+name+" = new class"+(this.compact?"":" "+name)+" extends "+base+generic+" {"];
    let pos=5;
    const body=entry.body!;
    for(const c of plan.values.values()){
      if(item&&body[pos]==="type"&&body[pos+1]===item)pos=body.indexOf(";",pos)+1;
      const conversion=element&&c.type.args[0]?.name==="Self::"+item;
      const type=this.type(c.type)+(conversion?generic:""),at=body.indexOf("=",pos);
      let end=at+1;
      while(end<body.length&&body[end]!==";")end=["(","[","{"].includes(body[end])?groupEnd(body,end):end+1;
      const raw=body.slice(at+1,end);
      if(at<pos||body[end]!==";"||raw.filter(t=>!comment(t)).join(" ")!==c.value!.join(" "))
        throw SyntaxError("inconsistent constant initializer "+c.name);
      const docs=body.slice(pos,at).filter(comment);
      const open=raw.indexOf("[");
      const keep=open>0&&raw[open-1]==="&"&&!raw.slice(0,open).some(comment)&&!raw.slice(groupEnd(raw,open)).some(comment);
      if(!keep)docs.push(...raw.filter(comment));
      let value:string;
      if(conversion){
        const r=c.value!;
        const paired=r[3]!=="_",span=paired?typeName(r[3]):"_";
        if(r[0]!=="|"||r[2]!==","||r[4]!=="|"||r[6]!=="::"||r[8]!=="("||r[9]!==r[1]||
          (paired?r.length!==13||r[10]!==","||r[11]!==r[3]||r[12]!==")"||r[3]===r[1]||r[3]===r[5]:r[10]!==")"||r.length!==11))
          throw SyntaxError("invalid conversion closure");
        const b=this.ctx.scope.find([r[5]]),id=typeName(r[1]);
        const output=c.type.binding&&this.graph.lookup(c.type.binding).conversion;
        if(!b||b.kind!=="enum"||r[5]===id||id==="_"||!output||!sameAssociatedType(output,{name:r[5],binding:b,args:[]}))
          throw SyntaxError("invalid conversion type");
        const {c:variant}=this.variant([r[5],r[7]],{name:r[5],binding:b,args:[]});
        if(paired){
          const def=c.type.binding!,d=def.owner.source().items.get(def.name)!;
          const params=parts(d.row.slice(d.row.indexOf("(")+1,d.row.indexOf(")")));
          if(params.length!==2||variant.args.length!==2||!sameAssociatedType(variant.args[1],associatedType(def.owner,params[1])))
            throw SyntaxError("conversion span mismatch");
        }
        if(variant.fields||variant.args.length!==(paired?2:1)||variant.args[0].name!=="ThinVec"||!sameAssociatedType(variant.args[0].args[0],element))
          throw SyntaxError("conversion element mismatch");
        value="("+id+", "+span+") => "+this.use(b,true)+"."+variant.name+"("+id+(paired?", "+span:"")+")";
      }else value=this.expression(keep?raw:c.value!,c.type);
      pos=end+1;
      let annotation=": "+type;
      if(this.compact){
        const init=c.value!;
        if(c.type.name==="&[]"&&init[0]==="&"&&init[1]==="["&&parts(init.slice(2,-1),true).length===1)
          annotation=": readonly ["+this.type(c.type.args[0])+"]";
        if(!this.direct&&c.type.binding&&init.includes("!")&&this.graph.lookup(c.type.binding).model?.layout==="external")
          annotation="";
      }
      const property=typeName(c.name)+annotation;
      lines.push(...docs.map(indent),indent(this.forwards.has(value)?
        "get "+typeName(c.name)+"()"+annotation+" { return "+value+"; }":"readonly "+property+" = "+value+";"));
    }
    for(const [key,row] of plan.methods){
      const end=body.indexOf("fn",pos);
      if(end<pos||body.slice(pos,end).some(t=>!comment(t)))throw SyntaxError("unexpected trait member");
      const next=itemEnd(body,end),part=body.slice(pos,next);
      if(part.filter(t=>!comment(t)).join(" ")!==row.join(" "))throw SyntaxError("inconsistent trait method");
      const notes:Row=[];
      this.bodyNotes.clear();
      let depth=0;
      for(const token of part){
        if(!comment(token)){depth++;continue;}
        const at=depth-row.indexOf("{")-1;
        if(!this.factories||at<0||at>=row.length-row.indexOf("{")-2)notes.push(token);
        else this.bodyNotes.set(at,[...this.bodyNotes.get(at)??[],token]);
      }
      lines.push("",...notes.map(indent),indent(traitMethod(this,plan,key)));
      pos=next;
    }
    if(body.slice(pos,-1).some(t=>!comment(t)))throw SyntaxError("untranslated associated item");
    for(const token of body.slice(pos))if(comment(token))lines.push(indent(token));
    lines.push("};","");
    return lines;
  }
  render(order:string[]){
    const groups=new Map<string,{names:string[];value:boolean}>();
    for(const name of new Set([...order,...this.imports.keys()])){
      const item=this.imports.get(name);
      if(!item)continue;
      const current=groups.get(item.spec)??{names:[],value:false};
      current.names.push(item.id+(name===item.id?"":" as "+name));
      current.value||=item.value;
      groups.set(item.spec,current);
    }
    const lines:string[]=[];
    for(const [spec,{names,value}] of groups)
      lines.push("import "+(value?"":"type ")+"{ "+names.join(", ")+" } from "+JSON.stringify(spec)+";");
    return lines;
  }
  helpers(adapters=true,getters=false){
    const lines:string[]=[];
    for(const [id,value] of this.diagnostics)lines.push("const "+id+" = "+value+";");
    if(adapters)for(const [id,value] of this.functions)lines.push("const "+id+" = "+value+";");
    if(adapters)for(const [id,methods] of this.constructors)
      lines.push("const "+id+" = { "+[...methods].map(([key,fn])=>
        getters&&fn.endsWith(" as const")?"get "+key+"() { return "+fn+"; }":key+": "+fn).join(", ")+" };");
    return lines;
  }
}

function renderModule(module:{header:Row;footer:Row},v:Values,imports:Row,body:Row,adapters=true){
  return [...module.header,...imports,...(v.collection?['import { ThinVec } from "@rc2ts/collections";']:[]),...(v.host.size?['import { '+[...v.host].join(", ")+' } from "@rc2ts/host";']:[]),
      "",...v.helpers(adapters),"",...body,...module.footer].join("\n");
}

// The same trait family can be consumed as a whole by a sibling and as
// a subset here. Prove a complete joint consumer in the configured source
// graph, never via whatever providers happen to have been emitted so far.
function sharedContracts(ctx:RecordIndex,impls:Implementation[]){
  const own=impls.map(plan=>plan.trait);
  const owner=own[0].binding.owner;
  if(!impls.some(plan=>plan.types.size)||own.some(t=>t.binding.owner!==owner))return own;
  const required=new Set(own.map(t=>t.binding.name));
  let witness:typeof own|undefined;
  for(const child of owner.children()){
    if(!child.local||child===ctx.scope)continue;
    try{
      const tokens=child.source().tokens;
      if(!tokens.some((t,i)=>t==="impl"&&required.has(tokens[i+1])))continue;
      const mod=units(tokens);
      if(!mod)continue;
      const plans=[...mod.values.values()].map(item=>constantImplementation(child,declaration(item.body!)));
      if(!plans.every(p=>p&&p.trait.binding.owner===owner))continue;
      const users=plans.map(p=>p!);
      const names=new Set(users.map(p=>p.trait.binding.name));
      if(names.size<=required.size||[...required].some(n=>!names.has(n)))continue;
      const index={...ctx,scope:child};
      const graph=new TraitProjections(index);
      for(const p of users)graph.trait(p.trait);
      const values=new Values(graph,index,true,new CrateImports(mod.uses));
      const body=users.flatMap(p=>values.implementation(p,mod.values.get(p.name)!));
      if(mod.uses.some(u=>!u.glob&&!values.imports.has(u.local)&&!values.used.has(u.local)))continue;
      const group=globValueImports(index,graph,mod.uses,values.imports,values.inputs,values.optional);
      if(!group||similarity(tokens.join(" "),renderModule(mod,values,group.lines,body))<.6||
        graph.result().some(p=>similarity(p.source,p.ts)<.6))continue;
      if(witness&&([...names].some(n=>!witness!.some(t=>t.binding.name===n))||
        witness.some(t=>!names.has(t.binding.name))))return own;
      witness=users.map(p=>p.trait);
    }catch(error){
      if(!(error instanceof SyntaxError))throw error;
    }
  }
  return witness??own;
}

export function traitValuesModule(tokens:Row,index:()=>RecordIndex,source:string){
  if(!tokens.includes("impl")||!tokens.includes("const")||!tokens.includes("for"))return;
  const paired=["zip","repeat","into_iter","mixed"].every(k=>tokens.includes(k));
  const keyed=["expect_name_value","expect_string_literal","mixed"].every(k=>tokens.includes(k));
  const extra:{constants:Row[];helpers:Row[]}|undefined=paired||keyed||["as_list","as_no_args","mixed","ThinVec"].every(k=>tokens.includes(k))
    ?{constants:[],helpers:[]}:undefined;
  const module=units(tokens,extra);
  if(extra?.constants.length&&!extra.helpers.length)return;
  if(!module)return;
  const ctx=index(),impls:Implementation[]=[];
  for(const item of module.values.values()){
    const plan=constantImplementation(ctx.scope,declaration(item.body!.filter(t=>!comment(t))));
    if(!plan||plan.trait.binding.owner===ctx.scope||plan.types.size&&
      ![...plan.methods.values()].some(row=>row.includes("IntoIterator")))return;
    impls.push(plan);
  }
  const graph=new TraitProjections(ctx),values=new Values(graph,ctx,impls.some(p=>p.methods.size),new CrateImports(module.uses));
  const lines:string[]=[];
  for(const trait of sharedContracts(ctx,impls))graph.trait(trait);
  mappedAdapters(graph,impls[0].trait.binding.owner);
  if(extra?.helpers.length&&paired){
    ensure(!extra.constants.length&&extra.helpers.length===1,"shared vector helper");
    values.paired=new PairedOptions(values,extra.helpers[0],module.uses);
  }else if(extra?.helpers.length&&keyed){
    ensure(!extra.constants.length&&impls.length===1,"named option parser");
    values.tupleHelper=new KeyedOptions(values,extra.helpers,module.uses);
  }else if(extra?.helpers.length){
    ensure(extra.helpers.length===1,"single tuple helper");
    values.tupleHelper=new TupleHelper(values,extra.helpers[0],module.uses);
    lines.push(...values.tupleHelper.constants(extra.constants));
  }
  if(impls.length===1&&[...impls[0].methods.values()].some(row=>row.includes("peekable"))){
    values.factories=new Map();
    values.symbols=new Map();
    values.namedUnits=true;
  }
  for(const plan of impls){
    lines.push(...values.implementation(plan,module.values.get(plan.name)!));
  }
  if(values.paired)lines.push(...values.paired.emit());
  if(values.tupleHelper)lines.push(...values.tupleHelper.emit());
  const order:string[]=[];
  for(const u of module.uses){
    if(u.glob)continue;
    if(!values.imports.has(u.local)&&!values.used.has(u.local))throw SyntaxError("unused associated import "+u.local);
    order.push(u.local);
  }
  if(values.conversionImports){
    const {names,ts}=values.conversionImports;
    ensure((values.tupleHelper||values.paired||impls.length===1&&module.uses.every(u=>!u.glob))&&!values.optional&&!values.hooks,"borrowed conversion");
    const ordered=module.uses.map(u=>u.local).filter(name=>names.includes(name));
    const selected=[...new Set([...ordered,...names])];
    graph.publish();
    ctx.provide(ctx.scope,"imports",ts);
    return renderModule(module,values,['import { '+selected.join(", ")+' } from '+JSON.stringify(ctx.relative(ctx.scope,"imports"))+';'],lines,false);
  }
  const render=(v:Values,imports:string[],body:string[],adapters=true)=>renderModule(module,v,imports,body,adapters);
  const group=values.optional||values.hooks?globValueImports(ctx,graph,module.uses,values.imports,values.inputs,values.optional):undefined;
  if((values.optional||values.hooks)&&!group)throw SyntaxError("unresolved trait method imports");
  const ts=render(values,group?.lines??values.render(order),lines);
  graph.publish();
  if(values.diagnosticFunctions.length)ctx.provide(ctx.scope,"diagnostics",values.diagnosticFunctions.join("\n"));
  if(!group&&module.uses.some(u=>u.glob)&&similarity(source,ts)<.6){
    const inferred=new Values(graph,ctx,true);
    const body=impls.flatMap(plan=>inferred.implementation(plan,module.values.get(plan.name)!));
    const group=globValueImports(ctx,graph,module.uses,inferred.imports);
    if(group){
      const compact=render(inferred,group.lines,body);
      if(similarity(source,compact)>=.6){group.publish();return compact;}
    }
  }
  if(group){
    const routed=values.crate.render(values,group.groups,group.local);
    if(routed){
      group.publish();routed.publish();
      return render(values,routed.lines,lines,false);
    }
  }
  if(group&&values.hooks&&!impls.some(p=>p.types.size)&&!values.inputs.guarded){
    const exports=group.prelude(values.functions,values.constructors);
    if(exports){
      const compact=render(values,exports.lines,lines,false);
      group.publish();exports.publish();return compact;
    }
  }
  // If a single glob exposes both real constants and constructors, keep
  // that prelude together and preserve symbol paths at their call sites.
  if(module.uses.filter(u=>u.glob).length===1&&similarity(source,ts)<.6){
    const named=new Values(graph,ctx,true);
    named.symbols=new Map();
    const body=impls.flatMap(plan=>named.implementation(plan,module.values.get(plan.name)!));
    const g=globValueImports(ctx,graph,module.uses,named.imports,named.optional||named.hooks?named.inputs:undefined,named.optional);
    const exports=g?.prelude(named.functions,named.constructors,named.symbols);
    if(g&&exports&&named.symbols.size){
      const compact=render(named,exports.lines,body,false);
      if(similarity(source,compact)>=.6){g.publish();exports.publish();return compact;}
      // A single Rust glob also has a natural TS namespace import. The
      // explicit imports stay named. Resolve all members before choosing
      // the alias and reject collisions with values in this module.
      const path=module.uses.find(u=>u.glob)!.path,alias=path.at(-1)?.[0];
      if(alias&&/^[a-zA-Z]$/.test(alias)&&!tokens.includes(alias)){
        const scoped=new Values(graph,ctx,true);
        scoped.glob={alias,names:new Set(exports.names),path,factories:new Map(),direct:new Set(order)};
        scoped.symbols=new Map();
        const items=impls.flatMap(plan=>scoped.implementation(plan,module.values.get(plan.name)!));
        const qualified=render(scoped,exports.namespace(alias),items,false);
        if(similarity(source,qualified)>=.6){g.publish();exports.publish(scoped.glob.factories);return qualified;}
      }
    }
  }
  if(!group&&impls.every(p=>!p.methods.size)&&module.uses.every(u=>!u.glob)&&similarity(source,ts)<.6){
    const direct=new Values(graph,ctx,true,new CrateImports(module.uses));
    direct.symbols=new Map();
    direct.direct=new DirectImports(module.uses);
    const body=impls.flatMap(plan=>direct.implementation(plan,module.values.get(plan.name)!));
    const routed=direct.direct.render(direct);
    if(routed){
      const named=render(direct,routed.lines,body,false);
      if(similarity(source,named)>=.6){routed.publish();return named;}
    }
  }
  group?.publish();
  return ts;
}
