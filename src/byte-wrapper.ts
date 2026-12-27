// A one-field SmallVec<[u8; N]> owner can expose a CStr only if every
// constructor proves the trailing NUL and there are no mutation methods.
// Check the entire implementation set before publishing the unsafe borrow.
import {ident} from "./byte-scans";
import {type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {declaration,type RecordScope} from "./record-index";
import {indent,stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {method,type Method} from "./receiver-types";
import {shape,type Capture} from "./record-repetitions";
import {groupEnd,itemEnd,tsName} from "./rust";
import {readDirective,type Directives} from "./use";

function check(value:unknown):asserts value{
  if(!value)throw SyntaxError("unsupported or unverified byte wrapper");
}
const names=["ffi","Deref","SmallVec","usize","str","u8","bool","Vec","panic","IntoIterator"];
function distinct(ids:string[]){
  const seen=new Set(names);
  for(const id of ids){
    check(!seen.has(id)&&tsName(id)===id&&id!=="_"&&!id.startsWith("r#"));
    seen.add(id);
  }
}

type Owner={type:string;field:string;size:string};
export type API={type:string;methods:Map<string,string>;ts:string};

// Restrict captures to the verified error and the input value. Literal
// text is escaped for a TS template, never injected as a JS expression.
function panicMessage(token:string,arg:string,err:string,debug:boolean){
  const text=stringToken(token);
  check(text!==undefined);
  let result="`",i=0;
  while(i<text.length){
    const c=String.fromCodePoint(text.codePointAt(i)!);i+=c.length;
    if(c==="{"||c==="}"){
      if(text[i]===c){result+=c;i++;continue;}
      const end=text.indexOf("}",i);
      check(c==="{"&&end>=i);
      const capture=text.slice(i,end);
      check(capture===err||capture===arg+(debug?":?":""));
      result+="$"+"{"+(capture===err?err:arg)+"}";
      i=end+1;
    }else if(c==="`"||c==="$")result+="\\"+c;
    else result+=JSON.stringify(c).slice(1,-1);
  }
  return result+"`";
}

function validate(c:MethodSyntax,data:string,arg:string,debug:boolean,borrow:boolean,bindings:Row){
  c.need("if","let","Err","(");
  const e=ident(c);distinct([...bindings,e]);
  c.need(")","=","ffi","::","CStr","::","from_bytes_with_nul","(");
  if(borrow)c.need("&");
  c.need(data,")","{","panic","!","(");
  const message=panicMessage(c.take(),arg,e,debug);
  c.need(")",";","}");
  return ["let { Err: "+e+" } = ffi.CStr.from_bytes_with_nul("+data+");","if ("+e+") { panic("+message+"); }"];
}

function construct(owner:Owner,param:string,body:Row){
  const {type,field,size}=owner,c=new MethodSyntax(body);
  c.need("let");
  const id=ident(c);c.need("=",param,".");
  const bindings=[type,size,param,id];
  if(c.accept("as_bytes","(",")",";")){
    const guard=validate(c,id,param,false,false,bindings);
    c.need(type,"{",field,":","SmallVec","::","from_slice","(",param,".","as_bytes","(",")",")","}");
    c.done();
    return ["let "+id+" = "+param+".as_bytes();",...guard,
      "return new "+type+"({ data: SmallVec.from_slice("+param+".as_bytes(), "+size+") });"];
  }
  c.need("len","(",")",";","let");
  const extra=ident(c);
  c.need("=",id,"+","1",";","let");
  const data=ident(c);
  c.need("=","if",id,"<",size);
  const short=shape(c.group("{"),"let mut @buf=[0;@size]; @buf[..@id].copy_from_slice(@param.as_bytes()); SmallVec::from_buf_and_len(@buf,@extra)",{size,id,param,extra});
  check(short);
  c.need("else");
  const long=shape(c.group("{"),"let mut @vec=Vec::with_capacity(@extra); @vec.extend_from_slice(@param.as_bytes()); @vec.push(0); SmallVec::from_vec(@vec)",{extra,param});
  check(long);
  const {buf}=short,{vec}=long;
  distinct([...bindings,extra,buf]);distinct([...bindings,extra,vec]);
  c.need(";");
  const guard=validate(c,data,param,false,true,[...bindings,data,extra]);
  c.need(type,"{",field);
  if(field!==data)c.need(":",data);
  c.need("}");c.done();
  return [
    "let "+id+" = "+param+".len();",
    "let "+extra+" = "+id+" + 1;",
    "let "+data+" = (() => {",
    "    if ("+id+" < "+size+") {",
    "        let "+buf+" = u8.array(0, "+size+");",
    "        "+buf+".set("+param+".as_bytes());",
    "        return SmallVec.from_buf_and_len("+buf+", "+extra+");",
    "    } else {",
    "        let "+vec+" = Vec.with_capacity("+extra+");",
    "        "+vec+".extend_from_slice("+param+".as_bytes());",
    "        "+vec+".push(0);",
    "        return SmallVec.from_vec("+vec+", "+size+");",
    "    }",
    "})();",...guard,"return new "+type+"({ "+(data==="data"?"":"data: ")+data+" });",
  ];
}

function methodText(header:string,lines:Row){return header+" {\n"+indent(lines.join("\n"))+"\n}";}
function inherent(owner:Owner,fn:Method,methods:Map<string,string>){
  const {name,params,body,result}=fn,{type,field}=owner;
  check(body&&!fn.generics.length&&!fn.predicates.length&&!methods.has(name)&&memberName(name)===name&&
    !["constructor","clone","data","from","from_iter","deref","prototype","name","length"].includes(name));
  if(!fn.receiver){
    check(params.length===1&&params[0].type.join("")==="&str"&&result.join("")===type);
    const param=params[0].name;
    methods.set(name,"new");
    return methodText("static "+name+"("+param+": str): "+type,construct(owner,param,body));
  }
  check(fn.receiver==="shared"&&!params.length);
  if(result.join("")==="&ffi::CStr"){
    check(shape(body,"unsafe {ffi::CStr::from_bytes_with_nul_unchecked(&self.@field)}",{field}));
    methods.set(name,"cstr");
    return methodText(name+"(): ffi.CStr",["return ffi.CStr.from_bytes_with_nul_unchecked(this.data);"]);
  }
  const binding=shape(body,"self.@field.@op()",{field});
  check(binding&&result.length===1&&
    (binding.op==="len"&&result[0]==="usize"||binding.op==="spilled"&&result[0]==="bool"));
  methods.set(name,result[0]);
  return methodText(name+"(): "+result[0],["return this.data."+binding.op+"();"]);
}

function iterator(owner:Owner,head:Capture,body:Row){
  const {type,field,size}=owner;
  const start=body.indexOf("{"),h=shape(body.slice(0,start),
    "fn from_iter<@t: IntoIterator<Item=&'@life str>>(@iter:@t)->Self",{life:head.life});
  check(h&&groupEnd(body,start)===body.length);
  const {iter,t}=h,c=new MethodSyntax(body.slice(start+1,-1));
  c.need("let","mut");
  const data=ident(c);
  c.need("=",iter,".","into_iter","(",")",".","flat_map","(","|");
  const item=ident(c);
  c.need("|",item,".","as_bytes","(",")",")",".","copied","(",")",".","collect","::","<","SmallVec","<","_",">",">","(",")",";",
    data,".","push","(","0",")",";");
  const guard=validate(c,data,data,true,true,[type,size,t,iter,data,item]);
  c.need("Self","{",field);
  if(field!==data)c.need(":",data);
  c.need("}");c.done();
  return methodText("static from_iter<"+t+" extends IntoIterator<str>>("+iter+": "+t+"): "+type,[
    "let "+data+" = "+iter+".into_iter().flat_map("+item+" => "+item+".as_bytes()).copied().collect(SmallVec, "+size+");",
    data+".push(0);",...guard,"return new this({ "+(data==="data"?"":"data: ")+data+" });",
  ]);
}

function implementations(owner:Owner,tokens:Row){
  const {type,field,size}=owner;
  const methods=new Map<string,string>(),lines:Row=[],traits=new Set<string>();
  for(let i=0;i<tokens.length;){
    const open=tokens.indexOf("{",i),end=groupEnd(tokens,open);
    const head=tokens.slice(i,open),body=tokens.slice(open+1,end-1);
    i=end;
    if(shape(head,"impl @type",{type})){
      for(let j=0;j<body.length;){
        const k=itemEnd(body,j);
        check(k>j);
        const d=declaration(body.slice(j,k));
        check(d.vis==="pub"&&d.row[d.start]==="fn"&&d.attrs.every(a=>a.join("")==="inline"));
        const fn=method(d);check(fn);
        lines.push(inherent(owner,fn,methods));
        j=k;
      }
      continue;
    }
    if(shape(head,"impl Deref for @type",{type})){
      const d=shape(body,"type Target=ffi::CStr; #[inline] fn deref(&self)->&ffi::CStr{ self.@get() }");
      check(d&&methods.get(d.get)==="cstr"&&!traits.has("Deref"));
      traits.add("Deref");
      lines.push(methodText("deref(): ffi.CStr",["return this."+d.get+"();"]));
    }else if(shape(head,"impl From<&ffi::CStr> for @type",{type})){
      const f=shape(body,"fn from(@arg:&ffi::CStr)->Self { Self { @field:SmallVec::from_slice(@arg.to_bytes_with_nul()) } }",{field});
      check(f&&!traits.has("From"));
      distinct([type,size,f.arg]);
      traits.add("From");
      lines.push(methodText("static from("+f.arg+": ffi.CStr): "+type,
        ["return new this({ data: SmallVec.from_slice("+f.arg+".to_bytes_with_nul(), "+size+") });"]));
    }else{
      const h=shape(head,"impl<'@life> FromIterator<&'@life str> for @type",{type});
      check(h&&!traits.has("FromIterator"));
      traits.add("FromIterator");
      lines.push(iterator(owner,h,body));
    }
  }
  check(traits.has("Deref"));
  if(traits.has("From"))methods.set("from","from");
  return {lines,methods,traits};
}

export function byteWrapper(tokens:Row,scope:RecordScope,cRuntime:string):API{
  const directives:Directives={uses:[],modules:[]};
  const comments=tokens.filter(t=>t.startsWith("//"));
  const row=tokens.filter(t=>!t.startsWith("//"));
  let i=0;
  while(row[i]==="use")i=readDirective(row,i,directives);
  const uses=new Set(["ffi","Deref","SmallVec"]);
  for(const u of directives.uses){
    check(!u.vis&&!u.glob&&!u.extern&&uses.delete(u.local));
    const b=scope.find([u.local]),target=scope.find(u.path);
    check(b&&b.name===u.local&&b.name===target?.name&&b.owner===target.owner);
    if(u.local==="SmallVec")check(b.kind==="struct"&&b.owner.id==="smallvec"&&b.owner.registry?.startsWith("smallvec-1."));
    if(u.local==="ffi")check(b.external==="std::ffi"&&scope.find([u.local,"CStr"])?.external==="core::ffi::c_str::CStr");
    if(u.local==="Deref")check(b.external==="core::ops::deref::Deref");
  }
  check(!uses.size&&["str","u8","usize","bool"].every(id=>scope.primitive(id))&&
    ["Clone","Vec","From","FromIterator","IntoIterator","Err","panic"].every(id=>scope.prelude(id)));
  const c=new MethodSyntax(row.slice(i));
  c.need("const");
  const size=ident(c);
  c.need(":","usize","=");
  const n=c.take();
  check(/^(0|[1-9][0-9]*)$/.test(n)&&Number(n)<=0xffffffff);
  c.need(";","#","[","derive","(","Clone",")","]","pub","struct");
  const type=ident(c);
  check(typeName(type)===type);
  distinct([type,size]);
  const b=scope.find([type]);
  check(b?.kind==="struct"&&b.owner===scope&&scope.find([size])?.owner===scope);
  c.need("{");
  const field=ident(c);
  c.need(":","SmallVec","<","[","u8",";",size,"]",">");
  c.accept(",");c.need("}");
  const {lines,methods,traits}=implementations({type,field,size},c.rest());
  const imports=names.filter(name=>name!=="IntoIterator"||traits.has("FromIterator"))
    .map(name=>name==="str"?"Str as str":name);
  const ts=[
    'import { '+imports.join(", ")+' } from '+JSON.stringify(cRuntime)+';',"",
    "const "+size+": usize = "+n+";","",...comments,
    "export class "+type+" extends Deref<ffi.CStr, SmallVec<[u8, typeof "+size+"]>> {",
    indent(lines.join("\n\n")).replace(/^ +$/gm,""),"}","",
  ].join("\n");
  return {type,methods,ts};
}
