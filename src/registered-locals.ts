// Per-agent registry and a shared counter. Bind the two local storage
// declarations, verify their uses together and preserve lock release on
// failure. The initializer must be consumed once, in ascending slot order.
import {bind,print,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {same} from "./query-contract";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {modeApi} from "./thread-stores";
import {need} from "./traversal-model";

function dependencies(ctx:RecordIndex){
  const {scope:s}=ctx;
  for(const [n,id] of [
    ["Cell","core::cell::Cell"],["OnceCell","core::cell::once::OnceCell"],
    ["NonZero","core::num::nonzero::NonZero"],["Arc","alloc::rcs::arc::Arc"],
    ["Deref","core::ops::deref::Deref"],["ptr","core::ptr"],
  ])need(s.find([n])?.external===id,"worker storage input "+n);
  const m=s.find(["Mutex"]);
  need(m?.external==="parking_lot::Mutex"||m?.kind==="type"&&m.name==="Mutex"&&m.owner.registry==="parking_lot-0.12.5"&&
    m.owner.id==="parking_lot::mutex","worker count mutex");
  need(s.primitive("usize")&&["drop","Clone","Copy","PartialEq","Default","Box","Send","Sync",
    "Iterator","FnMut","thread_local","panic"].every(k=>s.prelude(k))&&
    !s.macro(["thread_local"])&&!s.macro(["panic"]),"worker declarations");
  const hint=binding(s,"outline","fn"),aligned=binding(s,"CacheAligned","struct");
  same(s,"crate::outline",hint);
  same(s,"crate::sync::CacheAligned",aligned);
  const d=decl(hint);
  read(d.row.slice(d.start),"fn outline<@F:FnOnce()->@R,@R>(@arg:@F)->@R{@arg()}");
  need(hint.owner.prelude("FnOnce"),"shadowed outline");
  const api=modeApi(ctx,aligned.owner);
  ctx.provide(s,"imports",`export { Tuple, type FnMut, Cell, OnceCell, NonZero, type Deref, ptr, Arc, CountMutex as Mutex,
    type usize, thread_local, panic, type OwnedBox as Box, Values as Iterator, range, type Default, drop } from "@rc2ts/sync";
export { outline } from "@rc2ts/collections";
export { CacheAligned } from ${JSON.stringify(api.spec)};
`);
}
function protocol(t:Row){
  return bind(t,`
    use std::cell::{Cell,OnceCell};
    use std::num::NonZero;
    use std::ops::Deref;
    use std::ptr;
    use std::sync::Arc;
    use parking_lot::Mutex;
    use crate::outline;
    use crate::sync::CacheAligned;
    #[derive(Clone,Copy,PartialEq)] struct @id(*const @state);
    impl @id{
      #[inline(always)]fn @verify(self)->usize{
        let (@got,@number)=@thread.with(|@read|(@read.@which.get(),@read.@index.get()));
        if @got==self{@number}else{outline(||panic!(@@wrong))}
      }
    }
    struct @state{@limit:NonZero<usize>,@count:Mutex<usize>,}
    #[derive(Clone)]pub struct @group(Arc<@state>);
    thread_local!{static @once:OnceCell<@group>=const{OnceCell::new()};}
    struct @binding{@which:Cell<@id>,@index:Cell<usize>,}
    thread_local!{static @thread:@binding=const{@binding{
      @which:Cell::new(@id(ptr::null())),
      @index:Cell::new(0),
    }};}
    impl @group{
      pub fn @create(@limit:NonZero<usize>)->Self{
        @group(Arc::new(@state{@limit,@count:Mutex::new(0)}))
      }
      pub fn @current()->Self{
        @once.with(|@peek|@peek.get().cloned().expect(@@absent))
      }
      pub fn @register(&self){
        let mut @guard=self.0.@count.lock();
        if *@guard<self.0.@limit.get(){
          @once.with(|@slot|{
            if @slot.get().is_some(){drop(@guard);panic!(@@again);}
            @slot.set(self.clone()).ok();
            @thread.with(|@fill|{
              @fill.@which.set(self.@identity());
              @fill.@index.set(*@guard);
            });
            *@guard+=1;
          });
        }else{drop(@guard);panic!(@@full);}
      }
      fn @identity(&self)->@id{@id(&*self.0)}
    }
    pub struct @wrapper<@t>{@values:Box<[CacheAligned<@t>]>,@owner:@group,}
    unsafe impl<@t:Send>Sync for @wrapper<@t>{}
    impl<@t>@wrapper<@t>{
      #[inline]pub fn @new<@f:FnMut(usize)->@t>(mut @initial:@f)->@wrapper<@t>{
        let @owner=@group::@current();
        @wrapper{@values:(0..@owner.0.@limit.get()).map(|@i|CacheAligned(@initial(@i))).collect(),@owner,}
      }
      #[inline]pub fn @consume(self)->impl Iterator<Item=@t>{
        self.@values.into_vec().into_iter().map(|@local|@local.0)
      }
    }
    impl<@t>Deref for @wrapper<@t>{
      type Target=@t;
      #[inline(always)]fn deref(&self)->&@t{
        unsafe{&self.@values.get_unchecked(self.@owner.@identity().@verify()).0}
      }
    }
    impl<@t:Default>Default for @wrapper<@t>{
      fn default()->Self{@wrapper::@new(|_|@t::default())}
    }`);
}
function message(a:Captures,key:string){
  const s=stringToken(a[key][0]);
  need(s!==undefined&&!/[{}]/.test(s),"literal panic required");
  return JSON.stringify(s);
}
export function registeredLocals(tokens:Row,get:()=>RecordIndex){
  if(!["OnceCell","Mutex","thread_local","CacheAligned","get_unchecked"].every(k=>tokens.includes(k)))return;
  const row:Row=[],comments:{at:number,text:string}[]=[];
  for(const token of tokens){
    if(token.startsWith("//"))comments.push({at:row.length,text:token});
    else row.push(token);
  }
  const a=protocol(row);
  if(!a)return;
  const ctx=get();
  dependencies(ctx);
  const imports="Tuple, FnMut, Cell, OnceCell, NonZero, Deref, ptr, Arc, Mutex, outline, CacheAligned, usize, thread_local, panic, Box, Iterator, range, Default, drop";
  const globals=["id","state","group","wrapper","thread","once","binding"].map(k=>typeName(a[k][0]));
  const names=imports.split(", ").concat(globals);
  need(new Set(names).size===names.length,"worker module names");
  for(const keys of ["limit count","which index","values owner consume","got number","guard slot fill","owner initial i","register identity","current create"]){
    const vars=keys.split(" ").map(k=>memberName(a[k][0]));
    need(new Set(vars).size===vars.length&&vars.every(n=>!["constructor","self","clone","_0","deref"].includes(n)),"worker member names");
  }
  for(const k of ["got","number","read","limit","guard","slot","fill","peek","t","owner","initial","i","local"])
    need(!names.includes(typeName(a[k][0])),"worker binding shadows dependency");
  need(!["new","default"].includes(a.current[0])&&a.new[0]!=="default"&&
    !["eq","constructor"].includes(a.verify[0]),"worker impl collision");
  let pos=0;
  const notes=(key:string,pad=0,marker="fn")=>{
    const at=key?row.findIndex((v,i)=>v===a[key][0]&&row[i-1]===marker&&(key!=="new"||row[i+1]==="<")):row.length;
    const end=at+1;
    let text="";
    while(pos<comments.length&&comments[pos].at<end)text+=" ".repeat(pad)+comments[pos++].text+"\n";
    return text;
  };
  const render=(parts:TemplateStringsArray,...rest:string[])=>parts.map((s,i)=>print(a,s)+(rest[i]??"")).join("");
  return render`import { ${imports} } from ${JSON.stringify(ctx.relative(ctx.scope,"imports"))};

${notes("id",0,"struct")}class @id extends ptr.Const<@state> {
${notes("verify",4)}    @verify(): usize {
        let [@got, @number] = @thread.with(@read => [@read.@which.get(), @read.@index.get()]);
        if (this.eq(@got)) {
            return @number;
        } else {
            return outline(() => panic(${message(a,"wrong")}))();
        }
    }
}

interface @state {
    @limit: NonZero<usize>;
    @count: Mutex<usize>;
}

${notes("once",0,"static")}const @once = thread_local.cell<OnceCell<@group>>(() => OnceCell.new());

interface @binding {
    @which: Cell<@id>;
    @index: Cell<usize>;
}

${notes("thread",0,"static")}const @thread = thread_local.record<@binding>(() => ({
    @which: Cell.new(new @id(ptr.null())),
    @index: Cell.num(0),
}));

export class @group extends Tuple<Arc<@state>> {
${notes("create",4)}    static @create(@limit: NonZero<usize>): @group {
        return new @group(Arc.new({ @limit, @count: Mutex.new(0) }));
    }

${notes("current",4)}    static @current() {
        return @once.with(@peek => @peek.get().cloned().expect(${message(a,"absent")}));
    }

${notes("register",4)}    @register() {
        const self = this;
        using @guard = self._0.@count.lock();
        if (@guard._0 < self._0.@limit.get()) {
            @once.with(@slot => {
                if (@slot.get().is_some()) {
                    drop(@guard);
                    panic(${message(a,"again")});
                }
                @slot.set(self.clone()).ok();
                @thread.with(@fill => {
                    @fill.@which.set(self.@identity());
                    @fill.@index.set(@guard._0);
                });
                @guard._0 += 1;
            });
        } else {
            drop(@guard);
            panic(${message(a,"full")});
        }
    }

${notes("identity",4)}    @identity(): @id {
        return new @id(this._0);
    }
}

${notes("wrapper",0,"struct")}export class @wrapper<@t> implements Deref<@t> {
    constructor(readonly @values: Box<CacheAligned<@t>[]>, readonly @owner: @group) {}

${notes("new",4)}    static @new<@t>(@initial: FnMut<usize, @t>): @wrapper<@t> {
        let @owner = @group.@current();
        return new @wrapper(range(0, @owner._0.@limit.get())
            .map(@initial).map(@i => CacheAligned(@i)).collect(), @owner);
    }

${notes("consume",4)}    @consume(): Iterator<@t> {
        return this.@values.into_vec().into_iter().map(([@local]) => @local);
    }

    deref(): @t {
${notes("",8)}        const self = this;
        return self.@values.get_unchecked(self.@owner.@identity().@verify())[0];
    }

    static default<@t>(@t: Default<@t>): @wrapper<@t> {
        return @wrapper.@new(_ => @t.default());
    }
}
`;
}
