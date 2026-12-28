// Resolve a trait and its implementation independently. The same spelling
// in two scopes need not refer to the same type, and a named fn parameter
// does not participate in a Rust function pointer's type.
import {storageKind} from "./collection-types";
import {metadataAttribute} from "./item-attributes";
import {close,functionHeader,parameter,parts,type Row} from "./item-syntax";
import {memberName,pathAt,typeName} from "./record-fields";
import {attributes,type Declaration,type RecordBinding,type RecordScope} from "./record-index";
import {scalar} from "./record-schema";
import {groupEnd,identifierToken} from "./rust";

export type AssociatedType={
  name:string;binding?:RecordBinding;args:AssociatedType[];lifetime?:string;param?:string;
};
export type Constant={name:string;type:AssociatedType;value?:Row;row:Row;scope:RecordScope};
export type Contract={binding:RecordBinding;head:Row;constants:Map<string,Constant>;methods:Map<string,Row>;types:Map<string,Row>};
export type Implementation={trait:Contract;path:Row;name:string;values:Map<string,Constant>;methods:Map<string,Row>;types:Map<string,Row>};

// With a registry the original crate definition is visible instead of
// the unresolved external path. Both must identify the same storage.
export function thinVector(binding:RecordBinding|undefined){
  return !!binding&&(!!binding.external||!binding.owner.local)&&storageKind(binding)==="ThinVec";
}

export function associatedType(scope:RecordScope,row:Row,constant=false):AssociatedType{
  if(row[0]==="("&&groupEnd(row,0)===row.length){
    const args=parts(row.slice(1,-1));
    if(args.length===2)return {name:"tuple",args:args.map(field=>associatedType(scope,field,constant))};
  }
  if(row[0]==="fn"&&row[1]==="("){
    const end=groupEnd(row,1);
    if(row[end]!=="->")throw SyntaxError("expected a function pointer result");
    const args:AssociatedType[]=parts(row.slice(2,end-1)).map(r=>{
      const p=parameter(r);
      if(p?.mutable)throw SyntaxError("unexpected mut in a function pointer");
      return {...associatedType(scope,p?.type??r),param:p?.name};
    });
    args.push(associatedType(scope,row.slice(end+1)));
    return {name:"fn",args};
  }
  if(row[0]==="&"){
    const i=row[1]==="'"?3:1;
    const lifetime=i===3?row[2]:constant?"static":undefined;
    if(row[i]==="str"&&row.length===i+1&&scope.primitive("str"))return {name:"&str",args:[],lifetime};
    if(row[i]!=="["||groupEnd(row,i)!==row.length)throw SyntaxError("expected a borrowed slice");
    // A borrowed associated constant has an implicit static lifetime.
    // A reference inside a fn pointer follows function lifetime elision.
    return {name:"&[]",args:[associatedType(scope,row.slice(i+1,-1))],lifetime};
  }
  const {path,end}=pathAt(row);
  const name=path.at(-1)!;
  if(name==="Self"&&path.length===1&&row.length===1)return {name,args:[]};
  if(path[0]==="Self"&&path.length===2&&row.length===end)return {name:"Self::"+name,args:[]};
  if(path.length===1&&row.length===1&&scalar.test(name)&&scope.primitive(name))return {name,args:[]};
  if((name==="Option"||name==="Box")&&path.length===1&&scope.prelude(name)&&row[end]==="<"&&close(row,end)===row.length-1)
    return {name,args:[associatedType(scope,row.slice(end+1,-1))]};
  const binding=scope.find(path);
  if(thinVector(binding)&&row[end]==="<"&&close(row,end)===row.length-1)
    return {name:"ThinVec",args:[associatedType(scope,row.slice(end+1,-1))]};
  if(!binding||!["type","struct","enum"].includes(binding.kind))
    throw SyntaxError("unknown associated constant type "+path.join("::"));
  const args:AssociatedType[]=[];
  let lifetime:string|undefined;
  if(end!==row.length){
    if(row[end]!=="<"||close(row,end)!==row.length-1)throw SyntaxError("unexpected associated type suffix");
    const input=parts(row.slice(end+1,-1));
    if(input[0]?.[0]==="'"&&input[0].length===2)lifetime=input.shift()![1];
    for(const value of input)args.push(associatedType(scope,value));
  }
  return {name,binding,args,lifetime};
}

export function sameAssociatedType(a:AssociatedType,b:AssociatedType):boolean{
  const same=a.binding||b.binding?a.binding?.owner===b.binding?.owner&&a.binding?.name===b.binding?.name:a.name===b.name;
  return same&&a.lifetime===b.lifetime&&a.args.length===b.args.length&&a.args.every((arg,i)=>sameAssociatedType(arg,b.args[i]));
}

