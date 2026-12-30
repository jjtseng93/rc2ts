// Resolve declarations before projecting their values to the scalar IR.
// Function headers, field definitions and imports share the source grammar.
import {Groups,RecordDef,addField,fieldIndex} from "./source-groups";
import {identifierToken} from "./rust-tokens";
import {functionHeader,parameter,receiver,parts,takeLocalFunctions,type Row} from "./item-syntax";
import {standardFilePath,fileImports,fileType,standardType} from "./file-imports";
import {FileCall,ProgramRuntime} from "./program-args";
import {orderParameter,orderedSlice,orderedArgument} from "./ordered-slices";

export const str="&str",size="usize",vector="Vec<&str>",deque="VecDeque<&str>";
export const pathRef="&Path",metadata="std::fs::Metadata";
export function vectorOf(element:string){
  if(element==="integer")element="i32";
  need(element===str||element==="i32"||element==="u32"||element===size||element==="bool"||element==="u8","unsupported vector element "+element);
  return "Vec<"+element+">";
}
export function elementOf(ty:string){
  if(ty==="Args"||ty==="argv")return str;
  return ty.startsWith("Vec<")?ty.slice(4,-1):"";
}
export function need(ok:unknown,message:string):asserts ok{
  if(!ok)throw SyntaxError(message);
}
export function abi(ty:string){
  if(ty==="PathBuf"||ty===pathRef||ty==="Bytes")return str;
  return ty===str||ty==="bool"||ty==="i32"||ty==="u32"||ty==="f64"||ty==="()"?ty:size;
}
export class FileFunction {
  readonly nested=new Map<string,FileFunction>();
  parent?:FileFunction;
  readonly params=new Map<string,string>();
  readonly mutable=new Set<string>();
  readonly borrowed=new Map<string,string>();
  private readonly instances=new Map<string,FileFunction>();
  result="()";
  constructor(readonly name:string,readonly symbol:string,readonly owner:string,readonly visible:boolean,
    readonly body:Row,readonly argumentsList:Row[],readonly output:Row,readonly bound="",private readonly unit?:FileItems){}

