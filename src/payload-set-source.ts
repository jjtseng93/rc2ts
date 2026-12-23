// The bridge is enabled by resolved package declarations and expansions,
// never by an application module that happens to use the same names.
import type {RecordScope} from "./record-index";
import {rustTokens,groupEnd} from "./rust";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";

function member(scope:RecordScope,path:Row,kind:string,owner:string){
  const b=scope.find(path),pkg=owner.split("::")[0];
  const registry=b?.owner.registry;
  if(!registry?.startsWith(pkg+"-")||!/^\d+\.\d+\.\d+([-+].+)?$/.test(registry.slice(pkg.length+1))||
    !b||b.kind!==kind||b.name!==path.at(-1)||b.owner.id!==owner||
    b.owner.local||!b.owner.packageTokens)
    throw SyntaxError("unverified package item "+path.join("::"));
  return b.owner;
}
function checked(scope:RecordScope,...fragments:string[]){
  const source=scope.packageTokens?.();
  for(const part of fragments){
    const tokens=rustTokens(part);
    if(!source?.some((t,i)=>t===tokens[0]&&tokens.every((u,j)=>source[i+j]===u)))
      throw SyntaxError("unverified operation in "+scope.id+": "+part.slice(0,32));
  }
}
function hygienic(id:string,owner:RecordScope){
  return owner.registry&&id.split("@")[0]==="$crate:"+owner.registry;
}

export function flagIterator(scope:RecordScope,path:Row){
  const flags=scope.macro(path);
  if(!flags||flags.name!=="bitflags"||flags.owner.id!=="bitflags"||!flags.owner.registry)
    throw SyntaxError("unverified bitflags package");
  const iter=member(flags.owner,["crate","iter","Iter"],"struct","bitflags::iter");
  if(iter.registry!==flags.owner.registry)throw SyntaxError("different iterator package");
  const metadata=member(flags.owner,["crate","Flag"],"struct","bitflags::traits");
  if(metadata.registry!==flags.owner.registry)throw SyntaxError("different flag metadata package");
  checked(metadata,
    "pub const fn new(name:&'static str,value:B)->Self {Flag{name,value}}",
    "pub const fn name(&self)->&'static str {self.name}",
    "pub const fn value(&self)->&B {&self.value}",
    "fn is_empty(&self)->bool {self.bits()==Self::Bits::EMPTY}",
    "fn intersects(&self,other:Self)->bool where Self:Sized,{self.bits()&other.bits()!=Self::Bits::EMPTY}",
    "fn contains(&self,other:Self)->bool where Self:Sized,{self.bits()&other.bits()==other.bits()}",
    "fn remove(&mut self,other:Self) where Self:Sized,{*self=Self::from_bits_retain(self.bits()).difference(other);}",
    "fn difference(self,other:Self)->Self{Self::from_bits_retain(self.bits()&!other.bits())}");
  checked(iter,
    "Iter{inner:IterNames::__private_const_new(flags,source,remaining),done:false,}",
    "IterNames{flags,idx:0,remaining,source,}",
    "pub fn remaining(&self)->&B {&self.remaining}",
    `impl<B:Flags> Iterator for Iter<B>{
      type Item=B;
      fn next(&mut self)->Option<Self::Item>{
        match self.inner.next(){
          Some((_,flag))=>Some(flag),
          None if !self.done=>{
            self.done=true;
            if !self.inner.remaining().is_empty(){Some(B::from_bits_retain(self.inner.remaining.bits()))}else{None}
          }
          None=>None,
        }
      }
    }`,
    `impl<B:Flags> Iterator for IterNames<B>{
      type Item=(&'static str,B);
      fn next(&mut self)->Option<Self::Item>{
        while let Some(flag)=self.flags.get(self.idx){
          if self.remaining.is_empty(){return None;}
          self.idx+=1;
          if flag.name().is_empty(){continue;}
          let bits=flag.value().bits();
          if self.source.contains(B::from_bits_retain(bits)) && self.remaining.intersects(B::from_bits_retain(bits)){
            self.remaining.remove(B::from_bits_retain(bits));
            return Some((flag.name(),B::from_bits_retain(bits)));
          }
        }
        None
      }
    }`);
  return flags.owner.registry;
}

