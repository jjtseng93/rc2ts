// An unsized extern view of a Rust RefCell<Vec<u8>>. Check both directions of
// the view conversion, the temporary's ownership and the complete callback.
import {implementationItems} from "./associated-impl-syntax";
import {ensure} from "./body-inputs";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {identifierToken} from "./rust";
import {substitute} from "./visitor-walker";

function builderPattern(record:boolean){
  return `impl @outer{${record?"pub(crate)":"pub"} fn @build(@closure:impl FnOnce(&Self))->Vec<u8>{
    let @buf=@inner::default();@closure(@buf.as_opaque());@buf.into_inner()
  }}`;
}

function model(tokens:Row,get:()=>RecordIndex,flags:ReadonlySet<string>){
  const p=implementationItems(tokens,["unsafe","impl","struct","fn"]);
  if(!p||!p.items.length)return;
  const ctx=get(),s=ctx.scope,a:Capture=Object.create(null);
  const record=p.items[0].kind==="struct",writer=!record;
  if(record?p.items.length!==7:p.items.length!==5&&p.items.length!==6)return;
  const items=p.items.map(e=>e.d.row);
  if(record){
    requireShape(items.shift()!,`#[repr(C)] #[derive(Copy,Clone,Debug,Default,PartialEq,Eq,PartialOrd,Ord)]
      pub struct @record{pub @index:u32,pub @line:u32,}`,a);
    requireShape(items.shift()!,`impl @record {
      pub const @none:Self=Self{@index:0,@line:0};
      #[inline] pub fn @is_none(self)->bool{self.@line==0}
      #[inline] pub fn @is_some(self)->bool{self.@line!=0}
    }`,a);
    ensure(a.index!==a.line&&new Set([a.none,a.is_none,a.is_some]).size===3,"duplicate record member");
  }
  const extern=items.shift()!,outer=writer?items.shift()!:items.splice(2,1)[0];
  requireShape(outer,builderPattern(record),a);
  const declarations=foreign(extern,a,record);
  requireShape(items.shift()!,"#[derive(Default)] struct @inner{@bytes:RefCell<Vec<u8>>,}",a);
  requireShape(items.shift()!,`impl @inner{
    fn as_opaque(&self)->&@outer{
      let @ptr:*const @inner=ptr::from_ref(self);let @ptr=@ptr as *const @outer;unsafe{&*@ptr}
    }
    ${writer?`fn @from(@opaque:&@outer)->&Self{
      let @raw:*const @outer=ptr::from_ref(@opaque);let @raw:*const @inner=@raw.cast();unsafe{&*@raw}
    }`:""}
    fn into_inner(self)->Vec<u8>{self.@bytes.into_inner()}
  }`,a);
  if(writer){
    requireShape(items.shift()!,`#[unsafe(no_mangle)] pub unsafe extern "C" fn @write(
      @sink:&@outer,@slice_ptr:*const u8,@length:size_t,
    ){
      let @data=unsafe{slice::from_raw_parts(@slice_ptr,@length)};
      @inner::@from(@sink).@bytes.borrow_mut().extend_from_slice(@data);
    }`,a);
  }else{
    requireShape(items.shift()!,`pub(crate) fn @string(@f:impl FnOnce(&@outer))->Result<String,FromUtf8Error>{
      String::from_utf8(@outer::@build(@f))
    }`,a);
  }
  const target=items.length&&writer?initializers(items.shift()!,flags,a):undefined;
  ensure(!items.length,"unexpected byte buffer item");
  const imports=new Map([["RefCell","core::cell::RefCell"],["ptr","core::ptr"],["size_t","libc::unix::size_t"]]);
  if(writer)imports.set("slice","alloc::slice");
  else{
    imports.set("c_char","core::ffi::primitives::c_char");
    imports.set("FromUtf8Error","alloc::string::FromUtf8Error");
  }
  for(const u of p.groups.flat()){
    const b=s.find([u.local]);
    ensure(!u.glob&&b&&imports.get(u.local)===b.owner.id+"::"+b.name&&imports.delete(u.local),"unresolved byte buffer import "+u.local);
  }
  ensure(imports.size===0&&s.primitive("u8")&&s.prelude("Vec")&&s.prelude("FnOnce")&&
    (!record||s.primitive("u32")&&s.primitive("bool")&&s.prelude("String")&&s.prelude("Result")),"unknown buffer prelude");
  return {p,a,record,writer,declarations,target,ctx};
}