function members(scope:RecordScope,row:Row,open:number){
  const constants=new Map<string,Constant>(),methods=new Map<string,Row>();
  const types=new Map<string,Row>();
  if(row[open]!=="{"||groupEnd(row,open)!==row.length)throw SyntaxError("expected plain trait body");
  for(let i=open+1;i<row.length-1;){
    const {end:start,attrs}=attributes(row,i);
    if(!attrs.every(a=>metadataAttribute(a)))throw SyntaxError("unsupported trait item attribute");
    const name=memberName(row[start+1]);
    if(row[start]==="type"){
      if(types.has(name))throw SyntaxError("duplicate associated type "+name);
      const end=row.indexOf(";",start+2);
      if(end<0||end!==start+2&&(row[start+2]!=="="||end===start+3))
        throw SyntaxError("expected simple associated type "+name);
      types.set(name,row.slice(start+3,end));
      i=end+1;
      continue;
    }
    if(constants.has(name)||methods.has(name))throw SyntaxError("duplicate trait item "+name);
    if(row[start]==="fn"){
      const fn=functionHeader(row,start);
      if(!fn)throw SyntaxError("invalid trait method "+name);
      const next=row[fn.body]===";"?fn.body+1:groupEnd(row,fn.body);
      methods.set(name,row.slice(i,next));
      i=next;
    }else if(row[start]==="const"&&row[start+2]===":"){
      let end=start+3;
      while(end<row.length&&![";","="].includes(row[end]))
        end=["[","(","{"].includes(row[end])?groupEnd(row,end):end+1;
      const type=associatedType(scope,row.slice(start+3,end),true);
      let value:Row|undefined;
      if(row[end]==="="){
        const at=++end;
        while(end<row.length&&row[end]!==";")
          end=["[","(","{"].includes(row[end])?groupEnd(row,end):end+1;
        value=row.slice(at,end);
      }
      if(row[end]!==";"||value&&!value.length)throw SyntaxError("incomplete associated constant "+name);
      constants.set(name,{name,type,value,row:row.slice(i,end+1),scope});
      i=end+1;
    }else throw SyntaxError("unsupported trait item "+name);
  }
  return {constants,methods,types};
}

const contracts=new WeakMap<RecordScope,Map<string,Contract>>();
export function contract(binding:RecordBinding):Contract{
  const {owner,name}=binding;
  let seen=contracts.get(owner);
  if(!seen)contracts.set(owner,seen=new Map());
  const prior=seen.get(name);
  if(prior)return prior;
  const decl=owner.local&&binding.kind==="trait"&&owner.source().items.get(name);
  if(!decl||decl.row[decl.start]!=="trait"||!decl.attrs.every(a=>metadataAttribute(a)))
    throw SyntaxError("expected a local trait "+name);
  const {row,start}=decl;
  let body=start+2;
  if(row.slice(body,body+3).join("")===":'static")body+=3;
  else if(row.slice(body,body+5).join("")===":Default+'static"&&owner.prelude("Default"))body+=5;
  const {constants,methods,types}=members(owner,row,body);
  function verify(t:AssociatedType){
    if(t.name.startsWith("Self::")&&!types.has(t.name.slice(6)))throw SyntaxError("unknown associated type "+t.name);
    t.args.forEach(verify);
  }
  for(const c of constants.values())verify(c.type);
  const entry={binding,head:row.slice(0,body),constants,methods,types};
  seen.set(name,entry);
  return entry;
}

// Only non-generic, local unit structs. Leave blanket impls, external types,
// specialization and methods with bodies to their own translators.
export function constantImplementation(scope:RecordScope,decl:Declaration,stateful=false,tuple=false):Implementation|undefined{
  const {row,start}=decl;
  if(row[start]!=="impl"||!identifierToken(row[start+1])||!row.includes("const")||decl.vis||
     !decl.attrs.every(a=>metadataAttribute(a)))return;
  const {path,end}=pathAt(row,start+1);
  if(row[end]!=="for"||row[end+2]!=="{")return;
  const name=typeName(row[end+1]),item=scope.source().items.get(name);
  if(!item||item.row[item.start]!=="struct"||item.row[item.start+2]!== (tuple?"(":stateful?"{":";"))return;
  const binding=scope.find(path);
  if(!binding||binding.kind!=="trait"||!binding.owner.local)return;
  const trait=contract(binding),{constants:values,methods,types}=members(scope,row,end+2);
  if(trait.head.includes("Default")!==stateful)return;
  for(const [id,value] of types)if(!trait.types.has(id)||!value.length)
    throw SyntaxError("invalid associated type "+name+"::"+id);
  for(const [id,value] of trait.types)if(!types.has(id)&&!value.length)
    throw SyntaxError("missing associated type "+name+"::"+id);
  for(const [id,c] of values){
    const required=trait.constants.get(id);
    if(!required||!c.value||!sameAssociatedType(c.type,required.type))
      throw SyntaxError("incompatible associated constant "+name+"::"+id);
  }
  for(const [id,c] of trait.constants)if(!values.has(id)&&!c.value)
    throw SyntaxError("missing associated constant "+name+"::"+id);
  for(const id of methods.keys())if(!trait.methods.has(id))throw SyntaxError("unknown trait method "+id);
  for(const [id,method] of trait.methods)if(method.at(-1)===";"&&!methods.has(id))
    throw SyntaxError("missing trait method "+name+"::"+id);
  return {trait,path,name,values,methods,types};
}
