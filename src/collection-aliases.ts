// Resolve public collection aliases and their zero-argument constructors
// together. The inline module's super imports refer to the aliases above,
// so its implementations can retain the original calls to with_hasher.
import {sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {fixedTranscriber} from "./macro-transcribers";
import {MethodSyntax} from "./method-syntax";
import {pathAt,typeName} from "./record-fields";
import {declaration,type RecordBinding,type RecordIndex,type RecordScope} from "./record-index";
import {groupEnd,identifierToken,rustTokens,tsName} from "./rust";
import {readDirective,type Directives} from "./use";

type Collection={arity:number;builder:string};
type Imports=ReturnType<typeof uses>;
function check(ok:unknown,detail:string):asserts ok{
  if(!ok)throw SyntaxError("unsupported collection alias "+detail);
}
function uses(row:Row){
  const d:Directives={uses:[],modules:[]};
  for(let pos=0;pos<row.length;){
    const next=readDirective(row,pos,d);
    check(next>pos,"import");
    pos=next;
  }
  check(!d.modules.length&&d.uses.length&&d.uses.every(u=>!u.glob&&!u.extern&&!u.selfImport),"named imports");
  return d.uses;
}
function includes(tokens:Row,source:string){
  const expected=rustTokens(source);
  return tokens.some((v,i)=>v===expected[0]&&expected.every((t,j)=>t===tokens[i+j]));
}

// Native Map/Set storage suffices for construction. Check the selected
// package declarations before exposing the concrete 64-bit hasher.
function hashImports(scope:RecordScope,flags:ReadonlySet<string>,imports:Imports){
  const seen=new Set<string>();
  let owner:RecordScope|undefined;
  for(const u of imports){
    const b=scope.find(u.path),local=scope.find([u.local]);
    check(u.vis==="pub"&&b?.owner.registry==="rustc-hash-2.1.4"&&b.owner.id==="rustc_hash"&&
      (!owner||owner===b.owner)&&local?.owner===b.owner&&local.name===b.name&&
      u.local===b.name&&!seen.has(u.local)&&
      (b.kind==="struct"&&["FxBuildHasher","FxHasher"].includes(b.name)||b.kind==="type"&&(b.hashMap||b.hashSet)),u.local);
    seen.add(u.local);
    owner=b.owner;
  }
  check(owner&&seen.has("FxBuildHasher"),"hasher binding");
  verifyHashBuilder(owner,flags);
}
export function verifyHashBuilder(owner:RecordScope,flags:ReadonlySet<string>){
  const tokens=owner.packageTokens?.();
  check(owner.id==="rustc_hash"&&owner.registry==="rustc-hash-2.1.4"&&tokens&&flags.has("target_pointer_width=64")&&
    (flags.has("target_arch=aarch64")||flags.has("target_arch=x86_64"))&&
    !tokens.includes("write_str")&&!tokens.includes("write_length_prefix"),"hasher target");
  for(const source of [
    "pub type FxHashMap<K,V>=HashMap<K,V,FxBuildHasher>;",
    "pub type FxHashSet<V>=HashSet<V,FxBuildHasher>;",
    "pub struct FxBuildHasher;","pub struct FxHasher { hash:usize, }",
    "const K:usize=0xf1357aea2e62a9c5;","const SEED1:u64=0x243f6a8885a308d3;",
    "const SEED2:u64=0x13198a2e03707344;","const PREVENT_TRIVIAL_ZERO_COLLAPSE:u64=0xa4093822299f31d0;",
    "fn add_to_hash(&mut self,i:usize){ self.hash=self.hash.wrapping_add(i).wrapping_mul(K); }",
    "fn write(&mut self,bytes:&[u8]){self.write_u64(hash_bytes(bytes));}",
    "fn finish(&self)->u64{let hash=self.hash.rotate_left(26);hash as u64}",
    "impl BuildHasher for FxBuildHasher{type Hasher=FxHasher;fn build_hasher(&self)->FxHasher{FxHasher::default()}}"
  ])check(includes(tokens,source),source);
}
function parameters(row:Row){
  const args=parts(row);
  check(args.length&&row.at(-1)!==",","type parameters");
  return args.map(arg=>{
    if(arg.length===1)return typeName(arg[0]);
    check(arg.length===2&&arg[0]==="'","lifetime");
    return "$"+typeName(arg[1]);
  });
}
function generic(row:Row){
  check(row[0]==="<"&&row.at(-1)===">","generic arguments");
  return parameters(row.slice(1,-1));
}
function show(args:Row){return "<"+args.join(", ")+">";}

function dependency(scope:RecordScope,path:Row){
  const b=scope.find(path),key=path.join("::");
  if(key==="std::collections::hash_map::Entry"){
    check(b?.kind==="enum"&&b.external==="std::collections::hash::map::Entry",key);
    return 0;
  }
  const tokens=b?.owner.packageTokens?.();
  check(b&&b.name===path.at(-1)&&b.owner.registry==="indexmap-2.14.2"&&tokens,key);
  if(key==="indexmap::map::Entry"){
    check(b.kind==="enum"&&b.owner.id==="indexmap::map::entry"&&includes(tokens,
      "pub enum Entry<'a,K,V>{Occupied(OccupiedEntry<'a,K,V>),Vacant(VacantEntry<'a,K,V>),}"),key);
    return 0;
  }
  if(key==="indexmap::map::OccupiedEntry"){
    check(b.kind==="struct"&&b.owner.id==="indexmap::inner::entry"&&includes(tokens,"pub struct OccupiedEntry<'a,K,V>{"),key);
    return 0;
  }
  if(key==="indexmap::set::MutableValues"){
    check(b.kind==="trait"&&b.owner.id==="indexmap::set::mutable"&&includes(tokens,"pub trait MutableValues:Sealed{type Value;")&&
      ["get_full_mut2","get_index_mut2","retain2"].every(m=>tokens.includes(m)),key);
    return 0;
  }
  const map=key==="indexmap::IndexMap";
  check(map||key==="indexmap::IndexSet",key);
  return indexStorage(b,tokens);
}

export function indexStorage(b:RecordBinding,tokens:Row){
  const map=b.name==="IndexMap";
  check((map||b.name==="IndexSet")&&b.owner.registry==="indexmap-2.14.2"&&
    b.kind==="struct"&&b.owner.id==="indexmap::"+(map?"map":"set")&&
    includes(tokens,map?"pub struct IndexMap<K,V,S=RandomState>{":"pub struct IndexSet<T,S=RandomState>{")&&
    includes(tokens,"pub const fn with_hasher(hash_builder:S)->Self{"+(map?
      "IndexMap{core:Core::new(),hash_builder,}":"IndexSet{map:IndexMap::with_hasher(hash_builder),}")+"}"),b.name);
  return map?2:1;
}

function factories(scope:RecordScope,row:Row,collections:Map<string,Collection>){
  const name=row[2],id=tsName(name);
  check(identifierToken(name)&&row[0]==="pub"&&row[1]==="mod"&&row[3]==="{"&&groupEnd(row,3)===row.length,"inline module");
  const block=sections(row.slice(4,-1)),imports=uses(block.imports),required=new Set<string>();
  const lines=[...block.header,""];
  const functions=new Set<string>();
  for(const item of block.items){
    const m=new MethodSyntax(item.body);
    m.need("pub","const","fn");
    const fn=typeName(m.take()),opening=m.rest().indexOf("(");
    check(opening>0&&!functions.has(fn),fn);
    functions.add(fn);
    const args=generic(m.rest().slice(0,opening));
    check(args.every(t=>!t.startsWith("$"))&&new Set(args).size===args.length,fn);
    const binding=scope.find([name,fn]);
    check(binding?.kind==="fn"&&binding.name===fn&&binding.owner.id===scope.id+"::"+name,fn);
    const rest=new MethodSyntax(m.rest().slice(opening));
    rest.need("(",")","->");
    const type=typeName(rest.take()),info=collections.get(type);
    check(info&&args.length===info.arity&&!args.includes(type)&&!args.includes(info.builder),type);
    rest.need(...rustTokens(show(args)),"{",type,"::","with_hasher","(",info.builder,")","}");
    rest.done();
    required.add(type);required.add(info.builder);
    const vars=show(args);
    lines.push(...item.docs,...item.comments,
      "export function "+fn+vars+"(): "+type+vars+" {",
      "    return "+type+".with_hasher("+info.builder+");","}","");
  }
  for(const u of imports){
    check(!u.vis&&u.path.length===2&&u.path[0]==="super"&&u.path[1]===u.local&&!functions.has(u.local)&&required.delete(u.local),u.local);
  }
  check(functions.size&&!required.size,"factory imports");
  lines.push(...block.footer);
  const nested=lines.join("\n").trim().split("\n").map(t=>t?"    "+t:t).join("\n");
  return (name===id?"export ":"")+"namespace "+id+" {\n"+nested+"\n}"+(name===id?"":"\nexport { "+id+" as "+name+" };");
}
function generate(source:string,tokens:Row,index:RecordIndex,flags:ReadonlySet<string>){
  const {scope}=index,group=sections(tokens),collections=new Map<string,Collection>();
  const lines:Row=[],imports=new Set<string>(),names=new Set<string>(),roots=new Set<string>();
  let hash=false,mod=false;
  function bind(id:string){
    check(!names.has(id)&&!["ident","indexmap","std"].includes(id)&&!id.startsWith("r#"),id);
    names.add(id);
  }
  check(!group.imports.length,"private import");
  for(const item of group.items){
    const d=declaration(item.body),{row,start}=d,kind=row[start];
    lines.push(...item.docs);
    if(kind==="macro_rules"){
      const id=typeName(row[start+2]);
      bind(id);
      const macro=scope.macro(["crate",id]);
      check(macro?.name===id&&macro.owner===scope,id);
      roots.add("type ident");
      lines.push(...fixedTranscriber(source,row),"");
      continue;
    }
    check(d.vis==="pub"&&!d.attrs.length&&!mod,kind);
    lines.push(...item.comments);
    if(kind==="use"){
      const paths=uses(row);
      if(paths[0].path[0]==="indexmap"){
        for(const u of paths){
          check(u.vis==="pub"&&u.path.join("::")==="indexmap::set::MutableValues"&&u.local==="MutableValues",u.local);
          dependency(scope,u.path);bind(u.local);
          lines.push('export type { '+u.local+' } from "@rc2ts/hash";',"");
        }
      }else{
        check(!hash,"duplicate hasher import");
        hashImports(scope,flags,paths);hash=true;
        for(const u of paths){
          bind(u.local);imports.add(u.local);
          if(u.local==="FxHashMap"||u.local==="FxHashSet")
            collections.set(u.local,{arity:u.local==="FxHashMap"?2:1,builder:"FxBuildHasher"});
        }
        lines.push("export { "+[...imports].join(", ")+" };","");
      }
      continue;
    }
    check(hash,"collection imports");
    if(kind==="type"){
      const id=typeName(row[start+1]),equal=row.indexOf("=",start+2);
      bind(id);
      check(equal>start+2&&row.at(-1)===";",id);
      const args=generic(row.slice(start+2,equal)),{path,end}=pathAt(row,equal+1);
      const vars=generic(row.slice(end,-1)),arity=dependency(scope,path);
      check(new Set(args).size===args.length&&args.every(a=>a!=="FxBuildHasher"&&a!==path[0]&&a!==id)&&
        path.at(-1)!=="MutableValues"&&vars.join(",")===[...args,...(arity?["FxBuildHasher"]:[])].join(",")&&
        (arity?args.length===arity&&!args.some(a=>a.startsWith("$")):
          args.length===3&&args[0].startsWith("$")&&args.slice(1).every(a=>!a.startsWith("$"))),id);
      roots.add(path[0]==="std"?"type std":"indexmap");
      lines.push("export type "+id+show(args)+" = "+path.join(".")+show(vars)+";");
      if(arity){
        collections.set(id,{arity,builder:"FxBuildHasher"});
        lines.push("export const "+id+" = "+path.join(".")+";");
      }
    }else{
      check(kind==="mod",kind);
      bind(row[start+1]);mod=true;
      lines.push(factories(scope,row,collections),"");
    }
  }
  check(hash&&mod,"missing constructor module");
  const header='import { '+[...imports,...roots].join(", ")+' } from "@rc2ts/hash";';
  return [header,"",...lines,...group.footer].join("\n").trimEnd()+"\n";
}

export function collectionAliases(source:string,tokens:Row,index:(()=>RecordIndex)|undefined,flags:ReadonlySet<string>){
  if(!index||!tokens.includes("with_hasher")||!tokens.includes("use")||!tokens.includes("mod"))return;
  try{return generate(source,tokens,index(),flags);}
  catch(error){if(!(error instanceof SyntaxError))throw error;}
}
