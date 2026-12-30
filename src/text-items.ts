// Declarations shared by standalone text programs and their local library.
// Resolve the Rust binding first. A method named read_to_string on a user
// type must never accidentally acquire access to the host file system.
import {Groups} from "./source-groups";
import {SourceItems,Item,ident,parts,close,type Row} from "./source-items";
import {parameter,receiver,takeLocalFunctions} from "./item-syntax";
import {configuredItems} from "./rust";
import type {Use} from "./use";
import {fileImports,standardFilePath,readerPath,fileType,standardCall,standardType} from "./file-imports";
import {ref,type Ref,sameType,typeText} from "./record-schema";
import {orderParameter,orderedSlice} from "./ordered-slices";
import {TestInputs} from "./text-test-imports";

export type FunctionInfo={
  item:Item;owner:string;params:{name:string;type:Ref;mutable:boolean}[];
  result:Ref;async:boolean;calls:Set<FunctionInfo>;receiver?:{mutable:boolean;borrow:boolean};
  parent?:FunctionInfo;nested?:Map<string,FunctionInfo>;
  bound?:string;inputs?:TestInputs;
};
export function localFunction(fn:FunctionInfo|undefined,name:string):FunctionInfo|undefined{
  while(fn){
    const found=fn.nested?.get(name);
    if(found)return found;
    fn=fn.parent;
  }
}
export function methodName(item:Item){return item.name.replace(/^\$/,"");}
export type TestGroup={name:string;items:Item[];inputs?:TestInputs};
export type Peer={name:string;items:TextItems;spec?:string};
const primitives=new Set(["str","bool","String","Vec","Ok","Err","Result","Box","usize","i32","u32","f64","std"]);

export const stringType=(t:Ref)=>t.name==="str"||t.name==="string"||t.name==="char";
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
type TextRef=Ref&{spelling?:string};
export function tsType(t:TextRef):string {
  if(t.name==="()")return "["+t.args.map(tsType).join(", ")+"]";
  if(t.name==="VecDeque")return "$Deque<"+tsType(t.args[0])+">";
  if(t.name==="[]")return t.args[0].name==="u8"?"Uint8Array":tsType(t.args[0])+"[]";
  return (t.spelling??t.name)+(t.args.length?"<"+t.args.map(tsType).join(", ")+">":"");
}

