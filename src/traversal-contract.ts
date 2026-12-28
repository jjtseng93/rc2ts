// Resolve the actual collection declarations and the public methods the
// caller must supply. A declared default method never becomes a callback.
import {bitSetContract} from "./bit-set-contract";
import {indexSignature} from "./collection-contract";
import {collections} from "./collection-types";
import {growableStorage,indexedStorage} from "./indexed-schema";
import {sameBinding} from "./input-shapes";
import {metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import {decl,formals,members,method} from "./receiver-types";
import {implementations} from "./receiver-inputs";
import {typeName} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import type {Use} from "./use";

function operation(b:RecordBinding,key:string){
  const all=[];
  for(const {row,open,trait} of implementations(b)){
    if(trait.length)continue;
    for(const d of members(row,open)){
      if(d.row[d.start]==="fn"&&d.row[d.start+1]===key&&d.vis==="pub")all.push(d.row.slice(d.start));
    }
  }
  if(all.length!==1)throw SyntaxError("unresolved collection operation "+key);
  return all[0];
}

function storage(set:RecordBinding,vec:RecordBinding,slice:RecordBinding){
  const idx=bitSetContract(set);
  if(!indexedStorage(vec,idx).has("usize"))throw SyntaxError("invalid integer storage");
  const [[key],[t]]=formals(vec).params;
  if(!shape(operation(vec,"from_elem_n"),"fn from_elem_n(@x:@t,@n:usize)->Self where @t:Clone,{@vec::from_raw(vec![@x;@n])}",{vec:vec.name,t})||
     !vec.owner.prelude("Clone")||vec.owner.macro(["vec"])?.owner.id!=="alloc::macros")throw SyntaxError("unsupported vector initialization");
  const view=shape(operation(vec,"as_slice"),"fn as_slice(&self)->&@slice<@key,@t>{@slice::from_raw(&self.@data)}",{key,t});
  if(!view||!sameBinding(vec.owner.find([view.slice]),slice))throw SyntaxError("unverified index slice");
  const k=formals(set).params[0][0];
  const read=shape(operation(set,"iter"),"fn iter(&self)->@iter<'_,@k>{@iter::new(&self.@words)}",{k});
  const bits=read&&set.owner.find([read.iter]);
  if(!read||!bits||bits.owner!==set.owner||bits.kind!=="struct"||!set.owner.prelude("Iterator"))
    throw SyntaxError("missing bit iteration");
  // Check the direction as well as the storage. Reverse iteration or a
  // different word source would change DebugSet formatting.
  let valid=false,initial=false;
  const source=shape(decl(set).row.slice(decl(set).start),
    "struct @set<@t>{@size:usize,@words:Box<[@word]>,@marker:@phantom<@t>,}",{set:set.name});
  if(!source||source.words!==read.words)throw SyntaxError("unexpected bit storage");
  const captures:Record<string,string>={k,iterType:bits.name};
  for(const {row,open,trait} of implementations(bits)){
    if(!trait.length){
      for(const d of members(row,open)){
        const constructor=shape(d.row.slice(d.start),
          "fn new(@input:&'@life [@wordType])->@iterType<'@life,@k>{@iterType{@word:0,@offset:usize::MAX-(@bits-1),@iter:@input.iter(),@marker:PhantomData,}}",captures);
        if(constructor)initial=true;
      }
    }
    if(trait.join("")!=="Iterator")continue;
    const [item,next,...rest]=members(row,open);
    if(!item||!next||rest.length||!shape(item.row.slice(item.start),"type Item=@k;",{k}))continue;
    const scan=shape(next.row.slice(next.start),
      "fn next(&mut self)->Option<@k>{loop{if self.@word!=0{let @pos=self.@word.trailing_zeros() as usize;"+
      "self.@word^=1<<@pos;return Some(@k::new(@pos+self.@offset));}self.@word=*self.@iter.next()?;"+
      "self.@offset=self.@offset.wrapping_add(@bits);}}",captures);
    if(scan)valid=true;
  }
  if(!valid||!initial)throw SyntaxError("unsupported bit iteration order");
  return idx;
}

export function traversalContract(ctx:RecordIndex,uses:Use[]){
  const {scope}=ctx,imports=new Map<string,RecordBinding>(),traits=new Set<string>();
  for(const u of uses){
    const b=scope.find(u.path);
    if(!b||u.selfImport||u.glob||!sameBinding(scope.find([u.local]),b)||b.name!==u.local||imports.has(u.local))
      throw SyntaxError("unverified traversal import "+u.local);
    imports.set(typeName(u.local),b);
    if(b.kind==="trait"&&b.owner.local)traits.add(u.local);
    else if(!["ControlFlow","DenseBitSet","IndexSlice","IndexVec"].includes(u.local))
      throw SyntaxError("unsupported collection binding "+u.local);
  }
  const bit=imports.get("DenseBitSet"),vec=imports.get("IndexVec"),slice=imports.get("IndexSlice");
  if(!bit||!vec||!slice||!/^core::ops::(?:control_flow::)?ControlFlow$/.test(imports.get("ControlFlow")?.external??"")||
     !scope.primitive("bool")||!scope.primitive("usize")||
     !["Vec","Option","None","Some","Iterator","assert","vec","Sized"].every(key=>scope.prelude(key)))
    throw SyntaxError("unverified collection prelude");
  return graphContract(ctx,storage(bit,vec,slice),imports,traits,"",true);
}

function graphContract(ctx:RecordIndex,idx:RecordBinding,imports:Map<string,RecordBinding>,traits:Set<string>,aggregate="",structural=false){
  const {scope}=ctx,associated=new Set<string>(),parents=new Set<string>();
  const methods=new Map<string,{owner:string;params:number;result:string;associated:boolean}>();
  const lines=['import type { usize, '+(structural?"Nodes as ":"")+'Iterator } from "'+collections+'";'];
  for(const name of traits){
    const b=imports.get(name)!,d=decl(b),{row,start}=d,open=row.indexOf("{");
    const parent=row[start+2]===":"?row[start+3]:undefined;
    if(d.vis!=="pub"||d.attrs.some(a=>!metadataAttribute(a))||open!==start+(parent?4:2)||
      parent&&(!parents.has(parent)||!sameBinding(b.owner.find([parent]),imports.get(parent)!)))
      throw SyntaxError("unsupported traversal trait");
    lines.push("export interface "+name+(parent?" extends "+parent:"")+" {");
    for(const member of members(row,open)){
      const node=shape(member.row.slice(member.start),"type @slot:@idx;");
      if(node){
        if(!sameBinding(b.owner.find([node.idx]),idx)||associated.size||parent||member.attrs.length)
          throw SyntaxError("unknown index projection");
        associated.add(node.slot);
        lines.push("    readonly "+typeName(node.slot)+": usize;");
        continue;
      }
      const fn=method(member);
      if(!fn)throw SyntaxError("invalid traversal method");
      if(fn.body)continue;
      if(methods.has(fn.name))throw SyntaxError("ambiguous traversal method");
      const {header,result}=indexSignature(fn,b.owner,associated);
      methods.set(fn.name,{owner:name,params:fn.params.length,result,associated:fn.result[0]==="Self"});
      lines.push("    "+header+";");
    }
    parents.add(name);lines.push("}");
  }
  if(associated.size!==1)throw SyntaxError("missing index projection");
  if(aggregate){
    lines.push("export interface "+aggregate+" extends "+[...traits].join(", ")+" {}");
    traits.add(aggregate);
  }
  return {scope,traits,methods,slot:[...associated][0],publish(){
    return ctx.inputs(scope,lines.join("\n")+"\n");
  }};
}
export type Contract=ReturnType<typeof traversalContract>;

// Verify an empty supertrait alias and its blanket impl. A trait with
// its own operations or a more restrictive impl requires a real provider.
export function compositeTraversal(ctx:RecordIndex,uses:Use[]){
  const {scope}=ctx,imports=new Map<string,RecordBinding>();
  for(const u of uses){
    const b=scope.find(u.path);
    if(!b||u.selfImport||u.glob||!sameBinding(scope.find([u.local]),b)||b.name!==u.local||imports.has(u.local))
      throw SyntaxError("ambiguous graph collection import");
    imports.set(typeName(u.local),b);
  }
  const idx=imports.get("Idx"),vec=imports.get("IndexVec"),slice=imports.get("IndexSlice");
  const alias=[...imports.values()].find(b=>b!==idx&&b.kind==="trait");
  if(!idx||!vec||!slice||!alias||!alias.owner.local||imports.size!==4||!growableStorage(vec,idx).has("usize"))
    throw SyntaxError("unknown graph supertrait");
  const [[i],[t]]=formals(vec).params,view=shape(operation(vec,"as_slice"),
    "fn as_slice(&self)->&@slice<@i,@t>{@slice::from_raw(&self.@data)}",{i,t});
  if(!view||!sameBinding(vec.owner.find([view.slice]),slice)||
    !decl(vec).attrs.some(a=>a[0]==="derive"&&a.includes("Clone"))||
    !vec.owner.prelude("Clone")||vec.owner.macro(["vec"])?.owner.id!=="alloc::macros"||
    !shape(operation(vec,"from_elem_n"),"fn from_elem_n(@x:@t,@n:usize)->Self where @t:Clone,{@v::from_raw(vec![@x;@n])}",{v:vec.name,t})||
    !shape(operation(vec,"from_elem"),"fn from_elem<@s>(@x:@t,@n:&@slice<@i,@s>)->Self where @t:Clone,{@v::from_raw(vec![@x;@n.len()])}",{v:vec.name,t,i,slice:slice.name})||
    !shape(operation(slice,"iter"),"fn iter(&self)->slice::Iter<'_,@t>{self.@data.iter()}",{t,data:view.data})||
    !shape(operation(slice,"iter_mut"),"fn iter_mut(&mut self)->slice::IterMut<'_,@t>{self.@data.iter_mut()}",{t,data:view.data})||
    !shape(operation(slice,"iter_enumerated"),"fn iter_enumerated(&self)->impl DoubleEndedIterator<Item=(@i,&@t)>+ExactSizeIterator {let _=@i::new(self.len());self.@data.iter().enumerate().map(|(@k,@v)|(@i::new(@k),@v))}",{t,i,data:view.data}))
    throw SyntaxError("unsupported graph collection access");
  const {row,start,vis,attrs}=decl(alias),tail=row.slice(start+3,-2);
  if(vis!=="pub"||attrs.length||row[start+2]!==":"||row.slice(-2).join("")!=="{}"||tail.length%2!==1)
    throw SyntaxError("expected an empty composite trait");
  const traits=new Set<string>();
  for(let i=0;i<tail.length;i+=2){
    const name=tail[i],b=alias.owner.find([name]);
    if(!b||b.kind!=="trait"||!b.owner.local||b.name!==name||traits.has(name)||i&&tail[i-1]!=="+")
      throw SyntaxError("ambiguous supertrait");
    imports.set(typeName(name),b);traits.add(name);
  }
  if(!alias.owner.source().implementations.some(d=>{
    const r=d.row.slice(d.start),p=r.indexOf(":");
    return !d.attrs.length&&p>0&&shape(r.slice(0,p),"impl<@g>@alias for @g where @g",{alias:alias.name})&&
      r.slice(p+1).join(" ")===tail.join(" ")+" { }";
  }))throw SyntaxError("missing blanket supertrait implementation");
  return {...graphContract(ctx,idx,imports,traits,alias.name),aggregate:alias.name};
}

// A scalar graph may override iter_nodes. The runtime uses that method
// when present and otherwise applies the verified contiguous default.
export function successorContract(ctx:RecordIndex,mod:string,idx:RecordBinding,structural=false){
  const base=ctx.scope.find([mod,"DirectedGraph"]),out=ctx.scope.find([mod,"Successors"]);
  if(!base||!out||base.kind!=="trait"||out.kind!=="trait"||base.owner!==out.owner||!base.owner.local)
    throw SyntaxError("missing successor graph contract");
  const methods=new Map([[base.name,base],[out.name,out]]);
  const c=graphContract(ctx,idx,methods,new Set(methods.keys()),"",structural);
  const d=decl(base),ops=[...members(d.row,d.row.indexOf("{",d.start))];
  const bound=ops.some(m=>shape(m.row.slice(m.start),
    "fn iter_nodes(&self,)->impl Iterator<Item=Self::Node>+DoubleEndedIterator+ExactSizeIterator{(0..self.num_nodes()).map(<Self::Node as Idx>::new)}"));
  if(c.slot!=="Node"||!bound||!sameBinding(base.owner.find(["Idx"]),idx)||
      c.methods.get("num_nodes")?.result!=="usize"||c.methods.get("num_nodes")?.params!==0||
      c.methods.get("successors")?.result!=="Iterator<usize>"||c.methods.get("successors")?.params!==1)
    throw SyntaxError("unsupported node and successor iterator");
  return c;
}
