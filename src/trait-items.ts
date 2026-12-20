// A closed group of unit structs implementing one constants-only trait
// per receiver. Each unit value is one instance. Instance fields retain
// defaults and overrides without native AOT's static-field fallback.
import {attributeComment,metadataAttribute} from "./item-attributes";
import {type Row} from "./item-syntax";
import {RecordCode,indent,type Expression} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {attributes,declaration,type RecordIndex} from "./record-index";
import {definition,renderImports} from "./record-projection";
import {RecordSchema,ref,sameType,type Ref} from "./record-schema";
import {itemEnd} from "./rust";
import {constantImplementation,contract,type AssociatedType,type Constant,type Implementation} from "./trait-constants";
import {visibility} from "./use";

export function traitItems(input:Row){
  if(!input.includes("const")||!input.includes("trait")||!input.includes("impl"))return;
  const items:{docs:Row;kind:string;id:string;row:Row;prefix:string}[]=[];
  let docs:Row=[];
  for(let i=0;i<input.length;){
    if(input[i].startsWith("//")){docs.push(input[i++]);continue;}
    const attrs=attributes(input,i),start=visibility(input,attrs.end).end;
    if(!attrs.attrs.every(a=>metadataAttribute(a)))return;
    const kind=input[start];
    if(!["trait","impl","struct","enum"].includes(kind))return;
    if(kind==="struct"&&input[start+2]!==";")return;
    const end=itemEnd(input,start);
    if(end<=i)return;
    const tokens=input.slice(i,end),row=tokens.filter(t=>!t.startsWith("//"));
    docs.push(...attrs.attrs.map(a=>attributeComment(["#","[",...a,"]"])),...tokens.filter(t=>t.startsWith("//")));
    items.push({docs,kind,id:input[start+1],row,prefix:start>attrs.end?"export ":""});
    i=end;docs=[];
  }
  return {items,footer:docs};
}

class Constants extends RecordCode{
  readonly enums=new Map<string,ReturnType<RecordSchema["include"]>>();
  valueType(t:AssociatedType):Ref{
    const {name,binding,args}=t;
    if(name==="&[]"&&!binding&&t.lifetime==="static")return ref("[]",[this.valueType(args[0])]);
    if(t.lifetime||args.length)throw SyntaxError("unsupported constant type "+name);
    if(!binding)return ref(name);
    const def=this.enums.get(binding.name);
    if(!def||def.owner!==binding.owner)throw SyntaxError("unknown local enum "+name);
    return ref(name,[],def);
  }
  pointer(t:AssociatedType,row?:Row){
    const inputs=t.args.slice(0,-1).map(p=>this.valueType(p)),output=this.valueType(t.args.at(-1)!);
    const params=inputs.map((arg,i)=>typeName(t.args[i].param??"v"+i)+": "+this.type(arg));
    const type="("+params.join(", ")+") => "+this.type(output);
    if(!row)return type;
    const ignore=row[0]==="|"&&row[2]==="|"&&row[1]==="_";
    const def=output.def,tail=ignore?row.slice(3):row;
    if(!def?.choices||tail.length!==3||tail[1]!=="::")throw SyntaxError("expected an enum constructor");
    const variant=this.scope.variant([tail[0],tail[2]]);
    if(!variant||variant.owner!==def.owner||variant.name!==def.name)throw SyntaxError("unresolved constructor "+tail[2]);
    const choice=def.choices.get(variant.variant);
    if(!choice||choice.fields||(ignore?inputs.length!==1||choice.tuple:
        !choice.tuple||inputs.length!==choice.args.length||!inputs.every((arg,i)=>sameType(arg,choice.args[i]))))
      throw SyntaxError("wrong constructor signature "+variant.variant);
    return type+" = "+(ignore?"_ => ":"")+def.name+"."+variant.variant;
  }
  field(c:Constant){
    const field=memberName(c.name);
    if(field==="constructor")throw SyntaxError("reserved field "+field);
    const head=(c.value?"":"abstract ")+"readonly "+field+": ";
    if(c.type.name==="fn")return head+this.pointer(c.type,c.value)+";";
    const t=this.valueType(c.type);
    let value:Expression|undefined;
    if(c.value)value=this.expr(c.value,t);
    return head+this.type(t)+(value?" = "+value.code:"")+";";
  }
}

export function traitConstants(tokens:Row,index:()=>RecordIndex){
  const plan=traitItems(tokens);
  if(!plan)return;
  const ctx=index(),scope=ctx.scope,code=new Constants(new RecordSchema(),scope,ctx.env);
  const impls=new Map<string,{impl:Implementation;docs:Row}>();
  const seen=new Set<string>(),lines:string[]=[];
  for(const item of plan.items){
    if(item.kind!=="impl")continue;
    const impl=constantImplementation(scope,declaration(item.row));
    if(!impl||impl.methods.size||impl.types.size||impl.path.length!==1||impl.trait.binding.owner!==scope)return;
    if(impls.has(impl.name))throw SyntaxError("multiple trait implementations for "+impl.name);
    impls.set(impl.name,{impl,docs:item.docs});
  }
  for(const {docs,kind,id,prefix,row} of plan.items){
    if(kind==="impl")continue;
    const name=typeName(id),original=scope.source().items.get(name);
    if(seen.has(name)||original?.row.join(" ")!==row.join(" "))throw SyntaxError("mismatched local declaration "+name);
    seen.add(name);
    lines.push(...docs);
    if(kind==="enum"){
      const b=scope.find([name]);
      if(!b||b.kind!=="enum"||b.owner!==scope)return;
      const def=code.schema.include(b);
      if(!def.choices||[...def.choices.values()].some(v=>v.fields))return;
      code.enums.set(name,def);
      const ts=definition(code,def).ts;
      lines.push(prefix?ts:ts.replaceAll("export ",""),"");
    }else if(kind==="trait"){
      const b=scope.find([name]);
      if(!b||b.kind!=="trait"||b.owner!==scope)return;
      const trait=contract(b);
      if(trait.methods.size||trait.types.size)return;
      lines.push(prefix+"abstract class "+name+" {",...[...trait.constants.values()].map(c=>indent(code.field(c))),"}","");
    }else{
      const entry=impls.get(name);
      if(!entry||!seen.has(entry.impl.trait.binding.name))return;
      lines.push(...entry.docs,prefix+"const "+name+" = new class "+name+" extends "+entry.impl.trait.binding.name+" {",
        ...[...entry.impl.values.values()].map(c=>indent(code.field(c))),"};","");
      impls.delete(name);
    }
  }
  if(impls.size)return;
  const imports=renderImports(code.imports,()=>{throw SyntaxError("non-local dependency in constant group");});
  return [...imports,...(imports.length?[""]:[]),...lines,...plan.footer].join("\n");
}