// Parse foreign type declarations and the full parameter list. The TypeScript
// contract must distinguish const byte views, pointer arrays and nullable outputs.
function foreign(row:Row,a:Capture,withRecord:boolean){
  const c=new MethodSyntax(row);
  c.need("unsafe","extern",'"C"');
  const h=new MethodSyntax(c.group("{"));
  c.done();
  const vis=withRecord?["pub","(","crate",")"]:["pub"];
  const declarations:Row[]=[],names=new Set<string>();
  while(h.peek()){
    h.need(...vis);
    if(h.accept("type")){
      ensure(!declarations.length,"unexpected type after signature");
      const type=typeName(h.take());
      ensure(!names.has(type),"duplicate foreign type");
      names.add(type);
      h.need(";");
      continue;
    }
    h.need("fn");
    const fn=typeName(h.take()),params=h.group("(");
    const ret:Row=[];
    if(h.accept("->")){
      while(h.peek()!==";")ret.push(h.take());
      ensure(ret.length,"missing foreign return type");
    }
    h.need(";");
    declarations.push([fn,...params,";",...ret]);
  }
  const order=[...names];
  ensure(names.delete(a.outer)&&names.size===Number(withRecord),"unknown opaque types");
  const types=order.map(t=>"export type "+t+" = "+(t===a.outer?a.inner:"ptr.Opaque")+";");
  if(!withRecord){
    ensure(!declarations.length,"unexpected extern functions");
    return types;
  }
  const [opaque]=names;
  function abi(t:Row):string{
    const type=t.at(-1);
    if(t[0]==="*"&&(t[1]==="const"||t[1]==="mut")){
      if(shape(t,"*const *const c_char"))return "$const<$const<c_char>>";
      if(shape(t,"*const c_char"))return "$const<c_char>";
      if(t.length===3&&type===opaque)return "$"+t[1]+"<"+type+">";
      if(t.length===3&&t[1]==="mut"&&type===a.record)return "$mut<"+type+">";
    }
    if(t.length===2&&t[0]==="&"&&type===a.outer)return type;
    if(t.length===1&&(type==="size_t"||type==="u32"))return type;
    throw SyntaxError("unsupported buffer ABI");
  }
  const signatures=new Set<string>();
  const methods=declarations.map(([fn,...rest])=>{
    ensure(!signatures.has(fn),"duplicate foreign function");
    signatures.add(fn);
    const i=rest.indexOf(";"),ret=rest.slice(i+1);
    const args=parts(rest.slice(0,i)).map(t=>{
      ensure(t[1]===":","untyped foreign parameter");
      return typeName(t[0])+": "+abi(t.slice(2));
    });
    return "    "+fn+"("+(args.length>1?"\n        "+args.join(",\n        ")+",\n    ":args.join(""))+"): "+(ret.length?abi(ret):"void")+";";
  });
  ensure(methods.length,"missing foreign functions");
  return [...types,"export interface C {",...methods,"}"];
}

// Expand only a checked, local cfg-selected list of foreign initializers.
// The build script selects components independently of the host CPU.
function initializers(row:Row,flags:ReadonlySet<string>,a:Capture){
  const h=new MethodSyntax(row);
  h.need("pub","fn");
  const name=typeName(h.take());
  h.need("(",")");
  const p=new MethodSyntax(h.group("{"));
  h.done();
  p.need("macro_rules","!");
  const init=typeName(p.take());
  requireShape(p.group("("),`($@cfg:meta,$($@method:ident),*)=>{{
    #[cfg($@cfg)] fn init(){unsafe extern "C"{$(fn $@method();)*}unsafe{$($@method();)*}}
    #[cfg(not($@cfg))] fn init(){} init();
  }}`,a);
  p.need(";");
  const components=new Map<string,boolean>(),enabled=new Set<string>(),types=new Map<string,boolean>(),calls:Row=[];
  while(p.peek()){
    p.need(init,"!");
    const args=p.group("(");
    p.need(";");
    const [pred,...list]=parts(args);
    const key=stringToken(pred?.[2]??"");
    ensure(key!==undefined&&pred.length===3&&pred[1]==="="&&identifierToken(pred[0])&&
      (!a.component||pred[0]===a.component)&&list.length&&args.at(-1)!==",","unexpected cfg invocation");
    const component=a.component=typeName(pred[0]),active=flags.has(component+"="+key);
    ensure(identifierToken(key)&&key!=="__proto__","unsupported component key");
    components.set(key,active);
    if(active)enabled.add(key);
    calls.push("    if ("+component+"."+key+") {");
    for(const method of list){
      ensure(method.length===1&&identifierToken(method[0]),"unexpected initializer");
      const fn=typeName(method[0]);
      types.set(fn,active||!!types.get(fn));
      calls.push("        ffi."+fn+(active?"":"!")+"();");
    }
    calls.push("    }");
  }
  ensure(types.size,"missing foreign methods");
  const contract=["export interface Targets {",...[...types].map(([fn,required])=>"    "+fn+(required?"":"?")+"(): void;"),"}",""].join("\n");
  const body=[`const ${a.component} = ${JSON.stringify(Object.fromEntries(components),null,4)} as const;`,
    `export function ${name}(ffi: Targets${enabled.size?"":" = {}"}) {`,...calls,"}"].join("\n");
  return {contract,body};
}

