// A trait can lend a caller-supplied record to scalar methods. Resolve the
// complete accessor signature, then project public scalar fields and methods
// on the result. Do not synthesize a layout or a host-dependent bound.
import {metadataAttribute} from "./item-attributes";
import {groupEnd} from "./rust";
import {parts,type Row} from "./item-syntax";
import {memberName,structure,typeName} from "./record-fields";
import {type RecordBinding,type RecordScope} from "./record-index";
import {implementations,type Input} from "./receiver-inputs";
import {decl,formals,members,method,resolve,scalar,ty,type Method} from "./receiver-types";

export type Provider={
  trait:RecordBinding;get:Method;record:RecordBinding;fields:Map<string,Row>;methods:Map<string,Method>;
};
export function provider(s:RecordScope,key:string,classes:ReadonlyMap<string,unknown>):Provider{
  const trait=s.find([key]);
  if(!trait||trait.name!==key||trait.kind!=="trait"||trait.owner!==s)
    throw SyntaxError("unresolved local context trait "+key);
  const d=decl(trait),head=formals(trait);
  const items=[...members(d.row,head.end)],get=items.length===1&&method(items[0]);
  if(d.vis!=="pub"||d.attrs.some(a=>!metadataAttribute(a))||head.params.length||!get||get.body||
     get.decl.attrs.some(a=>!metadataAttribute(a))||get.decl.vis||get.receiver!=="shared"||
     get.generics.length||get.params.length||get.predicates.length)throw SyntaxError("unsupported context accessor");
  const result=resolve(s,get.result,new Map()),record=result.binding;
  if(result.borrow!=="shared"||result.args.length||!record||record.owner!==s||record.kind!=="struct"||
     result.name!==record.name||decl(record).vis!=="pub")throw SyntaxError("expected a borrowed context record");
  const fields=new Map<string,Row>(),methods=new Map<string,Method>();
  function eligible(row:Row){
    if(row.length!==1)return false;
    const name=row[0];
    if(scalar(name))return s.primitive(name);
    if(!classes.has(name))return false;
    const type=resolve(s,row,new Map());
    return type.binding?.owner===s&&type.binding.name===name;
  }
  const data=structure(decl(record));
  if(!data)throw SyntaxError("unsupported context fields");
  for(const [id,f] of data){
    if(f.vis!=="pub"||f.initial)continue;
    const row=f.type;
    if(eligible(row))fields.set(id,row);
    else if(row[0]==="Vec"&&s.prelude("Vec")&&row[1]==="<"&&row[2]==="("&&
            row.at(-1)===">"&&groupEnd(row,2)===row.length-1){
      const args=parts(row.slice(3,-2));
      if(args.length>1&&args.every(eligible))fields.set(id,row);
    }
  }
  for(const {row,open,trait} of implementations(record)){
    if(trait.length)continue;
    for(const item of members(row,open)){
      if(item.vis!=="pub"||item.attrs.some(a=>!metadataAttribute(a)))continue;
      let fn;
      try{fn=method(item);}catch{continue;}
      if(!fn||fn.receiver!=="shared"||!fn.body||fn.generics.length||fn.predicates.length||
          !eligible(fn.result)||!fn.params.every(p=>eligible(p.type)))continue;
      const name=memberName(fn.name);
      if(methods.has(name)||fields.has(name))throw SyntaxError("ambiguous context member "+name);
      methods.set(name,fn);
    }
  }
  return {trait,get,record,fields,methods};
}

// The accessor lends the same checked public fields and methods used by
// the declaration. The caller supplies their implementations.
export function providerInput(p:Provider):Input{
  const b=p.record,fields:Input["fields"]=new Map(),ops:Input["ops"]=new Map();
  const type=(row:Row)=>resolve(b.owner,row,new Map());
  for(const [key,row] of p.fields){
    const t=row.length===1?type(row):ty("Vec",[ty("tuple",parts(row.slice(3,-2)).map(type))]);
    fields.set(key,{type:t,row});
  }
  for(const [key,fn] of p.methods){
    const params=fn.params.map(arg=>type(arg.type));
    ops.set(key,{fn,params,result:type(fn.result),bounds:new Map()});
  }
  return {b,ops,fields,params:[],inherited:false};
}

export function providerItems(p:Provider,use:(key:string)=>string){
  const {trait,record,fields,methods,get}=p;
  const borrow="export interface "+trait.name+" {\n    "+memberName(get.name)+"(this: this): "+record.name+";\n}";
  const {row}=decl(record),rs=[row.slice(0,formals(record).end+1).join(" ")];
  const ts=["export declare abstract class "+typeName(record.name)+" {"];
  const text=(name:string)=>scalar(name)?use(name):name;
  for(const [key,field] of fields){
    rs.push("pub "+key+": "+field.join(" ")+",");
    const type=field.length===1?text(field[0]):use("Vec")+"<["+
      parts(field.slice(3,-2)).map(arg=>text(arg[0])).join(", ")+"]>";
    ts.push("    public "+key+": "+type+";");
  }
  rs.push("}");
  for(const [key,fn] of methods){
    rs.push(fn.signature);
    const args=["this: this",...fn.params.map(x=>typeName(x.name)+": "+text(x.type[0]))];
    ts.push("    public "+key+"("+args.join(", ")+"): "+text(fn.result[0])+";");
  }
  ts.push("}");
  return [{b:trait,rs:decl(trait).row.join(" "),ts:borrow},{b:record,rs:rs.join("\n"),ts:ts.join("\n")}];
}