  // Queue only requested instances, in the unit that owns the body and
  // its names. Register the symbol before lowering a recursive invocation.
  specialize(actual:Row){
    if(!this.bound)return this;
    let element="",i=0;
    for(const ty of this.params.values()){
      const arg=actual.at(i++)!;
      if(ty==="$Ord")element=orderedArgument(element,arg);
      if(ty==="Vec<$Ord>")element=orderedArgument(element,elementOf(arg));
    }
    need(this.unit&&element,"E0282 cannot infer "+this.bound);
    if(element==="integer")element="i32";
    const cached=this.instances.get(element);
    if(cached)return cached;
    const instance=new FileFunction(this.name,this.symbol+"_"+element,this.owner,this.visible,this.body,this.argumentsList,this.output);
    instance.parent=this.parent;
    for(const [name,child] of this.nested)instance.nested.set(name,child);
    for(const [name,ty] of this.params)instance.params.set(name,ty.replace("$Ord",element));
    for(const name of this.mutable)instance.mutable.add(name);
    for(const [name,borrow] of this.borrowed)instance.borrowed.set(name,borrow);
    instance.result=this.result.replace("$Ord",element);
    this.instances.set(element,instance);
    this.unit.local.push(instance);
    return instance;
  }
}
export class FileItems {
  readonly defs=new Map<string,RecordDef>();
  private readonly exported=new Map<string,Set<string>>();
  private readonly externalFields=new Map<string,Map<string,string>>();
  readonly imports=new Map<string,string>();
  readonly functions=new Map<string,FileFunction>();
  readonly local:FileFunction[]=[];
  readonly constructors=new Map<string,string>();
  readonly tuples=new Map<string,Row>();
  constructor(readonly g:Groups,readonly runtime:ProgramRuntime,readonly tag:string){
    if(!(g instanceof Groups)||!(runtime instanceof ProgramRuntime))throw TypeError("expected program input");
  }
  private declarations(row:Row,owner:string,parent?:FileFunction){
    for(let i=0;i<row.length;){
      if(!owner&&row[i]==="#"&&row[i+2]==="mod"&&row[i+4]?.startsWith("{")&&
         this.g.flat([row[i+1]]).join("")==="[cfg(test)]"){
        i+=5;
        continue;
      }
      const pub=row[i]==="pub";
      if(pub)i++;
      const name=row[i+1],body=row[i+2];
      if(!owner&&row[i]==="struct"&&identifierToken(name)&&body?.startsWith("{")){
        need(!this.defs.has(name),"duplicate struct "+name);
        const def=new RecordDef(name);
        const visible=new Set<string>();
        for(const field of parts(this.g.body(body))){
          if(field[0]==="pub")visible.add(field[1]);
          addField(def,field,body);
        }
        if(pub)this.exported.set(name,visible);
        this.defs.set(name,def);
        this.constructors.set(name,this.tag+"record"+this.constructors.size);
        i+=3;
      }else if(!owner&&row[i]==="impl"&&!pub&&identifierToken(name)&&body?.startsWith("{")){
        this.declarations(this.g.body(body),name);
        i+=3;
      }else{
        const header=functionHeader(row,i,this.g);
        need(header&&row.at(header.body)?.startsWith("{"),"unsupported file program item "+row[i]);
        const bound=orderParameter(header.generics,header.predicates);
        need(!bound||!owner&&name!=="main","unsupported generic method or entry point");
        const path=owner?owner+"::"+name:name;
        const scope=parent?parent.nested:this.functions;
        need(!scope.has(path),"duplicate function "+path);
        const symbol=path==="main"&&!parent&&!this.tag&&header.result[0]!=="Result"?"main":this.runtime.filePrefix+this.tag+"fn"+this.local.length+"_"+name;
        const fn=new FileFunction(path,symbol,owner,pub,this.g.body(String(row.at(header.body))),header.params,header.result,bound,this);
        fn.parent=parent;
        scope.set(path,fn);
        this.local.push(fn);
        if(fn.body.includes("fn"))this.declarations(takeLocalFunctions(this.g,fn.body),"",fn);
        i=header.body+1;
      }
    }
  }
  type(row:Row,owner=""):string{
    if(!Array.isArray(row))throw SyntaxError("invalid type tokens");
    if(!row.length)return "()";
    if(row[0]==="&")row=row.slice(row[1]?.startsWith("'")?2:1);
    row=fileType(row,this.imports);
    const head=row[0];
    if(row.length===1||row[1]==="::"){
      const path=(this.imports.get(head)??head)+row.slice(1).join("");
      if(path==="std::path::PathBuf")return "PathBuf";
      if(path==="std::path::Path")return pathRef;
      if(path===metadata)return metadata;
    }
    if(row.length===1){
      if(head==="Self"&&owner)return owner;
      if(this.imports.get(head)==="std::fs::File")return "File";
      if(head==="u8")return "u8";
      if(head==="String"||head==="str"||head==="char")return str;
      if(head==="usize"||head==="i32"||head==="u32"||head==="f64"||head==="bool"||this.defs.has(head))return head;
      if(head.startsWith("(")){
        const inner=this.g.body(head);
        if(!inner.length)return "()";
        if(!inner.includes(","))return this.type(inner,owner);
        const types:Row=[];
        for(const field of parts(inner))types.push(this.type(field,owner));
        return this.tuple(types);
      }
      if(head.startsWith("[")){
        const element=this.type(this.g.body(head));
        return element==="u8"?"Bytes":vectorOf(element);
      }
    }
    if(row[1]==="<"&&row.at(-1)===">"){
      const params=parts(row.slice(2,-1));
      if(head==="Vec"&&params.length===1)return vectorOf(this.type(params[0]));
      if(this.imports.get(head)==="std::collections::VecDeque"&&params.length===1&&this.type(params[0])===str)return deque;
      if(head==="Result"&&params.length===2){
        const error=params[1],trait=this.imports.get(error[3]);
        const qualified=error.length===9&&error[3]==="std"&&error[4]==="::"&&error[5]==="error"&&
          error[6]==="::"&&error[7]==="Error"&&error[8]===">";
        const boxed=error[0]==="Box"&&error[1]==="<"&&error[2]==="dyn"&&
          (qualified||error.length===5&&trait==="std::error::Error"&&error[4]===">");
        need(boxed||this.type(error)===str,"unsupported Result error type");
        return "Result:"+this.type(params[0],owner);
      }
    }
    throw SyntaxError("unknown file program type "+row.join(" "));
  }
  tuple(types:Row){
    const name="("+types.join(",")+")";
    if(!this.tuples.has(name)){
      const key=this.tag+"tuple"+this.tuples.size;
      this.tuples.set(name,types);
      this.constructors.set(name,key);
      this.layout(key,types);
    }
    return name;
  }
  private layout(key:string,types:Row){
    const slots:Row=[];
    const prefix=this.runtime.filePrefix+key;
    for(const type of types){
      need(type!=="()","unsupported unit field");
      const ty=abi(type),field=prefix+"_"+slots.length;
      this.runtime.fileCalls.set(field,new FileCall([size],ty));
      this.runtime.fileCalls.set(field+"_set",new FileCall([size,ty],"()"));
      slots.push(ty);
    }
    this.runtime.fileRecords.set(key,slots);
    this.runtime.fileCalls.set(prefix,new FileCall(slots,size));
  }
  fieldType(record:string,name:string){
    const tuple=this.tuples.get(record);
    if(tuple){
      need(/^(0|[1-9][0-9]*)$/.test(name)&&Number(name)<tuple.length,"E0609 invalid tuple index "+name);
      return tuple.at(Number(name))!;
    }
    const foreign=this.externalFields.get(record);
    if(foreign instanceof Map){
      const ty=foreign.get(name);
      need(ty,"E0616 private or unknown field "+record+"."+name);
      return ty;
    }
    const row=this.defs.get(record)?.fields.get(name);
    need(row,"E0609 unknown field "+record+"."+name);
    return this.type(row);
  }
  fieldName(record:string,name:string){
    if(this.tuples.has(record)){
      this.fieldType(record,name);
      return this.constructors.get(record)+"_"+name;
    }
    const def=this.defs.get(record);
    need(def&&def.fields.has(name),"E0609 unknown field "+record+"."+name);
    return this.constructors.get(record)+"_"+fieldIndex(def,name);
  }
  private signatures(){
    for(const [name,def] of this.defs){
      if(this.externalFields.has(name))continue;
      const key=this.constructors.get(name)!;
      const types:Row=[];
      for(const row of def.fields.values())types.push(this.type(row));
      this.layout(key,types);
    }
    for(const fn of this.local){
      need(!fn.owner||this.defs.has(fn.owner),"unknown impl target "+fn.owner);
      for(const row of fn.argumentsList){
        const recv=fn.owner&&!fn.params.size?receiver(row):undefined;
        if(recv){
          fn.params.set("self",fn.owner);
          if(recv.mutable)fn.mutable.add("self");
          continue;
        }
        const arg=parameter(row);
        need(arg&&!fn.params.has(arg.name),"invalid parameter in "+fn.name);
        const slice=orderedSlice(this.g,arg.type,fn.bound);
        if(slice){
          fn.params.set(arg.name,slice===fn.bound?"Vec<$Ord>":vectorOf(slice));
          fn.borrowed.set(arg.name,arg.type.includes("mut")?"&mut":"&");
        }else fn.params.set(arg.name,fn.bound&&arg.type.length===1&&arg.type[0]===fn.bound?"$Ord":this.type(arg.type,fn.owner));
        if(arg.mutable)fn.mutable.add(arg.name);
      }
      fn.result=fn.bound&&fn.output.length===1&&fn.output[0]===fn.bound?"$Ord":this.type(fn.output,fn.owner);
    }
  }
  private bind(module:FileItems,key:string,path:string,local:string){
    if(!(module instanceof FileItems))throw TypeError("expected file module");
    const fn=module.functions.get(key);
    // A tuple crosses a module boundary with the layout chosen by the
    // owner. Register it before projecting fields in the caller.
    for(const [name,slots] of module.tuples){
      if(this.tuples.has(name))continue;
      this.tuples.set(name,slots);
      this.constructors.set(name,module.constructors.get(name)!);
    }
    if(fn instanceof FileFunction&&fn.visible&&!fn.owner){
      this.functions.set(path,fn);
      return;
    }
    const fields=module.exported.get(key),def=module.defs.get(key);
    need(def&&fields,"E0603 private or unresolved import "+path);
    const types=new Map<string,string>();
    for(const name of fields)types.set(name,module.fieldType(key,name));
    this.externalFields.set(local,types);
    this.defs.set(local,def);
    this.constructors.set(local,module.constructors.get(key)!);
    for(const method of module.local){
      if(method.owner!==key||!method.visible)continue;
      const suffix=method.name.slice(key.length);
      let imported=method;
      if(key!==local){
        imported=new FileFunction(local+suffix,method.symbol,local,true,method.body,method.argumentsList,method.output);
        for(const [name,ty] of method.params)imported.params.set(name,ty===key?local:ty);
        for(const name of method.mutable)imported.mutable.add(name);
        for(const [name,borrow] of method.borrowed)imported.borrowed.set(name,borrow);
        imported.result=method.result===key?local:method.result;
      }
      this.functions.set(path+suffix,imported);
      this.functions.set(local+suffix,imported);
    }
  }
  load(input:string,modules?:Map<string,FileItems>,bindings?:Map<string,string>){
    const uses=fileImports(this.g);
    this.declarations(this.g.root,"");
    if(bindings&&modules)for(const [path,id] of bindings){
      if(!path.includes("::"))continue;
      const module=modules.get(id),key=path.split("::").at(-1)!;
      need(module&&module.functions.has(key),"E0425 unknown function "+path);
      this.bind(module,key,path,key);
    }
    let sibling:FileItems|undefined;
    let crate="";
    for(const use of uses){
      const local=use.local,original=use.path.join("::").replace(/^::/,"");
      const path=standardType(original)||original;
      if(path==="Write"&&!use.vis&&!use.glob)continue;
      need(!use.glob&&!this.imports.has(local)&&local!=="std"&&!this.functions.has(local)&&!this.defs.has(local),
        "conflicting file import "+local);
      if(!standardFilePath(path)&&path!=="std::error::Error"&&path!=="std::io::Error"&&path!=="String"&&path!=="Vec"){
        const segments=path.split("::");
        const parent=bindings?.get(local);
        if(parent&&modules){
          const module=modules.get(parent);
          need(module,"unresolved module "+parent);
          this.bind(module,segments[segments.length-1],path,local);
          this.imports.set(local,path);
          continue;
        }
        need(!this.tag&&segments.length===2&&segments[0]!=="std","unresolved file import "+path);
        if(!sibling){
          const lib=this.runtime.loadLibrary?.(input,segments[0]);
          need(lib,"unresolved library "+segments[0]);
          crate=lib.name;
          this.runtime.fileDependencies.push(lib.manifest,lib.file);
          sibling=new FileItems(new Groups(lib.source),this.runtime,"lib_");
          sibling.load("");
        }
        need(crate===segments[0],"unresolved library "+path);
        this.bind(sibling,segments[1],path,local);
      }
      this.imports.set(local,path);
    }
    this.signatures();
    return sibling;
  }
}
