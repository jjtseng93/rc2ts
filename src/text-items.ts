// Declarations shared by standalone text programs and their local library.
// Resolve the Rust binding first. A method named read_to_string on a user
// type must never accidentally acquire access to the host file system.
import {Groups} from "./source-groups";
import {SourceItems,Item,ident,parts,close,type Row} from "./source-items";
import {parameter} from "./item-syntax";
import {configuredItems} from "./rust";
import type {Use} from "./use";
import {fileImports,standardFilePath,readerPath} from "./file-imports";
import {ref,type Ref,sameType,typeText} from "./record-schema";

export type FunctionInfo={
  item:Item;owner:string;params:{name:string;type:Ref;mutable:boolean}[];
  result:Ref;async:boolean;calls:Set<FunctionInfo>;
};
export type TestGroup={name:string;items:Item[]};
export type Peer={name:string;items:TextItems;spec?:string};
const primitives=new Set(["str","bool","String","Vec","Ok","Err","Result","Box","usize","i32","u32","std"]);

export const stringType=(t:Ref)=>t.name==="str"||t.name==="string";
export const numeric=(t:Ref)=>["usize","i32","u32","u8","number"].includes(t.name);
export function compatible(a:Ref,b:Ref):boolean{
  if(sameType(a,b)||b.name==="never"||stringType(a)&&stringType(b))return true;
  if(numeric(a)&&numeric(b))return a.name==="number"||b.name==="number";
  if(a.name==="[]"&&b.name==="Vec")return compatible(a.args[0],b.args[0]);
  if(a.name==="Box")return compatible(a.args[0],b);
  if((a.name==="Error"||a.name==="std.error.Error")&&stringType(b))return true;
  return a.name===b.name&&a.args.length===b.args.length&&a.args.every((p,i)=>compatible(p,b.args[i]));
}
export function requireType(actual:Ref,expected:Ref){
  if(!compatible(expected,actual))throw SyntaxError("E0308 expected "+typeText(expected)+", got "+typeText(actual));
}
export function tsType(t:Ref):string {
  if(t.name==="()")return "["+t.args.map(tsType).join(", ")+"]";
  if(t.name==="VecDeque")return "$Deque<"+tsType(t.args[0])+">";
  if(t.name==="bool")return "boolean";
  if(numeric(t))return "number";
  if(t.name==="[]")return tsType(t.args[0])+"[]";
  return t.name+(t.args.length?"<"+t.args.map(tsType).join(", ")+">":"");
}

function testModule(g:Groups,body:Row){
  const functions:Row=[];
  for(let i=0;i<body.length;){
    if(body.slice(i,i+5).join("")==="usesuper::*;"){i+=5;continue;}
    if(body[i]!=="#"||g.body(body[i+1]).join("")!=="test"||body[i+2]!=="fn"||
       !body[i+4]?.startsWith("(")||g.body(body[i+4]).length||!body[i+5]?.startsWith("{"))
      throw SyntaxError("unsupported inline test declaration");
    functions.push(...body.slice(i+2,i+6));
    i+=6;
  }
  return functions;
}

export function textItems(source:string,cfg:ReadonlySet<string>){
  const g=new Groups(source);
  const suites:{name:string;body:Row}[]=[];
  for(let i=0;i<g.root.length;i++){
    if(g.root[i]!=="#"||g.root[i+2]!=="mod"||!g.root[i+4]?.startsWith("{"))continue;
    if(g.flat([g.root[i+1]]).join("")!=="[cfg(test)]")continue;
    const body=testModule(g,g.body(g.root[i+4]));
    suites.push({name:ident(g.root[i+3]),body:g.flat(body)});
    g.root.splice(i--,5);
  }
  if(g.root.includes("#")){
    const ready=configuredItems(g.flat(),cfg);
    if(ready.inactive)throw SyntaxError("inactive text module");
    g.regroup(ready.tokens);
  }
  const uses=fileImports(g);
  const items=new TextItems(g);
  for(const suite of suites){
    const group=new Groups("");
    group.regroup(suite.body);
    // Share the same balanced groups, so test expressions use precisely
    // the same calls and string-literal decoder as the exported functions.
    const append=(row:Row):Row=>row.map(t=>group.nodes.has(t)?g.add(t[0],append(group.body(t))):t);
    items.tests.push({name:suite.name,items:items.read(append(group.root),new Item("mod",suite.name,[]))});
  }
  items.uses=uses;
  return items;
}