export function flagDebug(scope:RecordScope,path:Row,name:string,pkg:string){
  if(["Debug","Formatter","Result"].some(name=>scope.find(["","std","fmt",name])?.external!=="core::fmt::"+name))
    throw SyntaxError("unverified standard debug trait");
  const writer=member(scope,["","bitflags","parser","to_writer"],"fn","bitflags::parser");
  const expected=rustTokens("impl ::std::fmt::Debug for "+name+
    " {fn fmt(&self, f:&mut ::std::fmt::Formatter<'_>)->::std::fmt::Result {::bitflags::parser::to_writer(self,f)}}");
  if(writer.registry!==pkg||scope.expand(path,[name])?.join(" ")!==expected.join(" "))
    throw SyntaxError("unverified flag debug formatter");
  checked(writer,`pub fn to_writer<B:Flags>(flags:&B,mut writer:impl Write)->Result<(),fmt::Error>
    where B::Bits:WriteHex,{
      let mut first=true;
      let mut iter=flags.iter_names();
      for (name,_) in &mut iter {if !first{writer.write_str(" | ")?;} first=false;writer.write_str(name)?;}
      let remaining=iter.remaining().bits();
      if remaining!=B::Bits::EMPTY {if !first{writer.write_str(" | ")?;} writer.write_str("0x")?; remaining.write_hex(writer)?;}
      fmt::Result::Ok(())
    }`);
  const bits=member(scope,["bitflags","Bits"],"trait","bitflags::traits");
  if(bits.registry!==pkg)throw SyntaxError("unverified flag hex formatter");
  checked(bits,'write!(writer,"{:x}",self)');
}

// Expand the internal serde_json object parser too. Each key and its
// actual expression must reach the checked insertion and conversion.
function objectExpansion(scope:RecordScope,json:RecordScope,origin:string,obj:Row){
  const path=[origin,"json_internal"];
  if(member(scope,path,"macro","serde_json::macros")!==json)throw SyntaxError("mixed JSON macros");
  const to=member(scope,[origin,"to_value"],"fn","serde_json::value");
  if(to.registry!==json.registry)throw SyntaxError("mixed JSON serializer");
  checked(to,"pub fn to_value<T>(value:T)->Result<Value,Error> where T:Serialize,{value.serialize(Serializer)}");
  let steps=0;
  function expand(input:Row):Row{
    if(++steps>64)throw SyntaxError("recursive JSON conversion");
    const result=scope.expand(path,input),out:Row=[];
    if(!result)throw SyntaxError("unknown JSON conversion");
    for(let i=0;i<result.length;i++){
      if(result[i]===origin&&result[i+1]==="::"&&result[i+2]==="json_internal"&&
          result[i+3]==="!"&&result[i+4]==="("){
        const end=groupEnd(result,i+4);
        out.push(...expand(result.slice(i+5,end-1)));
        i=end-1;
      }else out.push(result[i]);
    }
    return out;
  }
  const expanded=new MethodSyntax(expand(obj));
  expanded.need(origin,"::","Value","::","Object","(","{","let","mut","object","=",origin,"::","Map","::","new","(",")",";");
  for(const [key,_,value] of parts(obj.slice(1,-1),true)){
    expanded.need("let","_","=","object",".","insert","(","(",key,")",".","into","(",")",",",
      origin,"::","to_value","(","&",value,")",".","unwrap","(",")",")",";");
  }
  while(expanded.accept(";")){}
  expanded.need("object","}",")");
  expanded.done();
}

