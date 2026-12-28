// Delayed hash collections. Keep the const generic as a checked runtime
// factory argument. Private cold methods are hoisted into their sole caller.
import {implementationItems} from "./associated-impl-syntax";
import {distinct} from "./expansion-bridge";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {rustTokens} from "./rust";
import {members} from "./receiver-types";
import {typeName} from "./record-fields";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {substitute} from "./visitor-walker";

export function delayedStorage(tokens:Row,resolve:Pick<ResolveUse,"recordIndex">){
  if(!resolve.recordIndex||!["const","Default","Hash","u32","clear","cold","HashSet","HashMap"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["struct","impl","const"]);
  if(!plan||!/^const(,struct,impl,impl)+$/.test(plan.items.map(d=>d.kind).join()))return;
  const {items,notes}=plan,s=resolve.recordIndex().scope;
  const names=plan.groups.flat().map(u=>{
    const b=s.find([u.local]);
    need(!u.glob&&u.path.at(-1)===u.local&&b&&sameBinding(s.find(u.path),b),"hash binding "+u.local);
    if(u.local==="Hash")need(b.name==="Hash"&&b.kind==="trait"&&b.owner.id==="core::hash","std Hash");
    else{
      const map=u.local==="HashMap",owner=b.owner;
      need((map||u.local==="HashSet")&&b.kind==="type"&&b.name==="Fx"+u.local&&owner.id==="rustc_hash"&&
           owner.registry==="rustc-hash-2.1.4","std hash alias");
      const raw=owner.find([u.local]),build=owner.find(["FxBuildHasher"]);
      need(raw?.name===u.local&&raw.kind==="struct"&&raw.owner.id==="std::collections::hash::"+(map?"map":"set")&&
        build?.kind==="struct"&&build.name==="FxBuildHasher"&&build.owner.id===owner.id,"backing hash table");
      const pattern=rustTokens(map?"pub type FxHashMap<K,V>=HashMap<K,V,FxBuildHasher>;":"pub type FxHashSet<V>=HashSet<V,FxBuildHasher>;");
      const row=owner.packageTokens?.();
      need(row?.some((t,i)=>t===pattern[0]&&pattern.every((v,j)=>v===row[i+j])),"std hash alias parameters");
    }
    return u.local;
  });
  need(names.sort().join()==="Hash,HashMap,HashSet"&&["Eq","Debug","Option","None","Default"].every(n=>s.prelude(n)),"hash prelude");
  const constant=items[0].d.row,limit=constant[5];
  need(/^\d+$/.test(limit)&&Number(limit)<=0xffff_ffff,"u32 threshold");
  const common:Capture={};
  requireShape(constant,"const @limit:u32="+limit+";",common);
  const used=["HashMap","HashSet","u32","usize","bool","Option","None","Ref",common.limit];
  const lines=[...notes(1),'import { HashMap, HashSet, u32, usize, bool, Option, None, Ref } from "@rc2ts/linked";',
    ...notes(items[0].at+1),"const "+typeName(common.limit)+": u32 = "+limit+";"];
  const seen=new Set<string>();
  for(let i=1;i<items.length;i+=3){
    const [record,init,impl]=items.slice(i,i+3),a:Capture={...common};
    const map=record.d.row.includes("HashMap"),store=map?"HashMap":"HashSet";
    const args=map?"@K, @V":"@K",types=args+", @cut",params=args+", const @cut";
    requireShape(record.d.row,`#[derive(Debug)] pub struct @name<${params}:u32=@limit>{
      @cache:${store}<${args}>,@count:u32,}`,a);
    requireShape(init.d.row,`impl<${params}:u32> Default for @name<${types}>{
      fn default()->Self{@name{@cache:Default::default(),@count:0}}}`,a);
    const row=impl.d.row,open=row.indexOf("{");
    requireShape(row.slice(0,open+1),`impl<@K:Hash+Eq,${map?"@V,":""}const @cut:u32> @name<${types}>{`,a);
    used.push(a.name,"impl"+typeName(a.name));
    distinct(used);
    distinct([...used,a.K,...map?[a.V]:[],a.cut,"row","self"]);
    // Keep unlike storage fields distinct for AOT's record layout inference.
    const slot=a.cache;
    while(seen.has(a.cache))a.cache+="_";
    seen.add(a.cache);
    const target=a.cache;
    distinct([a.cache,a.count]);
    lines.push("",...notes(record.at+1),substitute(`export abstract class @name<${params} extends u32 = typeof @limit> {
    @cache!: ${store}<${args}>;
    @count!: u32;`,a),...notes(init.at+1),substitute(`    static default<${params} extends u32 = u32>(@cut?: @cut${map?", row = 16":""}) {
        return impl@name<${args}, u32>(u32(@cut ?? @limit), { @cache: ${store}.default(${map?"row":""}), @count: 0 })
    }
}`,a),"",...notes(impl.at+1),substitute(`function impl@name<${params} extends u32>(@cut: @cut, self: @name<${types}>) {
    return {`,a));
    let at=impl.at+open+1;
    const methods=[...members(row,open)];
    function method(pattern:string,ts:string){
      const m=methods.shift();
      need(m,"delayed collection method");
      a.cache=slot;
      requireShape(m.row,pattern,a);
      at+=m.row.length;
      a.cache=target;
      lines.push(...notes(at).map(n=>"        "+n),substitute(ts,a));
    }
    if(map)for(const read of ["len","capacity"]){
      method(`#[inline] pub fn @${read}(&self)->usize{self.@cache.${read}()}`,
        `        @${read}(this: {}): usize { return self.@cache.${read}() },`);
    }
    const pair=map?"@key: @K, @value: @V":"@value: @K",values=map?"@key, @value":"@value";
    const insert=`self.@cache.insert(${values})${map?".is_none()":""}`;
    method(`#[inline(always)] pub fn @insert(&mut self,${pair})->bool{
      if self.@count>=@cut{self.@coldInsert(${values})}else{self.@count+=1;true}}`,
      `        @insert(this: {}, ${pair}): bool {
            if (self.@count >= @cut) {
                return @coldInsert(${values})
            } else {
                self.@count += 1;
                return true
            }`);
    const cold="#[cold] #[inline(never)] fn ";
    method(cold+`@coldInsert(&mut self,${pair})->bool{${insert}}`,
      `            function @coldInsert(${pair}): bool { return ${insert} }
        },`);
    const arg=map?"@key":"@value",read=map?"get":"contains",ret=map?"Option<Ref<@V>>":"bool";
    const signature=`(&self,${arg}:&@K)->${map?"Option<&@V>":"bool"}`;
    method("#[inline(always)] pub fn @read"+signature+(map?
      "{if self.@cache.is_empty(){None}else{self.@coldRead(@key)}}":"{!self.@cache.is_empty()&&self.@coldRead(@value)}"),
      `        @read(this: {}, ${arg}: @K): ${ret} {
            ${map?"if (self.@cache.is_empty()) { return None } else { return @coldRead(@key) }":"return !self.@cache.is_empty() && @coldRead(@value);"}`);
    method(cold+"@coldRead"+signature+`{self.@cache.${read}(${arg})}`,
      `            function @coldRead(${arg}: @K): ${ret} { return self.@cache.${read}(${arg}) }
        },`);
    method("#[inline] pub fn @clear(&mut self){self.@cache.clear();self.@count=0;}",
      "        @clear(this: {}) { self.@cache.clear(); self.@count = 0; }");
    need(!methods.length&&at===impl.at+row.length-1,"complete collection impl");
    distinct([a.insert,a.read,a.clear,a.coldInsert,a.coldRead,...map?[a.len,a.capacity]:[]]);
    distinct([a.cut,a.value,a.coldRead,a.coldInsert,"self","None",...map?[a.key]:[]]);
    lines.push("    }","}");
  }
  return [...lines,...notes(Infinity),""].join("\n");
}
