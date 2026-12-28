// Resolve a clocked set and its consumer's callback methods before lowering
// any body. Callback arguments are values produced by this same module.
import {ensure} from "./body-inputs";
import {binding} from "./host-project";
import {metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import {members,method,type Method} from "./receiver-types";
import {recordFields,variants} from "./record-fields";
import {attributes,type RecordBinding,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd,itemEnd,rustTokens} from "./rust";
import {readDirective,type Directives} from "./use";

type RecordType={name:string;fields:Map<string,string>;private:boolean;methods:Map<string,Method>;drop?:Method};
export function includes(row:Row,source:string){
  const t=rustTokens(source);
  return row.some((s,i)=>s===t[0]&&t.every((v,j)=>row[i+j]===v));
}

export function checkLock(b:RecordBinding){
  ensure(b.owner.local&&b.kind==="struct","expected lock");
  const {implementations,tokens}=b.owner.source();
  const body=implementations.filter(d=>shape(d.row.slice(d.start,d.start+9),"impl<T>Lock<T>{")).flatMap(d=>d.row);
  ensure(includes(body,"pub fn new(inner:T)->Self {")&&
    includes(body,"pub fn borrow(&self)->LockGuard<'_,T>{self.lock()}")&&
    includes(body,"pub fn borrow_mut(&self)->LockGuard<'_,T>{self.lock()}")&&
    includes(body,"if self.mode_union.no_sync.replace(LOCKED)==LOCKED{hint::cold_path();lock_held()}")&&
    includes(tokens,'panic!("lock was already held")')&&includes(tokens,"impl<'a,T:'a> Drop for LockGuard<'a,T>{")&&
    includes(tokens,"let cell=unsafe{&self.lock.mode_union.no_sync};debug_assert!(cell.get());cell.set(false);"),
    "unsupported lock protocol");
}

type Event={input:string;output:string};
export class ClockInputs{
  readonly records=new Map<string,RecordType>();
  readonly enums=new Map<string,string[]>();
  readonly methods=new Map<string,Event>();
  readonly receiver:RecordBinding;
  readonly order:Row=[];
  constructor(readonly ctx:RecordIndex,row:Row){
    const {scope}=ctx,d:Directives={uses:[],modules:[]};
    let i=0;
    while(row[i]==="use")i=readDirective(row,i,d);
    const used=new Set<string>();
    let receiver:RecordBinding|undefined;
    for(const u of d.uses){
      const name=u.local,b=scope.find(u.path);
      ensure(!u.glob&&b&&b.name===name&&scope.find([name])?.owner===b.owner&&!used.has(name),"unresolved clock import "+name);
      used.add(name);
      if(name==="Instant")ensure(b.external==="std::time::Instant","invalid clock source");
      else if(name==="FxHashSet")ensure(b.hashSet&&includes(b.owner.packageTokens?.()??[],
        "pub type FxHashSet<V> = HashSet<V,FxBuildHasher>;"),"unverified set");
      else if(name==="Lock")checkLock(b);
      else {
        ensure(!receiver&&b.owner.local&&b.kind==="struct","unknown callback input");
        receiver=b;
      }
    }
    ensure(receiver&&used.has("Instant")&&used.has("Lock")&&used.has("FxHashSet"),"missing clock dependencies");
    for(const id of ["Option","Some","None","Drop","format"])ensure(scope.prelude(id),"shadowed "+id);
    ensure(scope.primitive("u128")&&scope.primitive("bool")&&!scope.macro(["format"]),"invalid clock prelude");
    this.receiver=receiver;
    const impls:Row[]=[];
    while(i<row.length){
      const {attrs,end}=attributes(row,i);
      const stop=itemEnd(row,end),t=row.slice(end,stop);
      i=stop;
      if(t[0]==="impl"&&!attrs.length){impls.push(t);continue;}
      ensure(attrs.every(a=>metadataAttribute(a)||a[0]==="derive"&&a[1]==="("&&
        a.slice(2,-1).every(v=>["Copy","Clone","Debug","PartialEq","Eq","Hash",","].includes(v))),"unsupported clock derive");
      const open=t.indexOf("{"),name=binding(t[2]);
      ensure(t[0]==="pub"&&!used.has(name)&&!this.order.includes(name)&&groupEnd(t,open)===t.length,"invalid clock record");
      this.order.push(name);
      if(shape(t.slice(0,open),"pub enum @name",{name})){
        const cases=variants(t.slice(open+1,-1));
        ensure(cases.size&&[...cases.values()].every(v=>!v.fields&&!v.tuple)&&
          attrs.some(a=>a.includes("Debug")),"expected Debug fieldless enum");
        this.enums.set(name,[...cases.keys()]);
      }else{
        ensure(shape(t.slice(0,open),"pub struct @name",{name})||shape(t.slice(0,open),"pub struct @name<'@a>",{name}),
          "expected clock struct");
        const fields=new Map<string,string>();
        const schema=recordFields(t.slice(open+1,-1));
        for(const f of schema.values()){
          ensure(!f.initial&&(f.vis==="pub"||!f.vis),"invalid clock field");
          fields.set(binding(f.name),f.type.join(""));
        }
        const publicFields=[...schema.values()].filter(f=>f.vis).length;
        ensure(fields.size&&(!publicFields||publicFields===fields.size),"mixed record visibility");
        this.records.set(name,{name,fields,private:!publicFields,methods:new Map()});
      }
    }
    for(const t of impls){
      const open=t.indexOf("{"),head=t.slice(0,open);
      const drop=shape(head,"impl<'@a> Drop for @name<'@a>");
      const target=drop??shape(head,"impl @name")??shape(head,"impl<'@a> @name<'@a>");
      const rec=target&&this.records.get(target.name);
      ensure(rec,"invalid clock impl");
      for(const d of members(t,open)){
        const m=method(d);
        ensure(m?.body&&m.generics.every(p=>p.length===2&&p[0]==="'")&&!m.predicates.length&&
          !d.attrs.length&&!rec.methods.has(m.name),"unsupported clock method");
        if(drop){
          ensure(!rec.drop&&m.name==="drop"&&m.receiver==="mut"&&!m.params.length&&!m.result.length,"invalid Drop");
          rec.drop=m;
        }else{
          ensure(m.receiver!=="mut"&&(!d.vis||d.vis==="pub"),"unsupported receiver");
          rec.methods.set(m.name==="new"?m.name:binding(m.name),m);
        }
      }
    }
  }
  type(raw:string,self:string):string{
    const t=raw.replace(/<'(?:\w+)>$/,"");
    if(t==="Self")return self;
    if(t==="")return "void";
    if(this.enums.has(t)||this.records.has(t)||["Instant","bool","u128",this.receiver.name].includes(t))return t;
    if(t==="Option<Instant>")return "Instant | null";
    const set=/^Lock<FxHashSet<(\w+)>>$/.exec(t);
    ensure(set&&this.enums.has(set[1]),"unsupported clock type "+raw);
    return t;
  }
  event(name:string){
    const known=this.methods.get(name);
    if(known)return known;
    const {owner,name:receiver}=this.receiver;
    const items=owner.source().implementations.flatMap(d=>{
      const open=d.row.indexOf("{",d.start),head=d.row.slice(d.start,open);
      if(!shape(head,"impl<'@a> @receiver<'@a>",{receiver}))return [];
      return [...members(d.row,open)].filter(it=>it.vis==="pub"&&it.row[it.start+1]===name);
    });
    ensure(items.length===1,"missing callback "+name);
    const {row,start}=items[0],head=row.slice(start,row.indexOf("{",start));
    const m=shape(head,"fn @name(&self,@arg:@record)",{name});
    const bug=shape(head,"fn @name(self,@arg:impl Into<Cow<'static,str>>)->!",{name});
    if(bug)ensure(owner.find(["Cow"])?.external==="alloc::borrow::Cow"&&owner.prelude("Into")&&owner.primitive("str"),"invalid message type");
    ensure(bug||m&&this.records.has(m.record)&&owner.find([m.record])?.owner===this.ctx.scope,"unsupported callback "+name);
    const value=bug?{input:"string",output:"never"}:{input:m!.record,output:"void"};
    this.methods.set(name,value);
    return value;
  }
  contract(){
    const {ctx,receiver}=this;
    const path=ctx.relative(ctx.scope);
    const methods=Array.from(this.methods,([name,v])=>"    "+name+"(value: "+
      (v.input==="string"?"string":'import("'+path+'").'+v.input)+"): "+v.output+";");
    ensure(methods.length,"missing callback calls");
    const code="export interface "+receiver.name+" {\n"+methods.join("\n")+"\n}\n";
    return ctx.contractType(receiver,code);
  }
}
