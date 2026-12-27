// Resolve the source declaration before assigning a host implementation.
// This includes grouped imports, renamed types and std's prelude.
import {parametersAt,parts,type Row} from "./item-syntax";
import {pathAt,typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {ref,typeText,type Ref} from "./record-schema";
import {hostCfg,groupEnd} from "./rust";
import type {Use} from "./use";
import type {CallerSites} from "./host-location";

const paths=new Map([
  ["std::panic::Location","Location"],["core::panic::Location","Location"],
  ["core::panic::location::Location","Location"],
  ["std::os::unix::process::CommandExt","CommandExt"],
  ["std::ffi::OsString","OsString"],["std::ffi::os_str::OsString","OsString"],
  ["std::fs","fs"],["std::env","env"],["std::path","path"],["std::process","process"],
  ["std::path::Path","Path"],["std::path::PathBuf","PathBuf"],
  ["std::process::Command","Command"],["std::process::Stdio","Stdio"],
]);
export type Parameter={name:string;type:Ref;mutable:boolean};
export type Signature={params:Parameter[];result:Ref};

export class HostTypes {
  readonly imports=new Map<string,string>();
  readonly functions=new Map<string,Signature>();
  readonly locals=new Set<string>();
  used=false;
  rows=false;
  generators=false;
  locations?:CallerSites;
  constructor(readonly scope:RecordScope,uses:Use[],readonly env:ReadonlyMap<string,string>,
              readonly cfg:ReadonlySet<string>=hostCfg()){
    for(const use of uses){
      const b=scope.find(use.path),key=b?.external&&paths.get(b.external);
      if(!key||this.imports.has(use.local)||scope.find([use.local])?.external!==b?.external)
        throw SyntaxError("expected an unambiguous std import");
      this.use(key,typeName(use.local));
    }
  }
  use(name:string,local=name){
    const old=this.imports.get(local);
    if(old&&name!==old)throw SyntaxError("conflicting host import "+local);
    this.imports.set(local,name);
    return local;
  }
  binding(name:string){
    name=typeName(name);
    if(["undefined","await","yield","let","static"].includes(name))throw SyntaxError("reserved binding "+name);
    this.locals.add(name);
    return name;
  }
  render(){
    const parts:Row=[];
    for(const [local,name] of this.imports){
      if(this.locals.has(local))throw SyntaxError("shadowed host binding "+local);
      parts.push((name==="CommandExt"||name==="Iterator"?"type ":"")+(local===name?name:name+" as "+local));
    }
    return 'import { '+parts.join(", ")+' } from "@rc2ts/host";';
  }
  prelude(name:string){
    if(!(name==="str"||name==="bool"?this.scope.primitive(name):this.scope.prelude(name)))
      throw SyntaxError("unexpected std binding "+name);
    return this.use(name);
  }
  // TypeScript uses a named import for a fully-qualified type. An explicit
  // use alias also applies to the value namespace of associated functions.
  type(t:Ref):string{
    if(t.name==="Location"&&this.locations)return this.locations.alias+"<'static'>";
    if(t.name==="Iterator"&&this.generators)return this.prelude("Iterator")+"<"+this.type(t.args[0])+">";
    const local=(t:Ref):Ref=>{
      const name=t.name;
      if(name==="u32"&&(this.locations||this.generators))return ref("number");
      if(name==="[]"||name==="()")return ref(name,t.args.map(local));
      const alias=[...this.imports].find(([,key])=>key===name)?.[0];
      return ref(alias??this.use(name),t.args.map(local));
    };
    return typeText(local(t));
  }
  readResult(row:Row):Ref{
    if(this.generators&&row.join(" ")==="impl Iterator < Item = u32 >"&&this.scope.primitive("u32")&&this.scope.prelude("Iterator"))
      return ref("Iterator",[ref("u32")]);
    return this.read(row);
  }
  read(row:Row):Ref{
    if(!row.length)return ref("void");
    if((this.locations||this.generators)&&row.length===1&&row[0]==="u32"&&this.scope.primitive("u32"))return ref("u32");
    if(this.locations&&row.join(" ")==="& ' static "+this.locations.alias+" < ' static >")return ref("Location");
    if(row[0]==="("&&groupEnd(row,0)===row.length){
      const fields=parts(row.slice(1,-1));
      if(fields.length<2)throw SyntaxError("expected tuple type");
      return ref("()",fields.map(p=>this.read(p)));
    }
    const start=row[0]!=="&"?0:row[1]==="mut"?2:1;
    if(start===1&&row[1]==="["&&groupEnd(row,1)===row.length){
      const item=this.read(row.slice(2,-1));
      if(!["String","str"].includes(item.name))throw SyntaxError("expected a string slice");
      return ref("[]",[item]);
    }
    const {path,end}=pathAt(row,start);
    const {params,end:after}=parametersAt(row,end);
    if(after!==row.length)throw SyntaxError("unexpected tokens after host type");
    if(path.length===1&&["String","bool","str","Vec","Option"].includes(path[0])){
      const name=path[0],container=name==="Vec"||name==="Option";
      if(start!==(name==="str"?1:0)||params.length!==Number(container))
        throw SyntaxError("invalid host type "+name);
      if(this.rows&&name==="Vec"){
        if(!this.scope.prelude(name))throw SyntaxError("shadowed Vec");
        this.use("RowVec","Vec");
        return ref("RowVec",params.map(arg=>this.read(arg)));
      }
      this.prelude(name);
      const args=params.map(arg=>this.read(arg));
      if(name==="Option"&&args[0].name==="Option")throw SyntaxError("nested option requires a tag");
      return ref(name,args);
    }
    const b=this.scope.find(path),key=b?.external&&paths.get(b.external);
    if(params.length||!key||!(key==="Command"&&start===2||key==="Path"&&start===1||["PathBuf","OsString"].includes(key)&&!start))
      throw SyntaxError("unsupported std type "+path.join("::"));
    return ref(key);
  }
}
