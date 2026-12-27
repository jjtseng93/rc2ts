// Bind the index trait through the vector declaration. An unrelated type
// named IndexVec, or a wrapper with a reordered iterator, is not storage.
import {implementationItems} from "./associated-impl-syntax";
import {indexedVector} from "./collection-types";
import {sameBinding} from "./input-shapes";
import {genericBindings,parametersAt,type Row} from "./item-syntax";
import {decl,formals,members,method,type Method} from "./receiver-types";
import {implementations} from "./receiver-inputs";
import {recordFields,typeName,type Field} from "./record-fields";
import type {RecordBinding,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";

function operation(b:RecordBinding,name:string){
  const matches:Method[]=[];
  for(const impl of implementations(b)){
    if(impl.trait.length)continue;
    for(const d of members(impl.row,impl.open)){
      const k=d.start+Number(d.row[d.start]==="const");
      if(d.row[k]!=="fn"||d.row[k+1]!==name)continue;
      const m=method(d);
      if(m&&m.body&&d.vis==="pub")matches.push(m);
    }
  }
  if(matches.length!==1)throw SyntaxError("unresolved index operation "+name);
  return matches[0];
}
// Resolve both Index and IndexMut on the transparent slice. These are
// separate Rust implementations and either one can remap the supplied key.
function checkedIndices(vec:RecordBinding,slice:RecordBinding,idx:RecordBinding,raw:string){
  function body(scope:RecordScope,pattern:string,names:Record<string,string>){
    for(const {row,start} of scope.source().implementations){
      const open=row.indexOf("{",start);
      const bindings=shape(row.slice(start,open),pattern,{...names});
      if(bindings)return {bindings,items:[...members(row,open)].map(d=>d.row.slice(d.start))};
    }
    throw SyntaxError("missing indexed storage operation");
  }
  const vo=vec.owner,so=slice.owner;
  const v={idx:formals(vec).params[0][2],vec:vec.name};
  const deref=body(vo,"impl<@i:@idx,@t> @op for @vec<@i,@t>",{...v,op:"Deref"});
  const fromIter=body(vo,"impl<@i:@idx,@t> FromIterator<@t> for @vec<@i,@t>",v);
  if(deref.items.length!==2||fromIter.items.length!==1||!/^(?:std|core)::ops::(?:deref::)?Deref$/.test(vo.find([deref.bindings.op])?.external??"")||
     !shape(deref.items[0],"type Target = @slice<@i,@t>;",{...deref.bindings,slice:slice.name})||
     !deref.items[1]||!shape(deref.items[1],"fn deref(&self)->&Self::Target{self.as_slice()}")||
     !vo.prelude("FromIterator")||!shape(fromIter.items[0],
       "fn from_iter<@j>(@n:@j)->Self where @j:IntoIterator<Item=@t>, { @vec::from_raw(Vec::from_iter(@n)) }",
       {...fromIter.bindings}))throw SyntaxError("unverified vector dereference or collection");
  const shared=operation(slice,"from_raw");
  if(shared.params.length!==1||!shape(shared.body!,"let @p:*const [@t]=@raw; unsafe{&*(@p as *const Self)}",
    {raw:shared.params[0].name,t:formals(slice).params[1][0]}))throw SyntaxError("unsupported shared index slice");
  for(const mut of [false,true]){
    const op=mut?"IndexMut":"Index";
    const {bindings:b,items}=body(so,
      "impl<@i:@idx,@t,@r:@convert<@i,[@t]>> @op<@r> for @slice<@i,@t>",
      {op,idx:formals(slice).params[0][2],slice:slice.name});
    const ext=so.find([op])?.external,convert=so.find([b.convert]);
    if(!ext?.match(/^(?:core|std)::ops::(?:index::)?Index(?:Mut)?$/)||!ext.endsWith("::"+op)||
       !convert?.owner.local||convert.kind!=="trait"||!items.length||!shape(items.at(-1)!,mut?
       "fn index_mut(&mut self,@n:@r)->&mut Self::Output{&mut self.@raw[@n.into_slice_idx()]}":
       "fn index(&self,@n:@r)->&Self::Output{&self.@raw[@n.into_slice_idx()]}",{...b,raw}))
      throw SyntaxError("unverified slice index");
    const c=body(convert.owner,"impl<@i:@idx,@t> @convert<@i,[@t]> for @i",{convert:convert.name});
    if(!sameBinding(convert.owner.find([c.bindings.idx]),idx)||c.items.length!==2||
       !shape(c.items[0],"type Output=usize;")||!shape(c.items[1],"fn into_slice_idx(self)->Self::Output{self.index()}"))
      throw SyntaxError("unsupported index conversion");
  }
}

export function indexedStorage(vec:RecordBinding,idx:RecordBinding){
  if(!indexedVector(vec)||idx.kind!=="trait"||!idx.owner.local)throw SyntaxError("unverified indexed vector");
  const [index,entry]=formals(vec).params;
  if(!sameBinding(vec.owner.find([index[2]]),idx))throw SyntaxError("unexpected vector index bound");
  const factory=operation(vec,"from_fn_n"),raw=operation(vec,"from_raw"),view=operation(vec,"as_slice");
  const [f,n]=factory.params;
  if(factory.params.length!==2||factory.receiver||n.type.join("")!=="usize"||factory.result.join("")!=="Self"||
     !shape(f.type,"impl FnMut(@i)->@t",{i:index[0],t:entry[0]})||
     !shape(factory.body!,"let _ = @i::new(@n); @vec::from_raw((0..@n).map(@i::new).map(@f).collect())",
       {vec:vec.name,i:index[0],n:n.name,f:f.name})||
     raw.params.length!==1||!shape(raw.body!,"@vec { @raw, @marker: PhantomData }",{vec:vec.name,raw:raw.params[0].name})||
     view.receiver!=="shared"||!shape(view.body!,"@slice::from_raw(&self.@raw)",{raw:raw.params[0].name}))
    throw SyntaxError("unverified vector construction or slice conversion");
  const slice=vec.owner.find([view.body![0]]);
  if(!slice||!slice.owner.local||slice.kind!=="struct")throw SyntaxError("unresolved index slice");
  const indices=operation(slice,"indices"),key=formals(slice).params[0];
  if(!key||!sameBinding(slice.owner.find([key[2]]),idx)||indices.receiver!=="shared"||indices.params.length||
     !shape(indices.body!,"let _ = @i::new(self.len()); (0..self.len()).map(|@n| @i::new(@n))",{i:key[0]})||
     !shape(operation(slice,"len").body!,"self.@raw.len()",{raw:raw.params[0].name}))
    throw SyntaxError("unsupported index iteration");
  checkedIndices(vec,slice,idx,raw.params[0].name);
  return indexScalars(idx);
}

export function indexScalars(idx:RecordBinding){
  if(idx.kind!=="trait"||!idx.owner.local)throw SyntaxError("unverified index bound");
  const trait=decl(idx),body=trait.row.indexOf("{",trait.start);
  const api=[...members(trait.row,body)].map(d=>d.row.slice(d.start));
  if(!idx.owner.prelude("Copy")||!idx.owner.prelude("assert")||!trait.row.slice(0,body).includes("Copy")||
     !api.some(r=>shape(r,"fn new(@n:usize)->Self;"))||!api.some(r=>shape(r,"fn index(self)->usize;")))
    throw SyntaxError("unsupported index contract");
  // The JS adapter stores exact nonnegative integer indices. Other Idx
  // implementations need their own conversions before they can instantiate it.
  const supported=new Set<string>();
  for(const {row,start} of idx.owner.source().implementations){
    const open=row.indexOf("{",start);
    const impl=shape(row.slice(start,open),"impl @idx for @type",{idx:idx.name});
    if(!impl||!["usize","u32"].includes(impl.type)||!idx.owner.primitive(impl.type))continue;
    const [newItem,indexItem,...more]=members(row,open);
    if(!newItem||!indexItem||more.length)continue;
    const make=newItem.row.slice(newItem.start),read=indexItem.row.slice(indexItem.start);
    if(impl.type==="usize"?shape(make,"fn new(@n:usize)->Self { @n }")&&shape(read,"fn index(self)->usize { self }"):
       shape(make,"fn new(@n:usize)->Self {assert!(@n<=u32::MAX as usize); @n as u32}")&&
       shape(read,"fn index(self)->usize { self as usize }"))supported.add(impl.type);
  }
  if(!supported.size)throw SyntaxError("no verified scalar index");
  return supported;
}

export type IndexedModel=NonNullable<ReturnType<typeof indexedModel>>;
export function indexedModel(tokens:Row,scope:RecordScope){
  const plan=implementationItems(tokens,["struct","impl"]);
  if(!plan)return;
  const imports=new Map<string,string>(),symbols=new Map<string,RecordBinding>();
  for(const u of plan.groups.flat()){
    const b=scope.find(u.path);
    if(!b||u.glob||u.selfImport||!sameBinding(scope.find([u.local]),b)||symbols.has(u.local))return;
    symbols.set(typeName(u.local),b);
    if(/^(?:std|core)::cmp::Ordering$/.test(b.external??"")&&["enum","external"].includes(b.kind))imports.set("Ordering",u.local);
    else if(/^(?:core|std)::mem$/.test(b.external??"")&&scope.find([u.local,"swap"])?.external===b.external+"::swap")imports.set("mem",u.local);
    else if(!b.owner.local||!["struct","trait"].includes(b.kind))return;
  }
  const records=new Map<string,{fields:Map<string,Field>;key:string}>();
  let name="",key="",index="",vec="",element="",table="";
  for(const {kind,d} of plan.items){
    if(kind!=="struct")continue;
    const {row,start,attrs,vis}=d,id=typeName(row[start+1]),b=scope.find([id]);
    if(!b||b.owner!==scope||b.kind!==kind||records.has(id)||decl(b).row.join(" ")!==row.join(" ")||
       attrs.some(a=>!shape(a,"derive(Debug)")||!scope.prelude("Debug")))return;
    const {params,end}=parametersAt(row,start+2);
    if(params.length!==1||genericBindings(params).regions.size||row[end]!=="{"||groupEnd(row,end)!==row.length||
       row.includes("#",end)||typeName(params[0][0])!==params[0][0])return;
    const [p]=params,fields=recordFields(row.slice(end+1,-1));
    if(!fields.size||[...fields.values()].some(f=>f.vis||f.initial||f.name==="constructor"))return;
    records.set(id,{key:p[0],fields});
    if(vis==="pub"&&!name&&p.length===3&&fields.size===1){
      name=id;key=p[0];index=p[2];
      const [field]=fields.values(),data=shape(field.type,"@vec<@key,@element<@key>>",{key});
      if(!data)return;
      vec=data.vec;element=data.element;table=field.name;
    }else if(vis||p.length!==1)return;
  }
  const idx=symbols.get(index),vector=symbols.get(vec),entry=records.get(element);
  if(!name||!idx||!vector||!entry||entry.key!==key||records.size!==2||element===name||records.has(name+"Data"))return;
  imports.set("Idx",index);
  imports.set("Indexed",vec);
  if(imports.size!==symbols.size||!scope.primitive("usize")||!scope.primitive("u32"))return;
  const supported=indexedStorage(vector,idx),methods=new Map<string,Method>();
  const types=new Set([key,"u32","usize"]),scalars=new Set<string>();
  for(const f of entry.fields.values()){
    if(f.type.length!==1||!types.has(f.type[0]))return;
    if(f.type[0]!==key)scalars.add(f.type[0]);
  }
  const snapshot=vec+"<"+key+", "+key+">";
  const used=new Set<string>(),names=new Set([key,name,name+"Data",element,...symbols.keys()]);
  if(types.size!==3||names.size!==4+symbols.size)return;
  function ty(row:Row){
    if(row.length===1&&types.has(row[0])){
      if(row[0]!==key)scalars.add(row[0]);
      return row[0];
    }
    if(shape(row,"@vec<@key,@key>",{vec,key}))return snapshot;
    if(row.join("")==="Self")return name;
    throw SyntaxError("unsupported indexed method type");
  }
  const blocks=plan.items.filter(x=>x.kind==="impl");
  if(blocks.length!==1||blocks[0]!==plan.items.at(-1))return;
  const {row,start,attrs,vis}=blocks[0].d;
  const open=row.indexOf("{",start);
  if(vis||attrs.length||!shape(row.slice(start,open),"impl<@key:@index> @name<@key>",{name,key,index}))return;
  for(const d of members(row,open)){
    const fn=method(d);
    if(!fn?.body||d.vis!=="pub"||d.row[d.start]!=="fn"||d.attrs.some(a=>!shape(a,"inline"))||
       fn.generics.length||fn.predicates.length||fn.receiver&&fn.receiver!=="mut"||methods.has(fn.name)||
       fn.name.startsWith("r#")||fn.name===table||fn.name==="constructor"||fn.name==="prototype")return;
    if(fn.receiver?ty(fn.result)===name:ty(fn.result)!==name)return;
    for(const p of fn.params)if(!types.has(ty(p.type)))return;
    methods.set(fn.name,fn);
  }
  if(![...methods.values()].some(m=>!m.receiver))return;
  const params="<"+key+" extends "+index+">";
  const header="export class "+name+params+" extends "+name+"Data<"+key+"> {";
  return {scope,name,key,index,table,vec,entry,element,supported,snapshot,scalars,types,imports,methods,ty,used,names,params,header,plan};
}

// A growable vector uses a checked key before pushing each entry. Validate
// that the source actually does this, including the default addition method.
export function growableStorage(vec:RecordBinding,idx:RecordBinding){
  const supported=indexedStorage(vec,idx);
  const [i,t]=formals(vec).params;
  const key=decl(idx),api=members(key.row,key.row.indexOf("{",key.start));
  const push=operation(vec,"push"),pop=operation(vec,"pop"),alloc=operation(vec,"with_capacity");
  const read=operation(vec,"as_slice"),slice=vec.owner.find([read.body![0]]);
  const next=slice&&operation(slice,"next_index");
  const storage=shape(read.body!,"@slice::from_raw(&self.@raw)");
  if(!storage||![...api].some(d=>shape(d.row.slice(d.start),"fn plus(self,@n:usize)->Self {Self::new(self.index()+@n)}"))||
    !next||next.receiver!=="shared"||next.params.length||next.result.join("")!==i[0]||
    !shape(next.body!,"@i::new(self.len())",{i:i[0]})||
    push.receiver!=="mut"||push.result.join("")!==i[0]||push.params.length!==1||push.params[0].type.join("")!==t[0]||
    !shape(push.body!,"let @key=self.next_index(); self.@raw.push(@v); @key",{v:push.params[0].name,raw:storage.raw})||
    pop.receiver!=="mut"||pop.params.length||!shape(pop.result,"Option<@t>",{t:t[0]})||
    !shape(pop.body!,"self.@raw.pop()",{raw:storage.raw})||
    alloc.receiver||alloc.params.length!==1||alloc.params[0].type.join("")!=="usize"||alloc.result.join("")!=="Self"||
    !shape(alloc.body!,"@vec::from_raw(Vec::with_capacity(@n))",{vec:vec.name,n:alloc.params[0].name}))
    throw SyntaxError("unverified indexed vector operations");
  return supported;
}
