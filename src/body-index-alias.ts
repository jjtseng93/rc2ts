// A named alias can select the native ordered storage only after resolving
// its type and builder in the original module. Generic parameters must pass
// straight through and in order. Never infer this from an alias's spelling.
import {bodyDeclaration} from "./body-declarations";
import {indexStorage} from "./collection-aliases";
import {metadataAttribute} from "./item-attributes";
import type {RecordBinding,RecordScope} from "./record-index";
import {sameBinding} from "./input-shapes";
import {ensure} from "./body-inputs";
import {rustTokens} from "./rust";

const aliases=new WeakMap<RecordScope,Map<string,RecordBinding|null>>();
const verified=new WeakSet<RecordScope>();
function storage(b:RecordBinding){
  const {owner}=b;
  if(verified.has(owner))return;
  const map=b.name==="IndexMap",tokens=owner.packageTokens?.();
  ensure(tokens,"missing index storage source");
  indexStorage(b,tokens);
  const source=" "+tokens.join(" ")+" ";
  // Do not grant a hasher factory or an operation based on a public
  // struct declaration alone. Keep the operations distinct from HashMap.
  const vars=map?"<K,V,S>":"<T,S>",receiver=b.name+vars;
  for(const signature of [
    "impl"+vars+" Default for "+receiver+" where S:Default,{fn default()->Self{",
    "impl"+vars+" FromIterator<"+(map?"(K,V)":"T")+"> for "+receiver,
    "pub fn len(&self)->usize","pub fn is_empty(&self)->bool","pub fn clear(&mut self)",
    "pub fn hasher(&self)->&S","pub fn iter(&self)->Iter<'_,"+(map?"K,V":"T")+">",
    "pub fn get_index(&self,index:usize)->Option<"+(map?"(&K,&V)":"&T")+">",
    map?"pub fn insert(&mut self,key:K,value:V)->Option<V>":"pub fn insert(&mut self,value:T)->bool",
    ...map?[]:["pub fn insert_full(&mut self,value:T)->(usize,bool)"],
    map?"pub fn contains_key<Q>(&self,key:&Q)->bool":"pub fn contains<Q>(&self,value:&Q)->bool",
    map?"pub fn shift_remove<Q>(&mut self,key:&Q)->Option<V>":"pub fn shift_remove<Q>(&mut self,value:&Q)->bool",
    ...map?["pub fn get<Q>(&self,key:&Q)->Option<&V>","pub fn keys(&self)","pub fn values(&self)",
      "pub fn entry(&mut self,key:K)->Entry<'_,K,V>"]:[],
  ])ensure(source.includes(" "+rustTokens(signature).join(" ")+" "),"unverified "+b.name+" "+signature);
  verified.add(owner);
}
function resolve(b:RecordBinding){
  const {owner,name}=b,raw=owner.source().items.get(name);
  if(!raw||raw.row[raw.start]!=="type"||!raw.row.includes("<"))return;
  const d=bodyDeclaration(raw);
  if(d.kind!=="type"||d.name!==name||d.predicates.length||d.modifiers.length||d.bounds.length||
    !d.attrs.every(a=>metadataAttribute(a))||d.params.some(p=>p.kind!=="type"||p.attrs.length||p.bounds.length||p.default)||
    d.target?.kind!=="path"||!sameBinding(owner.find([name]),b))return;
  const p=d.target.path;
  if(p.qualifier||p.call||p.args.slice(0,-1).some(x=>x.length))return;
  const args=p.args.at(-1)!,n=d.params.length,last=args.at(-1);
  if(n!==1&&n!==2||args.length!==n+1||last?.kind!=="type"||last.type.kind!=="path"||
    last.type.path.qualifier||last.type.path.call||last.type.path.args.some(x=>x.length)||
    d.params.some((p,i)=>args[i].row.length!==1||args[i].row[0]!==p.name)||
    new Set(d.params.map(p=>p.name)).size!==n||
    d.params.some(a=>p.segments[0]===a.name||last.row[0]===a.name))return;
  const target=owner.find(p.segments);
  if(target?.owner.registry!=="indexmap-2.14.2"||target.name!==(n===2?"IndexMap":"IndexSet"))return;
  const builder=owner.find(last.type.path.segments);
  if(!builder||builder.kind!=="struct"||builder.owner.registry!=="rustc-hash-2.1.4"||
     builder.name!=="FxBuildHasher"||builder.owner.id!=="rustc_hash")return;
  storage(target);
  return {...b,indexBuilder:builder,hashMap:n===2,hashSet:n===1};
}
export function indexedAlias(b:RecordBinding,from:RecordScope){
  if(b.kind!=="type"||b.indexBuilder||!b.owner.local||b.owner===from||b.expandedDeclaration||b.foreignItem)return b;
  let byName=aliases.get(b.owner);
  if(!byName)aliases.set(b.owner,byName=new Map());
  if(!byName.has(b.name)){
    try{byName.set(b.name,resolve(b)??null);}
    catch(e){
      // The ordinary type path may still be able to represent an input.
      if(!(e instanceof SyntaxError))throw e;
      byName.set(b.name,null);
    }
  }
  const alias=byName.get(b.name);
  return alias?{...alias,via:b.via}:b;
}