// A Rust impl FnOnce argument is monomorphized at each distinct closure type.
// Reuse the same validated body for the public function and its specializations.
export function builderBody(a:Capture,expose=true,scope:"class"|"object"="object"){
  const emit=(s:string)=>substitute(s,a);
  return [
    emit((expose?"export ":"")+(scope==="class"?"class @outer {":"const @outer = {")),
    emit(scope==="class"?"    static @build(@closure: FnOnce<@inner>): Vec<u8> {":"    @build(@closure: FnOnce<@outer>): Vec<u8> {"),
    emit("        using @buf = @inner.default();"),
    emit("        @closure(@buf.as_opaque());"),
    emit("        return @buf.into_inner()"+(scope==="class"?"":";")),
    "    }",scope==="class"?"}":"};",
  ];
}

export function bufferParameter(rust:RecordScope,outer:string,build:string){
  for(const item of rust.source().implementations){
    const found=shape(item.row,builderPattern(false),{outer,build});
    if(found)return found;
  }
  throw SyntaxError("missing Rust string builder");
}

export function ffiBuffers(tokens:Row,get:()=>RecordIndex,flags:ReadonlySet<string>,strict=false){
  try{
    const m=model(tokens,get,flags);
    if(!m)return;
    const {p,a,record,writer,declarations,target,ctx}=m;
    const emit=(s:string)=>substitute(s,a);
    const imports=[...p.groups.flat().flatMap(u=>u.local==="ptr"?["ptr","$const",...record?["$mut"]:[]]:[u.local]),
      ...record?["u32","bool"]:[],
      "Vec","Owner","u8",...record?["String","Result"]:[],"FnOnce"];
    const notes=(i:number)=>p.notes(p.items[i]?.at??Infinity);
    const builder=builderBody(a);
    const lines=[
      ...notes(0),'import { '+imports.join(", ")+' } from "@rc2ts/ffi";',
      ...target?['import type { Targets } from "' +ctx.inputs(ctx.scope,target.contract)+'";']:[],"",
      ...record?[
        emit("export interface @record { @index: u32; @line: u32 }"),
        ...notes(1),emit("export const @record = {"),
        emit("    get @none(): @record { return { @index: 0, @line: 0 }; },"),
        emit("    @is_none(self: @record): bool { return self.@line === 0; },"),
        emit("    @is_some(self: @record): bool { return self.@line !== 0; }"),
        "};","",...notes(2),
      ]:[],
      ...notes(writer?1:3),...declarations,"",
      ...writer?[...builder,"",...notes(2)]:[],
      emit((writer?"export ":"")+"class @inner extends Owner {"),
      emit("    @bytes = new RefCell<Vec<u8>>();"),"",
      ...notes(writer?4:5).map(l=>"    "+l),
      emit("    as_opaque(): @outer {"),
      emit("        let p: $const<@inner> = ptr.from_ref(this);"),
      emit("        let raw = p as $const<@outer>;"),
      "        return ptr.deref(raw);","    }","",
      ...writer?[
        emit("    static @from(@opaque: @outer): @inner {"),
        emit("        let p: $const<@outer> = ptr.from_ref(@opaque);"),
        emit("        let raw: $const<@inner> = p.cast();"),
        "        return ptr.deref(raw);","    }","",
      ]:[],
      emit("    into_inner(): Vec<u8> { return this.@bytes.into_inner(); }"),
      "}","",
      ...writer?[
        ...notes(5),
        emit("export function @write(@sink: @outer, @slice_ptr: $const<u8>, @length: size_t) {"),
        emit("    let data = slice.from_raw_parts(@slice_ptr, @length);"),
        emit("    @inner.@from(@sink).@bytes.borrow_mut().extend_from_slice(data);"),
        "}","",...notes(6),...target?[target.body]:[],
      ]:[
        ...builder,"",...notes(6),
        emit("export function @string(@f: FnOnce<@outer>): Result<String, FromUtf8Error> {"),
        emit("    return String.from_utf8(@outer.@build(@f));"),"}",
      ],...notes(Infinity),""
    ];
    return lines.join("\n");
  }catch(e){
    if(strict||!(e instanceof SyntaxError))throw e;
  }
}