export class TextItems extends SourceItems {
  uses:Use[]=[];
  readonly tests:TestGroup[]=[];
  readonly imports:Row=[];
  readonly aliases=new Map<string,string>();
  readonly signatures=new Map<string,FunctionInfo>();
  readonly fields=new Map<string,Map<string,Ref>>();
  readonly native=new Set<string>();
  readonly importedTypes=new Map<string,string>();
  path(parts:Row){
    if(parts[0]==="")return parts.slice(1).join("::");
    return [this.aliases.get(parts[0])??parts[0],...parts.slice(1)].join("::");
  }
  link(peer?:Peer){
    const local=new Set([...this.records.keys(),...this.functions.keys()]);
    for(const name of local)if(primitives.has(name)||this.records.has(name)&&this.functions.has(name))
      throw SyntaxError("ambiguous binding "+name);
    let group:{parent:string;names:Row}|undefined;
    const flush=()=>{
      if(!group)return;
      const {parent,names}=group;
      const bindings="{ "+names.join(", ")+" }";
      this.imports.push(peer?.spec&&parent===peer.name?"import "+bindings+" from "+JSON.stringify(peer.spec)+";":
        "const "+bindings+" = "+parent.replaceAll("::",".")+";");
      group=undefined;
    };
    for(const use of this.uses){
      const name=ident(use.local),path=this.path(use.path);
      if(use.glob||use.vis||use.extern||local.has(name)||this.aliases.has(name)||primitives.has(name))
        throw SyntaxError("unsupported or conflicting import "+name);
      this.aliases.set(name,path);
      if(path==="std::process"&&!use.renamed){
        // Bun supplies the same global process.exit. Preserve the use site
        // without shadowing it. Renamed imports still need a local binding.
        flush();
        this.native.add("file");
        this.imports.push("void std.process;");
        continue;
      }
      if(path==="std::error::Error"||path==="std::io::Error"){
        flush();
        this.imports.push("type "+name+" = string;");
        this.importedTypes.set(name,"Error");
        continue;
      }
      const key=path.split("::").at(-1)!,parent=path.slice(0,-key.length-2);
      if(path==="std::collections::VecDeque"){
        this.native.add("deque");
        flush();
        this.imports.push("const { VecDeque"+(name===key?"":": "+name)+" } = $collections;");
        continue;
      }
      if(readerPath(path)){
        this.native.add("reader");
        const file=key==="File";
        this.importedTypes.set(name,file?"$InputFile":"$Buffered");
        const lib=file?"$fs":"$ioLib";
        if(group?.parent!==lib){flush();group={parent:lib,names:[]};}
        group.names.push(name===key?key:key+": "+name);
        continue;
      }
      const fn=peer&&parent===peer.name?peer.items.signatures.get(key):undefined;
      if(fn?.item.vis==="pub")this.signatures.set(path,fn);
      else if(!standardFilePath(path))throw SyntaxError("unresolved text program import "+path);
      else this.native.add("file");
      if(group?.parent!==parent){flush();group={parent,names:[]};}
      const imported=peer?.spec&&parent===peer.name;
      group.names.push(name===key?key:key+(imported?" as ":": ")+name);
    }
    flush();
    for(const item of this.items){
      if(item.kind==="struct"){
        if(item.generics.length||item.traits.length)throw SyntaxError("unsupported record type");
        const fields=new Map<string,Ref>();
        for(const [name,row] of this.defs.get(item.name)!.fields)fields.set(name,this.readType(row));
        this.fields.set(item.name,fields);
      }else if(item.kind==="fn")this.declareFn(item,"");
      else if(item.kind==="impl"&&this.records.has(item.name)&&!item.traits.length){
        for(const method of item.methods)this.declareFn(method,item.name);
      }else throw SyntaxError("unsupported text program item "+item.kind);
    }
  }
  private declareFn(item:Item,owner:string){
    const key=owner?owner+"::"+item.name:item.name;
    if(this.signatures.has(key)||item.generics.length)throw SyntaxError("unsupported function declaration "+key);
    const params=item.params.map(p=>{
      const arg=parameter(p);
      if(!arg)throw SyntaxError("unsupported parameter "+p.join(" "));
      return {...arg,name:ident(arg.name),type:this.readType(arg.type,owner)};
    });
    this.signatures.set(key,{item,owner,params,result:this.readType(item.result,owner),async:false,calls:new Set()});
  }
  readType(row:Row,owner=""):Ref{
    if(!row.length)return ref("void");
    if(row[0]==="&")row=row.slice(row[1]?.startsWith("'")?2:1);
    if(row[0]==="dyn")row=row.slice(1);
    if(row.join("")==="std::error::Error")return ref("std.error.Error");
    if(row.join("")==="std::io::Error")return ref("string");
    if(row.length===1){
      const name=row[0];
      if(name.startsWith("(")&&!this.g.body(name).length)return ref("void");
      if(name.startsWith("("))return ref("()",parts(this.g.body(name)).map(p=>this.readType(p,owner)));
      if(name.startsWith("["))return ref("[]",[this.readType(this.g.body(name))]);
      if(name==="Self"&&owner)return ref(owner);
      if(name==="String")return ref("string");
      if(name==="char")return ref("str");
      const imported=this.importedTypes.get(name);
      if(imported&&imported!=="Error")return ref(imported);
      if(name==="str"||name==="bool"||numeric(ref(name))||this.records.has(name)||this.importedTypes.has(name))return ref(name);
    }
    if(row[1]==="<"&&close(row,1)===row.length-1){
      const args=parts(row.slice(2,-1)).map(p=>this.readType(p,owner));
      if(row[0]==="Vec"&&args.length===1)return ref("Vec",args);
      if(this.aliases.get(row[0])==="std::collections::VecDeque"&&args.length===1)return ref("VecDeque",args);
      if(row[0]==="Result"&&args.length===2||row[0]==="Box"&&args.length===1){
        this.native.add("result");
        return ref(row[0],args);
      }
    }
    throw SyntaxError("unsupported text program type "+row.join(" "));
  }
}
