// Check a local trait implementation against its original required members.
// Only those members become TS input types. In particular a trait default
// is never treated as a callable provider by this projection.
import {indexScalars} from "./indexed-schema";
import {metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import {sameBinding} from "./input-shapes";
import {decl,members,method,type Method} from "./receiver-types";
import {typeName} from "./record-fields";
import type {RecordBinding,RecordScope,Declaration} from "./record-index";
import {shape} from "./record-repetitions";

export function indexResult(row:Row,associated:ReadonlySet<string>,scope:RecordScope){
  if(row.length===1&&row[0]==="usize"&&scope.primitive("usize"))return "usize";
  const slot=shape(row,"Self::@name");
  if(slot&&associated.has(slot.name))return "usize";
  const iter=shape(row,"impl Iterator<Item=Self::@name>");
  if(iter&&associated.has(iter.name)&&scope.prelude("Iterator"))return "Iterator<usize>";
  throw SyntaxError("unverified index projection "+row.join(" "));
}

export function indexSignature(m:Method,scope:RecordScope,associated:ReadonlySet<string>,key?:string){
  if(m.receiver!=="shared"||m.generics.length||m.predicates.length||m.decl.vis||
     m.decl.row[m.decl.start]!=="fn"||m.decl.attrs.some(a=>!metadataAttribute(a)))
    throw SyntaxError("expected a read-only index method");
  const args=m.params.map(p=>{
    if(p.type.join("")!==key&&indexResult(p.type,associated,scope)!=="usize")throw SyntaxError("expected an index argument");
    return typeName(p.name)+": usize";
  });
  const result=indexResult(m.result,associated,scope);
  return {result,header:typeName(m.name)+"("+args.join(", ")+"): "+result};
}

export class IndexContracts {
  readonly associated=new Set<string>();
  readonly interfaces=new Map<string,string>();
  readonly bindings=new Map<string,RecordBinding>();
  private current=new Set<string>();
  constructor(readonly scope:RecordScope,readonly glob:Row){}
  add(name:string,impl:Declaration[],key?:string){
    const b=this.scope.find([name]);
    if(!b||b.kind!=="trait"||!b.owner.local||b.name!==name||!sameBinding(this.scope.find([...this.glob,name]),b)||
       this.bindings.has(name))throw SyntaxError("unverified local collection trait "+name);
    const d=decl(b),{row,start}=d,open=row.indexOf("{",start);
    if(d.vis!=="pub"||d.attrs.some(a=>!metadataAttribute(a))||
       !(open===start+2||open===start+4&&row[start+2]===":"))
      throw SyntaxError("unsupported collection trait declaration");
    const parent=open===start+4?row[start+3]:undefined;
    if(parent&&(!this.bindings.has(parent)||!sameBinding(b.owner.find([parent]),this.bindings.get(parent)!)))
      throw SyntaxError("missing or ambiguous collection supertrait");
    const local=new Set<string>(parent?this.associated:[]);
    const req=new Map<string,Method>(),lines:Row=[],slots=new Set<string>();
    for(const item of members(row,open)){
      const alias=shape(item.row.slice(item.start),"type @key:@bound;");
      if(alias){
        const bound=b.owner.find([alias.bound]);
        if(item.attrs.length||!bound||!indexScalars(bound).has("usize")||this.associated.has(alias.key))
          throw SyntaxError("unsupported scalar index type");
        slots.add(alias.key);local.add(alias.key);
        lines.push("readonly "+typeName(alias.key)+": usize;");
        continue;
      }
      const f=method(item);
      if(!f||req.has(f.name))throw SyntaxError("unsupported associated item");
      if(f.body)continue;
      req.set(f.name,f);
      lines.push(indexSignature(f,b.owner,local).header+";");
    }
    const methods:Method[]=[];
    for(const item of impl){
      const alias=shape(item.row.slice(item.start),"type @key=@type;",{type:key??"usize"});
      if(alias){
        if(item.attrs.length||item.vis||!slots.delete(alias.key)||this.current.has(alias.key))
          throw SyntaxError("unknown associated type "+alias.key);
        this.associated.add(alias.key);this.current.add(alias.key);
        continue;
      }
      const f=method(item),m=f&&req.get(f.name);
      if(!f?.body||!m||f.params.length!==m.params.length||this.current.has(f.name)||
        indexSignature(f,this.scope,local,key).result!==indexSignature(m,b.owner,local).result)
        throw SyntaxError("invalid collection trait method");
      this.current.add(f.name);req.delete(f.name);methods.push(f);
    }
    if(req.size||slots.size)throw SyntaxError("incomplete collection trait implementation");
    this.interfaces.set(name,"export interface "+typeName(name)+(parent?" extends "+parent:"")+" {\n    "+lines.join("\n    ")+"\n}");
    this.bindings.set(name,b);
    return methods;
  }
}
