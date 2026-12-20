import {attributeComment,metadataAttribute} from "./item-attributes";
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {attributes,type RecordBinding,type RecordScope} from "./record-index";
import {groupEnd,identifierToken,itemEnd,tsName} from "./rust";
import {Groups} from "./source-groups";
import {decodeRustString} from "./unescape";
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

export class CEntry {
  private bytes=false;
  private cast=false;
  private module?:string;
  private readonly types=new Set<string>(["u8"]);
  constructor(readonly g:Groups,private scope:RecordScope,private compat:string,
              private byteName:string){}
  pointer(row:Row){
    if(row.join(" ")!=="* const * const u8")throw SyntaxError("unsupported C pointer");
    return "$const<$const<u8>>";
  }
  integer(value:string,from:string,to:string){
    const integer=/^([iu])(8|16|32|size)$/;
    const origin=integer.exec(from),target=integer.exec(to);
    if(!origin||!target)throw SyntaxError("unsupported numeric cast "+from+" as "+to);
    const width=(s:string)=>s==="size"?53:Number(s);
    const a=width(origin[2]),b=width(target[2]);
    this.types.add(to);
    // A TS assertion preserves the original call only for a lossless
    // conversion. Narrowing and signedness changes need a real conversion.
    if(origin[1]===target[1]?a<=b:origin[1]==="u"&&a<b)
      return value+" as "+to;
    if(target[2]==="size")throw SyntaxError("inexact pointer-width cast");
    this.cast=true;
    return "cast("+value+", "+JSON.stringify(to)+")";
  }
  private useBytes(text:string){
    this.bytes=true;
    // A trailing Rust NUL escape is also valid TS. A digit after it
    // would change the meaning, so only shorten the terminator.
    const value=text.endsWith("\0") ? JSON.stringify(text.slice(0,-1)).slice(0,-1)+'\\0"' : JSON.stringify(text);
    return this.byteName+"("+value+")";
  }
  call(row:Row,unsafe:boolean,render:(arg:Row)=>string){
    if(row.length!==4||row[1]!=="::"||!row[3].startsWith("("))return;
    const target=this.scope.find([row[0],row[2]]);
    const name=cFunction(target);
    if(!name)return;
    if(!unsafe)throw SyntaxError("E0133 unsafe C call");
    const id=tsName(row[0]);
    if(this.module&&this.module!==id||name!==row[2])throw SyntaxError("conflicting C bindings");
    this.module=id;
    const args=parts(this.g.body(row[3]),true);
    if(name==="exit"){
      if(args.length!==1)throw SyntaxError("E0061 exit");
      return id+".exit("+render(args[0])+")";
    }
    const [format,...values]=args;
    if(!format||format.slice(1).join(" ")!=="as * const u8 as * const i8")
      throw SyntaxError("unverified printf pointer");
    const value=literal(format[0]);
    if(argumentsFor(value)!==values.length)throw SyntaxError("incorrect printf argument count");
    this.types.add("i8");
    const ptr=this.useBytes(value)+" as $const<u8> as $const<i8>";
    return id+".printf("+[ptr,...values.map(render)].join(", ")+")";
  }
  imports(numbers:ReadonlySet<string>){
    const module=this.module??"libc";
    const names=[module==="libc"?module:"libc as "+module];
    if(this.bytes)names.push(this.byteName==="b"?"b":"b as "+this.byteName);
    if(this.cast)names.push("cast");
    for(const name of numbers)this.types.add(name);
    for(const name of this.types){
      if(!this.scope.primitive(name))throw SyntaxError("shadowed type "+name);
      if(!/^[iu](?:8|16|32|size)$/.test(name))throw SyntaxError("unsupported C integer width "+name);
    }
    names.push("$const",...this.types);
    return "import { "+names.join(", ")+" } from "+JSON.stringify(this.compat)+";";
  }
  start(){return (this.module??"libc")+".start(main);";}
}

// Remove only a verified entry ABI. The regular function and statement
// readers still own the Rust body and every helper in the compilation unit.
export function cEntry(tokens:Row,resolve:ResolveUse){
  if(!resolve.binaryRoot||!resolve.recordIndex||!resolve.compatPath||!tokens.includes("no_main"))return;
  const scope=resolve.recordIndex().scope;
  const items:Row=[],directives:Directives={uses:[],modules:[]};
  let noMain=false,entry=false;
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
    if(tokens[at]==="extern"){
      if(!noMain||entry||tokens[at+1]!=='"C"'||tokens[at+2]!=="fn"||
         attrs.length!==1||!["no_mangle","unsafe(no_mangle)"].includes(attrs[0].join("")))return;
      at+=2;
      const f=functionHeader(tokens,at);
      if(!f||f.name!=="main"||f.generics.length||f.predicates.length||f.params.length!==2||
          f.result.join("")!=="i32"||tokens[f.body]!=="{")return;
      const count=parameter(f.params[0]),argv=parameter(f.params[1]);
      if(!count||!argv||count.type.length!==1||!["isize","i32"].includes(count.type[0])||
          argv.type.join(" ")!=="* const * const u8")return;
      if(tokens.slice(f.body,groupEnd(tokens,f.body)).includes(argv.name))
        throw SyntaxError("unsupported argv pointer access");
      items.push(attributeComment(tokens.slice(i,end)),'// extern "C"',"pub");
      entry=true;
    }else{
      if(!["fn","struct"].includes(tokens[at])||tokens[at+1]==="main")return;
      items.push(...tokens.slice(i,at));
    }
    const next=itemEnd(tokens,at);
    if(next<=at)throw SyntaxError("missing C entry item");
    items.push(...tokens.slice(at,next));
    i=next;
  }
  if(!entry||directives.modules.length)return;
  for(const use of directives.uses){
    if(use.vis||scope.find(use.path)?.kind!=="mod")throw SyntaxError("unverified C import "+use.path.join("::"));
  }
  const g=new Groups("");
  g.regroup(items);
  return new CEntry(g,scope,resolve.compatPath,items.includes("b")?"$b":"b");
}
