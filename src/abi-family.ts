// A reversible enum table with packed indices and ordered hash writes.
// Consume the same verified matcher and all its rows as the parse-only
// projection. Reject omitted alternatives before relying on row identity.
import {read,inside} from "./choice-head";
import {parseTable,tableSource} from "./enum-parse-table";
import {enumInputs} from "./enum-family-inputs";
import {distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {methodRows,matchRows,requireShape,shape} from "./record-repetitions";
import {localModule} from "./scalar-cursor";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

type Table=ReturnType<typeof tableSource>;
function packed({n,extra,table,entries}:Table){
  const a=read(extra,`
    const fn @equal(&self,@that:&Self)->bool{match(self,@that){
      $(($@e::$@key $({@field:$@flag})*,$@e::$@key $({@field:$@flag})*)=>true,)*
      _=>false,
    }}
    pub const fn @pack(&self)->u8{
      let mut @index=0;
      while @index<$@e::@all.len(){
        if self.@equal(&$@e::@all[@index]){return @index as u8;}
        @index+=1;
      }
      panic!(@@missing);
    }
    pub const fn @unpack(@i:u8)->Self{
      let @i=@i as usize;
      assert!(@i<$@e::@all.len(),@@invalid);
      $@e::@all[@i]
    }`);
  for(const [key,word] of Object.entries(a)){
    need(word.length===1&&(!Object.hasOwn(n,key)||word[0]===n[key]),"inconsistent index matcher "+key);
    if(!["missing","invalid"].includes(key))n[key]=typeName(word[0]);
  }
  const variants=[...table.cases.keys()].map(typeName);
  need(entries.length<=256&&new Set(table.arms.map(({expr})=>stringToken(expr[0]))).size===entries.length&&
    [...table.cases.values()].every(v=>table.data.get(v.name)?.size===(v.fields?2:1)),"complete reversible u8 table");
  const msg=(x:Row)=>{
    const text=stringToken(x[0]);need(text!==undefined&&!/[{}]/.test(text),"literal panic");
    return JSON.stringify(text);
  };
  distinct([n.text,n.pack,n.equal,"constructor","row","kind","to_string"]);
  distinct([n.all,n.unpack,"length","name","prototype","from_str"]);
  const placeholders:Record<string,string>={missing:msg(a.missing),invalid:msg(a.invalid),
    entries:entries.map(x=>"        "+x).join("\n")};
  return substitute(`enum Kind {
    ${variants.join(",\n    ")},
}

const Self=Kind, tag=tags(Kind);
type Self=@name;
const @rule: Self[]=[];
export class @name {
    static get @all():readonly Self[]{ return @rule; }
    private constructor(readonly row:Row){}
    get kind(){ return tag.get(this.row[0])!; }
    to_string(){ return display(this,fmt) }
    @text():str { return this.row.length===2 ? this.row[1] : this.row[2]; }
    @equal(@that:Self):bool { return this.row===@that.row; }
    @pack():u8 {
        let @index=0;
        while(@index<@name.@all.length) {
            if(this.@equal(@name.@all[@index])) { return @index as u8; }
            @index+=1;
        }
        panic($missing)
    }
    static @unpack(@i:u8):Self {
        assert(u8(@i)<@name.@all.length,$invalid);
        return @name.@all.at(@i)!
    }
    static from_str(@s:str):Result<@name,@error> {
        for(const v of @rule) if(v.@text()===@s) return Result.Ok(v)
        return Result.Err(@error.@unknown)
    }
    static {
        for(const row of [
$entries
        ] as const) @rule.push(new @name(row));
    }
}`,n)
    .replace(/\$(missing|invalid|entries)/g,(_,key)=>placeholders[key]);
}

function selectors(row:Row,{n,table}:Table){
  const out:Row=[];
  const m=read(row,"impl @name @@body",{name:[n.name]});
  const methods=methodRows(inside(m.body));
  need(methods.size>0,"expected classification methods");
  for(const [name,method] of methods){
    const h=read(method,"fn @method(self)->@ret @@body"),ret=h.ret[0],body=inside(h.body);
    need(ret==="bool"||ret===n.status,"unexpected status type");
    const signature="export function "+name+"(self:Self):"+ret+" {";
    if(body[0]==="use"){
      const a=read(body,"use @name::*; matches!(self, @@@variants)",{name:[n.name]});
      const keys=a.variants.filter((x,i)=>i%2===0);
      need(ret==="bool"&&a.variants.length===keys.length*2-1&&a.variants.every((v,i)=>i%2?v==="|":table.data.get(v)?.has("")),
        "expected unit alternatives");
      distinct(keys);
      out.push(signature,"    return matches(self.kind, "+keys.map(k=>"Self."+k).join(", ")+");","}");
      continue;
    }
    const arms=matchRows(body,2),seen=new Set<string>(),lines:Row=[];
    need(body[1]==="self"&&arms?.length,"expected match on receiver");
    let prefix="",fallback=false;
    for(const {pattern,expr} of arms){
      const result=ret==="bool"?expr[0]:expr.join("").replace("::",".");
      need(!fallback&&(ret==="bool"?expr.length===1&&["true","false"].includes(result)
        :expr.length===3&&expr[0]===n.status&&expr[1]==="::"&&[n.no,n.yes].includes(expr[2])),"literal status arm");
      if(pattern.length===1&&pattern[0]==="_"){fallback=true;lines.push(result);continue;}
      const names:Row=[];
      for(let start=0;start<pattern.length;){
        const bar=pattern.indexOf("|",start),end=bar<0?pattern.length:bar;
        const p=pattern.slice(start,end),key=p[2],item=table.cases.get(key);
        prefix||=p[0];
        need(end!==pattern.length-1&&[n.name,"Self"].includes(prefix)&&p[0]===prefix&&item&&!seen.has(key)&&
          shape(p,item.fields?"@owner::@variant{..}":"@owner::@variant"),"invalid variant selection");
        names.push(prefix+"."+key);seen.add(key);start=end+1;
      }
      lines.push("["+names.join(", ")+"], "+result);
    }
    need(seen.size>0&&(fallback||seen.size===table.cases.size),"non-exhaustive classification");
    out.push(signature);
    if(prefix!=="Self")out.push("    const "+prefix+"=Self;");
    out.push("    return match(self.kind,",...lines.map(l=>"        "+l+","),"    )","}");
  }
  return {out,names:[...methods.keys()]};
}

function ordering(items:Row[],{order,n}:Table){
  need(order.every((row,i)=>row.join(" ")===items[i+3].join(" ")),"different comparison implementations");
  requireShape(items[6],"impl Eq for @name {}",n);
  const h=read(items[7],`impl @name{
    fn @inner(&self,@h:&mut impl Hasher){
      @h.write(self.@text().as_bytes());
      @h.write_u8(@@separator);
      @h.write_u32(u32::from_be_bytes(*@@bytes));
    }
  }`,{name:[n.name],text:[n.text]});
  const byte=h.separator[0],bytes=h.bytes[0];
  need(/^(?:0x[0-9a-fA-F]{1,2}|0|[1-9][0-9]{0,2})$/.test(byte)&&Number(byte)<256&&/^b"([a-zA-Z0-9 ]|\\0){4}"$/.test(bytes),"literal byte domain");
  n.h=typeName(h.h[0]);n.inner=typeName(h.inner[0]);
  requireShape(items[8],`impl Hash for @name{fn hash<@H:Hasher>(&self,@state:&mut @H){self.@inner(@state);}}`,n);
  requireShape(items[9],`impl StableHash for @name{#[inline] fn stable_hash<@C:StableHashCtxt>(&self,_:&mut @C,@w:&mut StableHasher){self.@inner(@w);}}`,n);
  requireShape(items[10],`impl StableOrd for @name{const CAN_USE_UNSTABLE_SORT:bool=true;const THIS_IMPLEMENTATION_HAS_BEEN_TRIPLE_CHECKED:()=();}`,n);
  requireShape(items[11],`#[cfg(feature="nightly")] rustc_error_messages::into_diag_arg_using_display!(@name);`,n);
  requireShape(items[12],`#[derive(Debug)] pub enum @status { @no, @yes, @unstable{ @symbol:Symbol }, }`,n);
  distinct([n.no,n.yes,n.unstable]);
  distinct([n.inner,n.state,"self"]);
  distinct([n.inner,n.w,"self"]);
  return substitute(`export function cmp(self:Self, @rhs:Self):Ordering{ return str.cmp(self.@text(),@rhs.@text()); }
export function partial_cmp(self:Self, @arg:Self):Option<Ordering>{ return Some(cmp(self,@arg)); }
export function eq(self:Self, @other:Self):bool{ return cmp(self,@other)===Ordering.Equal; }
function @inner(self:Self, @h:Hasher){
    @h.write(as_bytes(self.@text()));
    @h.write_u8(${byte});
    @h.write_u32(u32.from_be_bytes(as_bytes(${bytes.slice(1)})));
}
export function hash<@H extends Hasher>(self:Self, @state:@H){
    @inner(self,@state);
}
export function stable_hash<@C extends StableHashCtxt>(self:Self, _:@C, @w:StableHasher){
    @inner(self,@w);
}
export const CAN_USE_UNSTABLE_SORT:bool=true;
export const THIS_IMPLEMENTATION_HAS_BEEN_TRIPLE_CHECKED=undefined;
export const full_string=into_diag_arg_using_display<@name>();

export const @status={@no:0, @yes:1} as const;
export type @status=0|1|{@unstable:{@symbol:Symbol}};`,n);
}

function accessors(items:Row[],{n,table}:Table){
  requireShape(items[14],`pub fn @names()->Vec<&'static str>{ @name::@all.iter().map(|@v|@v.@text()).collect() }`,n);
  requireShape(items[15],`impl @name{
    pub const @fallback:@name=@name::@keyName{@field:@value};
    pub fn @alias(self)->&'static str{self.@text()}
  }`,n);
  requireShape(items[16],String.raw`impl fmt::Display for @name{
    fn fmt(&self,@f:&mut fmt::Formatter<'_>)->fmt::Result{write!(@f,"\"{}\"",self.@text())}
  }`,n);
  // The literal constructor selects one canonical row. Resolve its packed
  // value from the expanded arm order, preserving identity without mixing
  // the parse projection and the full enum inside Result.unwrap().
  const fallback=table.arms.findIndex(({pattern})=>pattern[2]===n.keyName&&pattern[6]===n.value);
  need(fallback>=0,"expected table fallback");
  return substitute(String.raw`export function @names():Vec<str>{
    return Array.from(@name.@all, @v=>@v.@text());
}
export const @fallback:@name=@name.@unpack(${fallback});
export function @alias(self:Self):str{ return self.@text(); }
export function fmt(self:Self, @f:std.fmt.Formatter):std.fmt.Result{
    return write(@f,"\"{}\"",self.@text());
}`,n);
}

export function enumFamilies(tokens:Row,get:()=>RecordIndex){
  if(!["macro_rules","StableOrd","from_str","write_u32","matches"].every(k=>tokens.includes(k)))return;
  const {items,imports,header,footer}=sections(tokens);
  const use=shape(imports,`use std::cmp::Ordering;use std::fmt;use std::hash::{Hash,Hasher};
    use rustc_data_structures::stable_hash::{StableHash,StableHashCtxt,StableHasher,StableOrd};
    use rustc_macros::{Decodable,Encodable};use rustc_span::Symbol;use crate::@error;`);
  if(!use)return;
  const ctx=get(),s=ctx.scope,rows=items.map(it=>it.body);
  need(items.length===17,"enum table items");
  const a=read(rows[0],"#[derive(Clone,Copy,Debug)] #[derive(Encodable,Decodable)] pub enum @name @@body");
  const b=s.find(a.name);
  need(b?.owner===s&&b.kind==="enum"&&b.name===a.name[0],"enum table owner");
  need(rows[0].join(" ")===s.source().items.get(b.name)?.row.join(" "),"inconsistent enum declaration");
  const result=parseTable(ctx,b),{n,table}=result;
  const call=s.source().calls.find(c=>c.row.join(" ")===rows[2].join(" "));
  need(n.error===use.error&&call&&call.definition.join(" ")===rows[1].join(" ")&&table.row.join(" ")===rows[2].join(" "),"table declaration");
  n.rule=typeName(rows[2][0]);
  const body=packed(result),traits=ordering(rows,result),methods=selectors(rows[13],result),tail=accessors(rows,result);
  const imported=["Ordering","std","Hasher","StableHashCtxt","StableHasher","Symbol",n.error,"Result","bool","str","u8",
    "assert","as_bytes","u32","Row","matches","match","panic","write","Vec","Option","Some","tags","display","into_diag_arg_using_display"];
  const scope=[...imported,...methods.names,n.name,n.rule,n.inner,n.status,n.fallback,n.names,n.alias,
    "Self","Kind","tag","full_string","hash","stable_hash","cmp","partial_cmp","eq","fmt","Array",
    "CAN_USE_UNSTABLE_SORT","THIS_IMPLEMENTATION_HAS_BEEN_TRIPLE_CHECKED"];
  distinct(scope);
  for(const key of [n.h,n.i,n.that,n.index,n.s,n.f,n.state,n.w,n.v,n.rhs,n.arg,n.other])
    need(![...scope,"self","_"].includes(key),"table variable shadowing");
  enumInputs(ctx,result);
  const notes=(i:number,j:number)=>items.slice(i,j).flatMap(x=>[...x.docs,...x.comments]);
  return [...header,"import { "+imported.join(", ")+" } from "+JSON.stringify(localModule(s,"api"))+";","",
    ...notes(0,3),body,"",...notes(3,13),traits,"",...notes(13,14),...methods.out,"",...notes(14,17),tail,...footer,""].join("\n");
}
// Qualify grouped type imports against the same exported class, including
// every spelling and flag, instead of allocating a second opaque type.
export function packedExport(s:RecordScope,name:string,full:string,header:(ts:string,text:string)=>boolean){
  const prefix="export class "+name+" {";
  if(!full.includes("private constructor(readonly row:Row)")||!full.includes(prefix))return false;
  const b=s.find([name]);
  if(!b||b.owner!==s||b.kind!=="enum"||b.name!==name)return false;
  const plan=tableSource(b);
  plan.n.rule=typeName(plan.table.row[0]);
  const block=packed(plan);
  return full.includes(block)&&header(full,block.slice(block.indexOf(prefix)));
}