export function schemaObject(scope:RecordScope,root:string,obj:Row){
  if(scope.find(["std","borrow","Cow"])?.external!=="alloc::borrow::Cow"||
     scope.find(["","core","convert","TryFrom"])?.external!=="core::convert::TryFrom")
    throw SyntaxError("unverified schema conversion traits");
  const trait=member(scope,[root,"JsonSchema"],"trait","schemars");
  const schema=member(scope,[root,"Schema"],"struct","schemars::schema");
  const generator=member(scope,[root,"SchemaGenerator"],"struct","schemars::generate");
  const macro=member(scope,[root,"json_schema"],"macro","schemars::macros");
  if([schema,generator,macro].some(m=>m.registry!==trait.registry))throw SyntaxError("mixed schema providers");
  checked(trait,"fn schema_name()->Cow<'static,str>;","fn json_schema(generator:&mut SchemaGenerator)->Schema;");
  checked(schema,`fn validate<E:serde::de::Error>(value:&Value)->Result<(),E>{
      use serde::de::Unexpected;
      let arbitrary_precision;
      let unexpected=match value {Value::Bool(_)| Value::Object(_) => return Ok(()),`,
    "fn try_from(value:Value)->serde_json::Result<Schema>{Schema::validate(&value)?; Ok(Schema(value))}");
  const expanded=scope.expand([root,"json_schema"],obj),origin=expanded?.[1];
  if(!origin||!hygienic(origin,trait)||expanded!.join(" ")!==(
    "< "+origin+" :: Schema as :: core :: convert :: TryFrom < _ > > :: try_from ( "+origin+
    " :: _private :: serde_json :: json ! ( "+obj.join(" ")+" ) ) . unwrap ( )"))
    throw SyntaxError("unverified schema conversion");
  const path=[origin,"_private","serde_json","json"],json=member(scope,path,"macro","serde_json::macros");
  const inner=scope.expand(path,obj);
  if(!inner||!hygienic(inner[0],json)||inner.slice(1).join(" ")!==":: json_internal ! ( "+obj.join(" ")+" )")
    throw SyntaxError("unverified JSON conversion");
  objectExpansion(scope,json,inner[0],obj);
}

export function stringInput(scope:RecordScope,root:string){
  const target=member(scope,[root,"Deserialize"],"trait","serde_core::de");
  if(member(scope,[root,"Deserializer"],"trait","serde_core::de")!==target||
     member(scope,[root,"de","Error"],"trait","serde_core::de")!==target)
    throw SyntaxError("mixed deserializer providers");
  checked(target,
    "pub trait Deserialize<'de>: Sized {fn deserialize<D>(deserializer:D)->Result<Self,D::Error> where D:Deserializer<'de>;",
    "fn deserialize_string<V>(self,visitor:V)->Result<V::Value,Self::Error> where V:Visitor<'de>;",
    "fn custom<T>(msg:T)->Self where T:Display;");
  const impl=target.child("impls");
  if(!impl||impl.registry!==target.registry)throw SyntaxError("missing string deserializer");
  checked(impl,
    "impl<'de> Deserialize<'de> for String {fn deserialize<D>(deserializer:D)->Result<Self,D::Error> where D:Deserializer<'de>,{ deserializer.deserialize_string(StringVisitor) }",
    `impl<'de> Visitor<'de> for StringVisitor{
      type Value=String;
      fn expecting(&self,formatter:&mut fmt::Formatter)->fmt::Result{formatter.write_str("a string")}
      fn visit_str<E>(self,v:&str)->Result<Self::Value,E> where E:Error,{Ok(v.to_owned())}
      fn visit_string<E>(self,v:String)->Result<Self::Value,E> where E:Error,{Ok(v)}
      fn visit_bytes<E>(self,v:&[u8])->Result<Self::Value,E> where E:Error,{
        match str::from_utf8(v){Ok(s)=>Ok(s.to_owned()),Err(_)=>Err(Error::invalid_value(Unexpected::Bytes(v),&self)),}
      }
      fn visit_byte_buf<E>(self,v:Vec<u8>)->Result<Self::Value,E> where E:Error,{
        match String::from_utf8(v){Ok(s)=>Ok(s),Err(e)=>Err(Error::invalid_value(Unexpected::Bytes(&e.into_bytes()),&self,)),}
      }
    }`);
}
