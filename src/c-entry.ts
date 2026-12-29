import {packedEntry} from "./packed-entry";
import {shape} from "./record-repetitions";
import {CountIntrinsics} from "./host-word-control";
import {attributeComment,metadataAttribute} from "./item-attributes";
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {attributes,type RecordBinding,type RecordIndex,type RecordScope} from "./record-index";
import {groupEnd,identifierToken,itemEnd,tsName} from "./rust";
import {similarity} from "./similarity";
import {Groups} from "./source-groups";
import {decodeRustString} from "./unescape";
import {typedIntegerText} from "./package-constants";
import {readDirective,type Directives,type ResolveUse,visibility} from "./use";

// Check the actual declaration. A Rust function with the same parameters or
// a foreign symbol with the same name in another library is not a C builtin.
export function cFunction(found?:RecordBinding){
  const target=found?.foreignItem;
  if(!target||!found)return;
  const {header,item}=target;
  const meta=attributes(header);
  if(meta.attrs.length!==1||meta.attrs[0].join("")!=='link(name="c")')return;
  const abi=header.slice(meta.end).join(" ");
  if(abi!=='unsafe extern "C"'&&abi!=='extern "C"')return;
  const at=visibility(item,0).end;
  if(item[at]!=="fn"||!identifierToken(item[at+3])||item[at+2]!=="("||item[at+4]!==":")return;
  const signature=item.slice(at+5).join(" ");
  if(found.name==="printf"&&signature==="* const i8 , .. . ) -> i32 ;")return "printf";
  if(found.name==="exit"&&(signature==="i32 ) ;"||signature==="i32 ) -> ! ;"))return "exit";
}

function abortIntrinsic(found?:RecordBinding){
  const row=found?.intrinsic;
  if(!row||found?.name!=="abort_immediate")return false;
  const {attrs,end}=attributes(row);
  return attrs.length===1&&attrs[0].join("")==="rustc_intrinsic"&&
    row.slice(visibility(row,end).end).join(" ")==="fn abort_immediate ( ) -> ! ;";
}

function literal(token:string){
  if(!token?.startsWith('b"')||!token.endsWith('"'))throw SyntaxError("expected a byte string");
  const value=decodeRustString(token.slice(2,-1));
  if(/[^\x00-\x7f]/.test(value))throw SyntaxError("expected an ASCII byte string");
  return value;
}

function argumentsFor(text:string){
  const end=text.indexOf("\0");
  if(end<0)throw SyntaxError("unterminated printf format");
  const format=text.slice(0,end);
  if(format.replace(/%(?:l?d|%)/g,"").includes("%"))throw SyntaxError("unsupported printf format");
  return (format.match(/%(?:l?d|%)/g)??[]).filter(code=>code!=="%%").length;
}

export function cStringLiteral(text:string){
  // A trailing Rust NUL escape is also valid TS. A digit after it
  // would change the meaning, so only shorten the terminator.
  return text.endsWith("\0")?JSON.stringify(text.slice(0,-1)).slice(0,-1)+'\\0"':JSON.stringify(text);
}

export function checkFormat(text:string,arity:number){
  if(argumentsFor(text)!==arity)throw SyntaxError("incorrect printf argument count");
}

// A private, unreferenced C main can be registered as a named function
// expression. In an extern-crate + glob pair the crate itself is the
// import path. Only expose host namespaces actually supplied by that crate.
export function entryCrate(ctx:RecordIndex,uses:Directives["uses"],compat:string){
  const [root,glob]=uses;
  if(uses.length!==2||!root.extern||root.path.length!==2||root.path[0]!==""||
    root.path[1]!==root.local||!glob.glob||glob.path.length!==1||glob.path[0]!==root.local)return;
  const {scope}=ctx,mod=scope.find(root.path);
  if(mod?.kind!=="mod"||!mod.owner.local||mod.owner===scope||mod.owner.id!==root.local||
     scope.find(glob.path)?.owner!==mod.owner)return;
  const provides=(name:string)=>{
    const b=scope.find([name]);
    return b?.kind==="mod"&&b.name===name&&b.owner===mod.owner;
  };
  const ffi=(name:string)=>cFunction(scope.find([...glob.path,"libc",name]))===name;
  const libc=provides("libc")&&(ffi("exit")||ffi("printf"));
  const intrinsics=provides("intrinsics")&&abortIntrinsic(scope.find([...glob.path,"intrinsics","abort_immediate"]));
  const box=scope.find([...glob.path,"intrinsics","black_box"]);
  const boxed=provides("intrinsics")&&box?.intrinsic&&shape(box.intrinsic,
    "#[rustc_intrinsic] pub const fn black_box<@t>(@x:@t)->@t;")?box:undefined;
  if(!libc&&!intrinsics&&!boxed)return;
  const names=["extern",...(libc?["libc"]:[]),...(intrinsics?["intrinsics"]:[]),"b","index","cast","match","u8",
    "type $const","type $mut","type u16","type u32","type u64","type u128","type usize",
    "type i8","type i16","type i32","type i64","type i128","type isize","type str"];
  if(boxed)names.push("black_box","packed","start");
  const ts="export { "+names.join(", ")+" } from "+JSON.stringify(compat)+";\n";
  return {libc,intrinsics,boxed,name:root.local,register:()=>ctx.provide(mod.owner,"c",ts,root.local)};
}

