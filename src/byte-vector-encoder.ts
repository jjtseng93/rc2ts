// A Vec-backed encoder reserves a bounded tail, lends the zeroed tail to a
// visitor, then commits only its reported prefix. Check every unsafe operation
// and the width and function selected by each invocation of the local macro.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {encoderApi,fixedWord,requiredWrites,type LebMethod} from "./byte-vector-api";
import {bind,inside,read,print,type Captures} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {literal} from "./labelled-graph-code";
import {signature} from "./lint-handler";
import {typeName} from "./record-fields";
import {testProviderTokens} from "./record-index";
import {hostCfg,itemEnd} from "./rust";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {codecProgram,emitted} from "./word-codec";

function panic(value:string,a:Captures){
  const fields=new Set([a.N[0],a.written[0]]);
  const pieces=value.split(/(\{\w+\})/);
  need(pieces.length===5,"two named counts");
  let text="`";
  for(let i=0;i<pieces.length;i++){
    const s=pieces[i];
    if(i%2){
      const k=s.slice(1,-1);need(fields.delete(k),"count name");
      text+="${"+typeName(k)+"}";
    }else{
      need(!/[{}]/.test(s),"literal message");
      text+=s.replace(/[\\`$@\r\n]/g,c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0"));
    }
  }
  return text+"`";
}
function vectorMethods(d:Entry,names:Captures,notes:(token:string)=>string){
  const a=read(d.d.row,`impl @name{
    pub fn new()->@name{@name{data:vec![]}}
    #[inline]pub fn position(&self)->usize{self.data.len()}
    pub fn finish(self)->Vec<u8>{self.data}
    #[inline]pub fn @with<const @N:usize>(&mut self,@visitor:impl FnOnce(&mut [u8;@N])->usize){
      self.data.reserve(@N);
      let @old=self.data.len();
      let @buf=unsafe{
        let @buf=self.data.as_mut_ptr().add(@old)as *mut [u8;@N];
        *@buf=[0;@N];
        &mut *@buf
      };
      let @written=@visitor(@buf);
      if @written>@N{Self::@panic::<@N>(@written);}
      unsafe{self.data.set_len(@old+@written)};
    }
    #[cold]#[inline(never)]fn @panic<const @N:usize>(@written:usize){
      panic!(@@message);
    }
    #[inline]pub fn @array<const @N:usize>(&mut self,@input:[u8;@N]){
      self.@with(|@dest|{*@dest=@input;@N})
    }
  }`,names);
  distinct([a.N,a.visitor,a.old,a.buf,a.written].map(v=>v[0]));
  distinct([a.N,a.input,a.dest].map(v=>v[0]));
  const code=`    public static new(): @name { return new @name() }
    public position(): usize { return this.data.len() }
    public finish(): Vec<u8> { return this.data }

${notes(a.with[0])}    public @with<const @N extends usize>(@N: @N, @visitor: FnOnce) {
        let self = this
        self.data.reserve(@N);
        let @old = self.data.len();
${notes("unsafe")}        let @buf = self.data.as_mut_ptr().add(@old).zero(@N);
        let @written = invoke(@visitor, @buf);
        if (@written > @N) { @name.@panic(@N, @written); }
        self.data.set_len(@old + @written);
    }
    private static @panic<const @N extends usize>(@N: @N, @written: usize) {
        throw Error(${panic(literal(a.message),a)})
    }

${notes(a.array[0])}    public @array(@input: number[]) {
        let @N = BigInt(@input.length)
        this.@with(@N, { array: @dest => { @dest.set(@input); return @N } })
    }
}`;
  return {code:print(a,code),names:{...names,with:a.with,array:a.array}};
}

export function byteVectorEncoder(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["macro_rules","Encodable","Encoder","set_len","as_mut_ptr","FnOnce","extend_from_slice"].every(t=>tokens.includes(t)))return;
  const p=implementationItems(tokens,["struct","impl","macro_rules"]);
  if(!p||p.items.length!==6)return;
  const [decl,inherent,macro,impl,bytes,word]=p.items;
  const ctx=resolve.recordIndex(),scope=ctx.scope;
  const a=read(decl.d.row,"pub struct @name {pub data:Vec<u8>,}");
  const name=typeName(a.name[0]),out:Row=[],comments:Row=[];
  const b=read(word.d.row,`impl Encodable<@name> for @fixed {
    #[inline]fn encode(&self,@e:&mut @name){
      let @start=@e.position();@e.@array(self.0.to_le_bytes());let @end=@e.position();
      debug_assert_eq!((@end-@start),@fixed::@size);
    }
  }`,a);
  const imports=new Set([b.fixed[0],"Encoder","Encodable","leb128"]);
  for(const u of p.groups.flat()){
    const t=scope.find([u.local]);
    need(!u.glob&&imports.delete(u.local)&&t&&sameBinding(scope.find(u.path),t)&&u.local===u.path.at(-1),"writer import");
  }
  const fixed=scope.find(b.fixed),trait=scope.find(["Encoder"]),encode=scope.find(["Encodable"]);
  need(!imports.size&&fixed&&fixed.owner===scope.parent?.()&&trait?.owner.local&&encode?.owner===trait.owner&&
    trait.name==="Encoder"&&encode.name==="Encodable"&&scope.find(["leb128"])?.kind==="mod","codec declarations");
  const methods=requiredWrites(trait),left=new Map(methods);
  signature(encode.owner,"pub trait Encodable<S:Encoder>:PointeeSized{fn encode(&self,s:&mut S);}");
  need(scope.prelude("Vec")&&scope.prelude("FnOnce")&&["debug_assert_eq","panic","vec"].every(k=>!scope.macro([k]))&&
    ["u8","u16","u64","usize","i16"].every(k=>scope.primitive(k)),"standard vector features");
  const path=fixedWord(ctx,fixed,b.size[0]);
  out.push(...p.notes(decl.at+1),
    print(b,"import { @fixed } from ")+JSON.stringify(path),
    "import { Encodable, Encoder, impl, leb128, usize, u128, u64, u32, u16, u8, isize, i128, i64, i32, i16, Vec, Bytes, ty, Slot, ident, FnOnce, invoke, debug_assert_eq } from "+JSON.stringify(ctx.relative(scope,"api")),
    "",`export class ${name} extends impl {`,"    public data = new Vec<u8>()",...p.notes(inherent.at+1));
  let offset=0;
  const {code,names}=vectorMethods(inherent,{...a,array:b.array},token=>{
    const pos=inherent.d.row.indexOf(token,offset);
    need(pos>=0,"comment position");offset=pos+1;
    return p.notes(inherent.at+offset).map(note=>{
      comments.push("    ".repeat(token==="unsafe"?2:1)+note+"\n");return "\0"+(comments.length-1)+"\0";
    }).join("");
  });
  out.push(code,"","export { Encoder }",...p.notes(macro.at+1));
  const m=read(macro.d.row,`macro_rules! @macro{
    ($@method:ident,$@kind:ty,$@write:ident)=>{
      #[inline] fn $@method(&mut self,@v:$@kind){
        self.@with(|@buf|leb128::$@write(@buf,@v))
      }
    };
  }`,names);
  distinct([m.method[0],m.kind[0],m.write[0]]);
  distinct([m.v[0],m.buf[0]]);
  const body=inside(read(impl.d.row,"impl Encoder for @name @@body",a).body);
  const leb:LebMethod[]=[];
  let codec:ReturnType<typeof codecProgram>|undefined,source="";
  const emittedMethods:Row=[];
  for(let i=0;i<body.length;){
    const end=itemEnd(body,i);need(end>i,"writer body");
    const part=body.slice(i,end);i=end;
    if(part[0]===m.macro[0]){
      const args=read(part,"@macro!(@method,@kind,@writer);",{macro:m.macro});
      const method=typeName(args.method[0]),kind=typeName(args.kind[0]),writer=typeName(args.writer[0]);
      const f=scope.find(["leb128",writer]);
      need(f?.owner.local&&f.name===writer&&left.get(method)===kind&&scope.primitive(kind),"variable length writer");
      if(!codec){
        codec=codecProgram(testProviderTokens(f.owner),ctx,resolve.cfg??hostCfg(),f.owner);
        emitted(ctx,f,codec.ts);source=ctx.relative(f.owner);
      }
      need(source===ctx.relative(f.owner)&&codec.write.get(writer)===kind&&left.delete(method),"codec width");
      leb.push({name:method,kind,writer});
      emittedMethods.push(print(args,'@macro("@method", @kind, leb128.@writer);'));
    }else{
      const raw=bind(part,"#[inline]fn @method(&mut self,@s:&[u8]){self.data.extend_from_slice(@s);}");
      if(raw){
        need(left.get(raw.method[0])==="bytes"&&left.delete(raw.method[0]),"raw bytes");
        emittedMethods.push(print({...a,...raw},"Encoder.@method = function(self: @name, @s: Bytes) { self.data.extend_from_slice(@s); }"));
        continue;
      }
      const h=read(part,"#[inline]fn @method(&mut self,@v:@kind) @@block",names);
      const kind=h.kind[0];
      need(["u16","i16","u8"].includes(kind)&&left.get(h.method[0])===kind&&left.delete(h.method[0]),"fixed width");
      read(h.block,kind==="u8"?"{self.@array([@v]);}":"{self.@array(@v.to_le_bytes());}",h);
      emittedMethods.push(print(h,"Encoder.@method = function(self: @name, @v: @kind) { self.@array(@kind.to_le_bytes(@v)); }"));
    }
  }
  need(!left.size&&codec,"all required methods");
  out.push(print(m,`function @macro($@method: ident, $@kind: ty, $@write: Slot) {
    Encoder.bind($@method, function(self: @name, @v: bigint) {
        self.@with(leb128.${codec.max}($@kind), { leb: @buf => $@write.invoke(@buf, @v) })
    })
}`),"",...p.notes(impl.at+1),...emittedMethods);
  const slice=read(bytes.d.row,`impl Encodable<@name> for [u8]{
    fn encode(&self,@e:&mut @name){
      Encoder::emit_usize(@e,self.len());
      @e.emit_raw_bytes(self);
    }
  }`,a);
  need(methods.get("emit_usize")==="usize"&&methods.get("emit_raw_bytes")==="bytes","slice encoding");
  out.push("",...p.notes(bytes.at+1),print(slice,`export const implEncodable: Encodable<@name,Bytes> = new class {
    encode(self: Bytes, @e: @name) {
        Encoder.emit_usize(@e, self.len());
        @e.emit_raw_bytes(self);
    }
}`),"",...p.notes(word.at+1),print(b,`export const implFixed: Encodable<@name,@fixed> = new class {
    encode(self: @fixed, @e: @name) {
        let @start = @e.position();
        @e.@array(u64.to_le_bytes(self[0]));
        let @end = @e.position();
        debug_assert_eq((@end - @start), @fixed.@size);
    }
}`));
  ctx.provide(scope,"api",encoderApi(name,ctx.relative(scope),source,codec.max,leb,methods));
  return [...out,...p.notes(Infinity),""].join("\n").replace(/\0(\d+)\0/g,(_,n)=>comments[Number(n)]);
}
