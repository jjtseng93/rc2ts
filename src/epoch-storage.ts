// Lower a small, inline set which promotes to an epoch table. The two
// match arms are discriminated by nullable payloads; all array lengths,
// method names, bounds and initial values come from the Rust items.
import {bind,print,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {indexedStorage} from "./indexed-schema";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {same} from "./query-contract";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

function inputs(ctx:RecordIndex,a:Captures,checks:boolean){
  const {scope}=ctx;
  const key=binding(scope,a.key[0],"struct"),vec=binding(scope,"IndexVec","struct");
  same(scope,"super::"+key.name,key);
  same(scope,"rustc_index::IndexVec",vec);
  need(key.indexType&&key.indexMax&&indexedStorage(vec,binding(vec.owner,"Idx","trait")).has("usize"),"numeric vector");
  signature(vec.owner,"pub raw:Vec<T>,");
  const lock=binding(scope,"Lock","struct");
  same(scope,"rustc_data_structures::sync::Lock",lock);
  signature(lock.owner,"pub fn lock(&self)->LockGuard<'_,T>{unsafe{self.lock_assume(self.mode)}}");
  signature(lock.owner,"impl<'a,T:'a>Deref for LockGuard<'a,T>{type Target=T;");
  signature(lock.owner,"impl<'a,T:'a>DerefMut for LockGuard<'a,T>{#[inline]fn deref_mut(&mut self)->&mut T{");
  signature(lock.owner,"impl<'a,T:'a>Drop for LockGuard<'a,T>{#[inline]fn drop(&mut self){");
  need(["usize","u8","bool"].every(k=>scope.primitive(k))&&
    ["Vec","debug_assert","Debug","Default"].every(k=>scope.prelude(k))&&!scope.macro(["debug_assert"]),"collection prelude");
  const assertion=checks?'export { debug_assert } from "@rc2ts/compat";':
    'export const debug_assert: typeof import("@rc2ts/compat").debug_assert | undefined = undefined;';
  ctx.provide(scope,"imports",`import { type PoolRows, ReusableVec, type Index, newtype_index } from "@rc2ts/collections";
export { ByteIndexVec as IndexVec, prefix, next_power_of_two, repeat } from "@rc2ts/collections";
export { u8, usize, type bool } from "@rc2ts/compat";
${assertion}
export type ${key.name} = Index<"${key.name}">;
export const ${key.name} = {
    ZERO: newtype_index<${key.name}>(${key.indexMax}).ZERO,
    as_usize(index: ${key.name}) { return index; }
};
export interface Lock<T> {
    lock(): Pick<T, Extract<keyof T, "pop" | "len" | "push">> & Disposable;
}
export type Vec<T extends number | object> =
    T extends number ? ReusableVec<T> : T extends object ? PoolRows<T> : never;
export const Vec = ReusableVec;
`);
}

function storage(row:Row){
  return bind(row,`
    use rustc_data_structures::sync::Lock;
    use rustc_index::IndexVec;
    use super::@key;
    pub(crate)const @size:usize=@@capacity;
    #[derive(Debug)]pub(crate)enum @store{
      @inline{@len:u8,@buf:[@key;@size]},
      @heap(@record),
    }
    impl @store{
      #[inline]pub(crate)fn new()->Self{
        @store::@inline{@len:0,@buf:[@key::ZERO;@size]}
      }
      #[inline]pub(crate)fn @push(&mut self,@idx:@key,@pool:&Lock<Vec<@record>>)->bool{
        match self{
          @store::@heap(@existing)=>@existing.@insert(@idx),
          @store::@inline{@len,@buf}=>{
            let @n=usize::from(*@len);
            if @buf[..@n].contains(&@idx){false}
            else if @n<@size{
              @buf[@n]=@idx;*@len+=1;true
            }else{
              let @seeded=*@buf;
              let mut @item=@pool.lock().pop().unwrap_or_default();
              @item.@clear();
              @item.@seed(&@seeded);
              @item.@insert(@idx);
              *self=@store::@heap(@item);
              true
            }
          }
        }
      }
      #[inline]pub(crate)fn @values(&self)->&[@key]{
        match self{
          @store::@inline{@len,@buf}=>&@buf[..usize::from(*@len)],
          @store::@heap(@taken)=>&@taken.@list,
        }
      }
    }
    #[derive(Debug,Default)]pub(crate)struct @record{
      @list:Vec<@key>,@table:IndexVec<@key,u8>,@epoch:u8,
    }
    impl @record{
      fn @seed(&mut self,@input:&[@key]){
        debug_assert!(self.@list.is_empty());
        let @generation=self.@epoch;
        for &@k in @input{*self.@slot(@k)=@generation;}
        self.@list.extend_from_slice(@input);
      }
      #[inline]fn @insert(&mut self,@i:@key)->bool{
        let @state=self.@epoch;let @ptr=self.@slot(@i);
        if *@ptr==@state{false}else{
          *@ptr=@state;self.@list.push(@i);true
        }
      }
      #[inline]fn @slot(&mut self,@id:@key)->&mut u8{
        let @id=@id.as_usize();
        if @id>=self.@table.raw.len(){
          self.@table.raw.resize((@id+1).next_power_of_two().max(@@minimum),0);
        }
        &mut self.@table.raw[@id]
      }
      fn @clear(&mut self){
        self.@list.clear();
        self.@epoch=self.@epoch.wrapping_add(1);
        if self.@epoch==0{
          self.@table.raw.fill(0);
          self.@epoch=1;
        }
      }
      #[inline]pub(crate)fn @release(self,@lock:&Lock<Vec<@record>>){
        const @bound:usize=@@limit;
        let mut @borrow=@lock.lock();
        if @borrow.len()<@bound{@borrow.push(self);}
      }
    }
  `);
}

export function epochStorage(tokens:Row,get:()=>RecordIndex,checks:boolean){
  if(!["Lock","unwrap_or_default","wrapping_add","next_power_of_two","extend_from_slice","IndexVec"].every(t=>tokens.includes(t)))return;
  const row:Row=[],comments=new Map<number,Row>();
  for(const t of tokens){
    if(!t.startsWith("//")){row.push(t);continue;}
    const lines=comments.get(row.length)??[];
    lines.push(t);comments.set(row.length,lines);
  }
  const a=storage(row);
  if(!a)return;
  const [capacity,minimum,limit]=[a.capacity[0],a.minimum[0],a.limit[0]];
  need([capacity,minimum,limit].every(n=>/^(0|[1-9][0-9]*)$/.test(n)&&Number(n)<=0xffff_ffff)&&Number(capacity)<=255,
    "inline and epoch bounds");
  const ctx=get();
  inputs(ctx,a,checks);
  const render=(parts:TemplateStringsArray,...values:string[])=>parts.map((s,i)=>print(a,s)+(values[i]??"")).join("");
  const note=(name:string,pad=0)=>{
    const k=a[name]?.[0]??name;
    const offset=row.findIndex((t,i)=>t===k&&comments.has(i));
    const lines=comments.get(offset)??[];
    comments.delete(offset);
    return lines.map(line=>" ".repeat(pad)+line+"\n").join("");
  };
  // A temporary lock in a let initializer drops at the semicolon.
  // A named borrow lives through the surrounding method, even on panic.
  const fresh=(stem:string)=>{while(row.includes(stem))stem+="_";return [stem];};
  a.guard=fresh("p");
  if(a.lock[0]===a.borrow[0])a.lock=[a.borrow[0]==="lock"?"held":"lock"];
  const ts=render`${note("use")}import { Lock, IndexVec, @key, usize, u8, bool, Vec, debug_assert, next_power_of_two, repeat, prefix } from ${JSON.stringify(ctx.relative(ctx.scope,"imports"))};

${note("pub")}export const @size: usize = ${capacity};

${note("#")}export class @store {
    constructor(public self:
${note("inline",8)}        { @inline: { @len: u8, @buf: @key[] }, @heap: null } |
${note("heap",8)}        { @inline: null, @heap: @record }
    ) {}

    static new(): @store {
        return new @store({ @heap: null, @inline: { @len: 0, @buf: repeat(@key.ZERO, @size) } });
    }

${note("#",4)}    @push(@idx: @key, @pool: Lock<Vec<@record>>): bool {
        let self = this.self;
        if (self.@heap) return self.@heap.@insert(@idx);
        let { @len, @buf } = self.@inline;
        let @n = usize.from(@len);
        if (@buf.slice(0, @n).includes(@idx)) {
            return false;
        } else if (@n < @size) {
            @buf.fill(@idx, @n, @n + 1);
            self.@inline.@len += 1;
            return true;
        } else {
${note("let",12)}            let @seeded = [...@buf];
            let @item;
            {
                using @guard = @pool.lock();
                @item = @guard.pop().unwrap_or_default(@record);
            }
            @item.@clear();
            @item.@seed(@seeded);
            @item.@insert(@idx);
            this.self = { @inline: null, @heap: @item };
            return true;
        }
    }

${note("#",4)}    @values(): readonly @key[] {
        let self = this.self;
        if (self.@inline) {
            let { @len, @buf } = self.@inline;
            return prefix(@buf, usize.from(@len));
        }
        let { @heap: @taken } = self;
        return @taken.@list.raw;
    }
}

${note("#")}export class @record {
${note("list",4)}    @list = new Vec<@key>();
${note("table",4)}    @table = new IndexVec<@key, u8>();
    @epoch: u8 = 0;

${note("fn",4)}    @seed(@input: readonly @key[]) {
        let self = this;
        debug_assert?.(self.@list.is_empty());
        let @generation = self.@epoch;
        for (let @k of @input) {
            self.@slot(@k).value = @generation;
        }
        self.@list.extend_from_slice(@input);
    }

${note("#",4)}    @insert(@i: @key): bool {
        let self = this;
        let @state = self.@epoch;
        let @ptr = self.@slot(@i);
        if (@ptr.value === @state) {
            return false;
        } else {
            @ptr.value = @state;
            self.@list.push(@i);
            return true;
        }
    }

${note("#",4)}    @slot(@id: @key) {
        let self = this;
        @id = @key.as_usize(@id);
        if (@id >= self.@table.raw.len()) {
${note("self",12)}            self.@table.raw.resize(Math.max(next_power_of_two(@id + 1), ${minimum}), 0);
        }
        return self.@table.raw.at(@id);
    }

${note("fn",4)}    @clear() {
        let self = this;
        self.@list.clear();
        self.@epoch = u8.wrapping_add(self.@epoch, 1);
        if (self.@epoch === 0) {
            self.@table.raw.fill(0);
            self.@epoch = 1;
        }
    }

${note("#",4)}    @release(@lock: Lock<Vec<@record>>) {
        const @bound: usize = ${limit};
        using @borrow = @lock.lock();
        if (@borrow.len() < @bound) {
            @borrow.push(this);
        }
    }
}
`;
  return ts+[...comments.values()].flat().map(t=>t+"\n").join("");
}