export class CEntry {
  private bytes=false;
  private cast=false;
  private indexing=false;
  private addresses=false;
  private matching=false;
  private module?:string;
  private intrinsicModule?:string;
  private readonly types=new Set<string>(["u8"]);
  readonly wide=new Set<string>();
  constructor(readonly g:Groups,private scope:RecordScope,private compat:string,
              private identifiers:ReadonlySet<string>,readonly counts:CountIntrinsics,
              private crate?:ReturnType<typeof entryCrate>){}
  packed(){
    if(!this.crate?.boxed)return;
    const code=packedEntry(this.g.flat(),this.scope,this.counts,this.crate.name);
    this.crate.register();
    return code;
  }
  private local(name:string){
    const taken=name!=="match"&&this.identifiers.has(name)||this.identifiers.has("r#"+name);
    return taken?"$"+name:name;
  }
  private binding(name:string,local=this.local(name)){return name===local?name:name+" as "+local;}
  pointer(row:Row){
    if(row.join(" ")!=="* const * const u8")throw SyntaxError("unsupported C pointer");
    return "$const<$const<u8>>";
  }
  address(value:string,pointee:string){
    this.types.add(pointee);
    this.types.add("usize");
    this.addresses=true;
    return value+" as $mut<"+pointee+">";
  }
  index(array:string,offset:string){
    this.indexing=true;
    return this.local("index")+"("+array+", "+offset+")";
  }
  integer(value:string,from:string,to:string,index=false){
    const integer=/^([iu])(8|16|32|size)$/;
    const origin=integer.exec(from),target=integer.exec(to);
    if(!origin||!target)throw SyntaxError("unsupported numeric cast "+from+" as "+to);
    const width=(s:string)=>s==="size"?53:Number(s);
    const a=width(origin[2]),b=width(target[2]);
    this.types.add(to);
    // A TS assertion preserves the original call only for a lossless
    // conversion. Narrowing and signedness changes need a real conversion.
    // Negative signed values cast to usize exceed every JS array length.
    // The checked indexing operation rejects these before any access.
    if(index&&to==="usize"||(origin[1]===target[1]?a<=b:origin[1]==="u"&&a<b))
      return value+" as "+to;
    if(target[2]==="size")throw SyntaxError("inexact pointer-width cast");
    this.cast=true;
    return this.local("cast")+"("+value+", "+JSON.stringify(to)+")";
  }
  byteMatch(value:string,type:string,group:string){
    const arms:string[]=[],seen=new Set<string>();
    let arity:number|undefined,fallback=false;
    for(const arm of parts(this.g.body(group),true)){
      if(fallback||arm.length!==3||arm[1]!=="=>")throw SyntaxError("unsupported byte match");
      const [pattern,,token]=arm;
      const key=pattern==="_"?pattern:typedIntegerText(pattern,type);
      if(!key)throw SyntaxError("unverified integer pattern");
      fallback=key==="_";
      const id=fallback?key:String(Number(key.replaceAll("_","")));
      if(seen.has(id))throw SyntaxError("duplicate integer pattern");
      seen.add(id);
      const text=literal(token),count=argumentsFor(text);
      if(arity!==undefined&&arity!==count)throw SyntaxError("conflicting match formats");
      arity=count;
      arms.push(key+": "+cStringLiteral(text));
    }
    if(!fallback||arity===undefined)throw SyntaxError("expected a final wildcard");
    this.matching=true;
    return {arity,code:this.local("match")+"("+value+", {"+arms.join(", ")+"})"};
  }
  call(row:Row,unsafe:boolean,render:(arg:Row)=>string,formatValue:(key:string,arity:number,bytes:boolean)=>string){
    if(row.length!==4||row[1]!=="::"||!row[3].startsWith("("))return;
    const target=this.scope.find([row[0],row[2]]);
    const id=tsName(row[0]);
    if(row[2]===target?.name&&abortIntrinsic(target)){
      if(this.intrinsicModule&&this.intrinsicModule!==id)throw SyntaxError("conflicting intrinsic bindings");
      if(this.g.body(row[3]).length)throw SyntaxError("E0061 "+row[2]);
      this.intrinsicModule=id;
      return id+"."+row[2]+"()";
    }
    const name=cFunction(target);
    if(!name)return;
    if(!unsafe)throw SyntaxError("E0133 unsafe C call");
    if(this.module&&this.module!==id||name!==row[2])throw SyntaxError("conflicting C bindings");
    this.module=id;
    const args=parts(this.g.body(row[3]),true);
    if(name==="exit"){
      if(args.length!==1)throw SyntaxError("E0061 exit");
      return id+".exit("+render(args[0])+")";
    }
    const [format,...values]=args;
    const pointee=format?.[4];
    if(!format||!["u8","str"].includes(pointee)||format.slice(1).join(" ")!=="as * const "+pointee+" as * const i8")
      throw SyntaxError("unverified printf pointer");
    let value:string;
    if(pointee==="u8"&&!format[0].startsWith('b"'))value=formatValue(format[0],values.length,true);
    else{
      if(pointee==="str")value=formatValue(format[0],values.length,false);
      else{
        const text=literal(format[0]);
        checkFormat(text,values.length);
        value=cStringLiteral(text);
      }
      this.bytes=true;
      value=this.local("b")+"("+value+")";
    }
    this.types.add("i8");
    this.types.add(pointee);
    const ptr=value+" as $const<"+pointee+"> as $const<i8>";
    return id+".printf("+[ptr,...values.map(render)].join(", ")+")";
  }
  imports(numbers:ReadonlySet<string>,crate?:string,signatureFirst=false){
    const entry=this.module?this.binding("libc",this.module):this.binding("start");
    const names=crate?[this.binding("extern"),...(this.module?[entry]:[])]:[entry,...this.counts.imports()];
    const intrinsic=this.intrinsicModule;
    if(intrinsic&&intrinsic===this.module)throw SyntaxError("conflicting host modules");
    if(intrinsic)names.push(this.binding("intrinsics",intrinsic));
    if(this.bytes)names.push(this.binding("b"));
    if(this.matching)names.push(this.binding("match"));
    if(this.cast)names.push(this.binding("cast"));
    if(this.indexing)names.push(this.binding("index"));
    if(this.addresses)names.push("$mut");
    if(this.counts.counters.size)this.types.add("u32");
    for(const name of numbers)this.types.add(name);
    for(const name of this.types){
      if(!this.scope.primitive(name))throw SyntaxError("shadowed type "+name);
      if(name!=="str"&&!/^[iu](?:8|16|32|size)$/.test(name))throw SyntaxError("unsupported C integer width "+name);
    }
    for(const name of this.wide)if(!this.scope.primitive(name))throw SyntaxError("shadowed type "+name);
    names.splice(signatureFirst?1:names.length,0,"$const",...this.types,...this.wide);
    return "import { "+names.join(", ")+" } from "+JSON.stringify(crate??this.compat)+";"+this.counts.exports();
  }
  register(source:string,numbers:ReadonlySet<string>,lines:string[],ordinary:string){
    const crate=this.crate,entry=lines.at(-1);
    if(!crate||!entry?.startsWith("export function main(")||this.counts.counters.size||
        this.counts.imports().length||this.module&&(!crate.libc||this.module!=="libc")||
        this.intrinsicModule&&(!crate.intrinsics||this.intrinsicModule!=="intrinsics")||
        similarity(source,ordinary)>=.6)return ordinary;
    const signature=entry.slice("export ".length);
    const wrapper=this.local("extern")+'("C", '+signature+');';
    const render=(body:string,signatureFirst=false)=>
      [this.imports(numbers,crate.name,signatureFirst),...lines.slice(0,-1),body].filter(Boolean).join("\n\n")+"\n";
    let code=render(wrapper);
    // With an implicit Rust tail expression, TS can omit both final
    // semicolons before the closing brace and EOF. List signature imports
    // before any function-body helpers, keeping every name explicit.
    if(similarity(source,code)<.6&&this.g.flat().at(-2)!==";"){
      const tail=signature.replace(/;(?=\s*}$)/,"");
      code=render(this.local("extern")+'("C", '+tail+')',true);
    }
    if(similarity(source,code)<.6)return ordinary;
    crate.register();
    return code;
  }
  start(){return (this.module?this.module+".start":this.local("start"))+"(main);";}
}