function testModule(g:Groups,body:Row,inputs:TestInputs){
  const functions:Row=[];
  for(let i=0;i<body.length;){
    if(body.slice(i,i+5).join("")==="usesuper::*;"){i+=5;continue;}
    if(body[i]==="use"){i=inputs.read(g,body,i);continue;}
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
  const suites:{name:string;body:Row;inputs:TestInputs}[]=[];
  for(let i=0;i<g.root.length;i++){
    if(g.root[i]!=="#"||g.root[i+2]!=="mod"||!g.root[i+4]?.startsWith("{"))continue;
    if(g.flat([g.root[i+1]]).join("")!=="[cfg(test)]")continue;
    const inputs=new TestInputs();
    const body=testModule(g,g.body(g.root[i+4]),inputs);
    suites.push({name:ident(g.root[i+3]),body:g.flat(body),inputs});
    g.root.splice(i--,5);
  }
  if(g.root.includes("#")){
    const ready=configuredItems(g.flat(),cfg);
    if(ready.inactive)throw SyntaxError("inactive text module");
    g.regroup(ready.tokens);
  }
  const free:Row[]=[];
  const uses=fileImports(g,free);
  const items=new TextItems(g);
  if(free.length)items.tests.push({name:"",items:items.read(free.flat(),new Item("mod","",[]))});
  for(const suite of suites){
    const group=new Groups("");
    group.regroup(suite.body);
    // Share the same balanced groups, so test expressions use precisely
    // the same calls and string-literal decoder as the exported functions.
    const append=(row:Row):Row=>row.map(t=>group.nodes.has(t)?g.add(t[0],append(group.body(t))):t);
    items.tests.push({name:suite.name,items:items.read(append(group.root),new Item("mod",suite.name,[])),inputs:suite.inputs});
  }
  items.uses=uses;
  return items;
}

export class TextItems extends SourceItems {
  uses:Use[]=[];
  readonly tests:TestGroup[]=[];
  readonly imports:Row=[];
  readonly aliases=new Map<string,string>();
  readonly qualified=new Map<string,string>();
  readonly signatures=new Map<string,FunctionInfo>();
  readonly fields=new Map<string,Map<string,Ref>>();
  readonly native=new Set<string>();
  readonly importedTypes=new Map<string,string>();
  stringBinding="$String";
  writeBinding="$writeHex";
  path(parts:Row){
    if(parts[0]==="")return parts.slice(1).join("::");
    return standardCall([this.aliases.get(parts[0])??parts[0],...parts.slice(1)].join("::"));
  }
  link(peer?:Peer,bindings?:Map<string,Peer>){
    const local=new Set([...this.records.keys(),...this.functions.keys()]);
    for(const name of local)if(primitives.has(name)||this.records.has(name)&&this.functions.has(name))
      throw SyntaxError("ambiguous binding "+name);
    const modules=new Set<string>();
    if(bindings)for(const [path,dep] of bindings){
      if(!path.includes("::"))continue;
      const pieces=path.split("::"),key=pieces.pop()!,fn=dep.items.signatures.get(key);
      if(fn?.item.vis!=="pub")throw SyntaxError("E0603 private or unknown function "+path);
      const alias=pieces.length===1&&!["crate","self","super"].includes(pieces[0])?pieces[0]:dep.name;
      if(!modules.has(alias)){
        if(local.has(alias))throw SyntaxError("conflicting module "+alias);
        modules.add(alias);
        if(dep.spec)this.imports.push("import * as "+alias+" from "+JSON.stringify(dep.spec)+";");
        else if(alias!==dep.name)this.imports.push("const "+alias+" = "+dep.name+";");
      }
      this.signatures.set(path,fn);
      this.qualified.set(path,alias+"."+key);
    }
    let group:{parent:string;names:Row;spec?:string;direct?:boolean}|undefined;
    const flush=()=>{
      if(!group)return;
      const {parent,names,spec}=group;
      const bindings="{ "+names.join(", ")+" }";
      this.imports.push(spec?"import "+bindings+" from "+JSON.stringify(spec)+";":
        group.direct&&names.length===1?"const "+names[0]+" = std."+names[0]+";":
        "const "+bindings+" = "+parent.replaceAll("::",".")+";");
      group=undefined;
    };
    for(const use of this.uses){
      const name=ident(use.local),source=this.path(use.path),builtin=standardType(source),path=builtin||source;
      if(use.glob||use.vis||use.extern||local.has(name)||this.aliases.has(name)||primitives.has(name)&&builtin!==name)
        throw SyntaxError("unsupported or conflicting import "+name);
      this.aliases.set(name,path);
      if(builtin){
        flush();
        if(builtin!=="Write")this.native.add("alloc");
        if(builtin==="String"){
          this.stringBinding=name==="String"?"$Str":name;
          this.imports.push("const { String: "+this.stringBinding+" } = alloc.string;");
        }else if(builtin==="Write"){
          this.native.add("bytes");
          this.writeBinding="write";
          this.imports.push("const { write } = core.fmt.Write;");
        }else if(builtin==="Vec"&&name!=="Vec")this.imports.push("const { Vec: "+name+" } = alloc.vec;");
        continue;
      }
      if(path==="std::env"||path.startsWith("std::env::"))this.native.add("env");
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
      if(path==="std::path"||path==="std::path::Path"||path==="std::path::PathBuf"||
         path==="std::fs::metadata"||path==="std::fs::Metadata"){
        flush();
        this.native.add("path");
        this.native.add("file");
        if(key==="Metadata"||key==="Path"||key==="PathBuf")this.importedTypes.set(name,key==="PathBuf"?key:"$"+key);
        this.imports.push("const "+name+" = $"+key+";");
        continue;
      }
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
      const dependency=bindings?.get(name)??(peer&&parent===peer.name?peer:undefined);
      const from=dependency?.name??parent;
      if(dependency){
        const source=dependency.items,fn=source.signatures.get(key),record=source.records.get(key);
        if(fn?.item.vis==="pub")this.signatures.set(path,fn);
        else if(record?.vis==="pub"){
          const fields=new Map<string,Ref>();
          for(const field of parts(record.body)){
            if(field[0]==="pub")fields.set(field[1],source.fields.get(key)!.get(field[1])!);
          }
          this.fields.set(name,fields);
          this.importedTypes.set(name,name);
          for(const method of record.methods){
            if(method.vis!=="pub")continue;
            const methodKey=methodName(method);
            const def=source.signatures.get(key+"::"+methodKey)!;
            const signature=def.result.name===key&&key!==name?{...def,result:ref(name)}:def;
            this.signatures.set(path+"::"+methodKey,signature);
          }
          if(!dependency.spec)this.imports.push("type "+name+" = "+from+"."+key+";");
        }else throw SyntaxError("unresolved or private item "+path);
      }else if(!standardFilePath(path))throw SyntaxError("unresolved text program import "+path);
      else this.native.add("file");
      if(group?.parent!==from){flush();group={parent:from,names:[],spec:dependency?.spec,direct:from==="std"&&!use.renamed};}
      group.names.push(name===key?key:key+(dependency?.spec?" as ":": ")+name);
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
  private declareFn(item:Item,owner:string,parent?:FunctionInfo){
    const key=owner?owner+"::"+methodName(item):item.name;
    const scope=parent?parent.nested!:this.signatures;
    const bound=orderParameter(item.generics);
    if(scope.has(key)||bound&&(owner||key==="main"))throw SyntaxError("unsupported function declaration "+key);
    const recv=owner&&item.params.length?receiver(item.params[0]):undefined;
    const params=item.params.slice(recv?1:0).map(p=>{
      const arg=parameter(p);
      if(!arg)throw SyntaxError("unsupported parameter "+p.join(" "));
      const slice=orderedSlice(this.g,arg.type,bound);
      if(slice){
        this.native.add("file");
        return {name:ident(arg.name),type:ref("$Slice",[ref(slice)]),mutable:arg.type.includes("mut")};
      }
      const type=bound&&arg.type.length===1&&arg.type[0]===bound?ref(bound):this.readType(arg.type,owner);
      return {...arg,name:ident(arg.name),type};
    });
    const result=bound&&item.result.length===1&&item.result[0]===bound?ref(bound):this.readType(item.result,owner);
    const fn:FunctionInfo={item,owner,params,result,bound,async:false,calls:new Set(),receiver:recv,parent};
    scope.set(key,fn);
    if(item.body.includes("fn")){
      fn.nested=new Map();
      for(const child of this.read(takeLocalFunctions(this.g,item.body),item))this.declareFn(child,"",fn);
    }
  }
  readType(row:Row,owner=""):TextRef{
    if(!row.length)return ref("void");
    if(row[0]==="&")row=row.slice(row[1]?.startsWith("'")?2:1);
    if(row[0]==="dyn")row=row.slice(1);
    if(row[0]==="alloc"&&row[1]==="::"&&row[3]==="::"&&
       (row[2]==="string"&&row[4]==="String"||row[2]==="vec"&&row[4]==="Vec")){
      const type=this.readType(row.slice(4),owner);
      this.native.add("alloc");
      return {...type,spelling:row.slice(0,5).join("").replaceAll("::",".")};
    }
    row=fileType(row,this.aliases);
    if(row[1]==="::"){
      const path=this.path(row.filter(t=>t!=="::"));
      if(path==="std::path::Path"||path==="std::path::PathBuf"||path==="std::fs::Metadata"){
        this.native.add("path");
        this.native.add("file");
        return ref(path==="std::path::Path"?"$Path":path==="std::path::PathBuf"?"PathBuf":"$Metadata");
      }
    }
    if(row.join("")==="std::error::Error")return ref("std.error.Error");
    if(row.join("")==="std::io::Error")return ref("string");
    if(row.length===1){
      const name=row[0];
      if(name.startsWith("(")&&!this.g.body(name).length)return ref("void");
      if(name.startsWith("("))return ref("()",parts(this.g.body(name)).map(p=>this.readType(p,owner)));
      if(name.startsWith("["))return ref("[]",[this.readType(this.g.body(name))]);
      if(name==="Self"&&owner)return ref(owner);
      if(name==="String")return ref("string");
      if(name==="char")return ref("char");
      const imported=this.importedTypes.get(name);
      if(imported&&imported!=="Error")return ref(imported);
      if(name==="str"||name==="bool"||name==="f64"||numeric(ref(name))||this.records.has(name)||this.importedTypes.has(name))return ref(name);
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