// Remove only a verified entry ABI. The regular function and statement
// readers still own the Rust body and every helper in the compilation unit.
export function cEntry(tokens:Row,resolve:ResolveUse){
  if(!resolve.binaryRoot||!resolve.recordIndex||!resolve.cRuntimePath||!tokens.includes("no_main"))return;
  const ctx=resolve.recordIndex(),scope=ctx.scope,counts=new CountIntrinsics(scope);
  const items:Row=[],directives:Directives={uses:[],modules:[]};
  let noMain=false,entry=false,privateMain=false;
  for(let i=0;i<tokens.length;){
    if(tokens[i].startsWith("//")){items.push(tokens[i++]);continue;}
    if(tokens[i]==="#"&&tokens[i+1]==="!"&&tokens[i+2]==="["){
      const end=groupEnd(tokens,i+2),a=tokens.slice(i+3,end-1);
      if(a.join("")==="no_main")noMain=true;
      else if(!["no_core","no_std"].includes(a.join(""))&&!metadataAttribute(a,"crate"))return;
      items.push(attributeComment(tokens.slice(i,end)));
      i=end;
      continue;
    }
    const n=readDirective(tokens,i,directives);
    if(n>i){i=n;continue;}
    const {attrs,end}=attributes(tokens,i),access=visibility(tokens,end);
    let at=access.end;
    if(tokens[at]==="const"&&tokens[at+1]==="fn"&&attrs.some(a=>a[0]==="rustc_intrinsic")){
      const next=itemEnd(tokens,at+1);
      counts.declare(tokens.slice(i,next));
      items.push(attributeComment(tokens.slice(i,end)));
      i=next;
      continue;
    }
    if(tokens[at]==="extern"){
      if(!noMain||tokens[at+1]!=='"C"'||tokens[at+2]!=="fn"||
         attrs.length!==1||!["no_mangle","unsafe(no_mangle)"].includes(attrs[0].join("")))return;
      at+=2;
      const f=functionHeader(tokens,at);
      if(!f||f.generics.length||f.predicates.length||tokens[f.body]!=="{")return;
      if(f.name==="main"){
        if(entry||f.params.length!==2||f.result.join("")!=="i32")return;
        const count=parameter(f.params[0]),argv=parameter(f.params[1]);
        if(!count||!argv||count.type.length!==1||!["isize","i32"].includes(count.type[0])||
            argv.type.join(" ")!=="* const * const u8")return;
        if(tokens.slice(f.body,groupEnd(tokens,f.body)).includes(argv.name))
          throw SyntaxError("unsupported argv pointer access");
        entry=true;
        privateMain=!access.scope;
      }else{
        // Other C definitions are ordinary exported TS functions. Only
        // accept direct calls with scalar values, never a native link.
        const scalar=(ty?:Row)=>ty?.length===1&&/^[iu](8|16|32|size)$/.test(ty[0]);
        if(f.params.some(p=>!scalar(parameter(p)?.type))||f.result.length&&!scalar(f.result))return;
      }
      items.push(attributeComment(tokens.slice(i,end)),'// extern "C"',"pub");
    }else{
      if(!["fn","struct","static"].includes(tokens[at])||tokens[at+1]==="main")return;
      items.push(...tokens.slice(i,at));
    }
    const next=itemEnd(tokens,at);
    if(next<=at)throw SyntaxError("missing C entry item");
    items.push(...tokens.slice(at,next));
    i=next;
  }
  if(!entry||directives.modules.length)return;
  for(const use of directives.uses){
    if(!use.vis&&counts.bind(use))continue;
    if(use.vis||scope.find(use.path)?.kind!=="mod")throw SyntaxError("unverified C import "+use.path.join("::"));
  }
  const g=new Groups("");
  g.regroup(items);
  // A public or referenced symbol must stay accessible to the other items.
  const crate=privateMain&&tokens.filter(t=>t==="main"||t==="r#main").length===1
    ?entryCrate(ctx,directives.uses.filter(u=>!counts.isBox(u.local)),resolve.cRuntimePath):undefined;
  if(crate?.boxed&&directives.uses.some(u=>counts.isBox(u.local)&&scope.find(u.path)?.owner!==crate.boxed!.owner))
    throw SyntaxError("black_box resolved outside the entry crate");
  return new CEntry(g,scope,resolve.cRuntimePath,new Set(items),counts,crate);
}
