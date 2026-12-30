// Parse types in the original module's token stream. Resolution belongs to
// the caller: for example, only its bindings distinguish a const N from a
// type N and an associated item from a qualified module member.
import {close,type Row} from "./item-syntax";
import {closers,identifierName,identifierToken,tsName} from "./rust-tokens";

type Source={row:Row};
export type BodyPath=Source&{
  segments:Row;
  args:BodyArgument[][];
  qualifier?:{type:BodyType;trait?:BodyPath};
  call?:{params:BodyType[];result?:BodyType};
};
export type BodyArgument=Source&(
  |{kind:"type";type:BodyType}
  |{kind:"lifetime";name:string}
  |{kind:"const";value:Row}
  |{kind:"binding";name:string;args:BodyArgument[];type:BodyType}
  |{kind:"constraint";name:string;args:BodyArgument[];bounds:BodyBound[]}
);
export type BodyBound=Source&(
  |{kind:"lifetime";name:string}
  |{kind:"trait";path:BodyPath;binders:BodyParam[];optional:boolean;negative:boolean;constant?:"const"|"~const"|"[const]";async:boolean}
  |{kind:"use";args:BodyArgument[]}
);
export type BodyParam=Source&{name:string;attrs:Row[]}&(
  |{kind:"lifetime";bounds:BodyBound[]}
  |{kind:"type";bounds:BodyBound[];default?:BodyType}
  |{kind:"const";type:BodyType;default?:Row}
);
export type BodyPredicate=Source&(
  |{kind:"lifetime";name:string;bounds:BodyBound[]}
  |{kind:"type";type:BodyType;binders:BodyParam[];bounds:BodyBound[]}
  |{kind:"equal";type:BodyType;binders:BodyParam[];value:BodyType}
);
export type BodyFnParam=Source&{attrs:Row[];name?:string;type:BodyType};
export type BodyType=Source&(
  |{kind:"path";path:BodyPath}
  |{kind:"reference";mutable:boolean;lifetime?:string;target:BodyType}
  |{kind:"pointer";mutable:boolean;target:BodyType}
  |{kind:"slice";element:BodyType}
  |{kind:"array";element:BodyType;length:Row}
  |{kind:"tuple";items:BodyType[]}
  |{kind:"group";inner:BodyType}
  |{kind:"fn";params:BodyFnParam[];result?:BodyType;binders:BodyParam[];unsafe:boolean;abi?:string;variadic:boolean}
  |{kind:"dyn"|"impl";bounds:BodyBound[]}
  |{kind:"macro";path:BodyPath;delimiter:string;input:Row}
  |{kind:"never"|"infer"}
);

const literal=(word:string)=>/^(?:\d|b?'|b?"|r#*"|true$|false$)/.test(word);
const opening=(word:string)=>word==="("||word==="["||word==="{";
class TypeReader{
  private pos=0;
  constructor(private readonly tokens:Row){}
  private peek(offset=0){return this.tokens[this.pos+offset];}
  private row(start:number){return this.tokens.slice(start,this.pos);}
  private fail(why:string):never{
    throw SyntaxError(why+" at "+this.pos+" near "+this.tokens.slice(this.pos,this.pos+6).join(" "));
  }
  private eat(word:string){
    if(this.peek()!==word)return false;
    this.pos++;
    return true;
  }
  private need(word:string){if(!this.eat(word))this.fail("expected "+word);}
  private name(){
    const atom=this.peek();
    if(!identifierToken(atom))this.fail("expected identifier");
    this.pos++;
    return identifierName(atom);
  }
  private group(){
    const start=this.pos,end=closers.get(this.peek());
    if(!end)this.fail("expected opening delimiter");
    this.pos++;
    const stack=[end];
    while(stack.length){
      const t=this.peek(),next=closers.get(t);
      if(!t)this.fail("unterminated token tree");
      if(next)stack.push(next);
      else if([")","]","}"].includes(t)&&stack.pop()!==t)this.fail("mismatched delimiter");
      this.pos++;
    }
    return this.tokens.slice(start+1,this.pos-1);
  }
  private attrs(){
    const attrs:Row[]=[];
    while(this.eat("#")){
      if(this.peek()!=="[")this.fail("expected attribute");
      attrs.push(this.group());
    }
    return attrs;
  }
  private list<T>(end:string,read:()=>T):T[]{
    const result:T[]=[];
    if(!this.eat(end)){
      do{
        result.push(read());
        if(!this.eat(",")){this.need(end);break;}
      }while(!this.eat(end));
    }
    return result;
  }
  private generic<T>(read:()=>T){
    this.need("<");
    const args=this.list(">",read);
    if(!args.length)this.fail("empty generic arguments");
    return args;
  }
  private binders(){
    if(!this.eat("for"))return [];
    const vars=this.generic(()=>this.param());
    if(vars.some(p=>p.kind!=="lifetime"))this.fail("expected bound lifetime");
    return vars;
  }
  private constant(){
    const start=this.pos;
    if(this.peek()==="{")this.group();
    else{
      const negative=this.eat("-");
      if(literal(this.peek()))this.pos++;
      else if(negative)this.fail("expected negative literal");
      else this.name();
    }
    return this.row(start);
  }
  argument():BodyArgument{
    const at=this.pos;
    if(this.eat("'")){
      const name=this.name();
      return {kind:"lifetime",name,row:this.row(at)};
    }
    if(this.peek()==="{"||this.peek()==="-"||literal(this.peek())){
      const value=this.constant();
      return {kind:"const",value,row:this.row(at)};
    }
    const type=this.type();
    if(this.peek()==="="||this.peek()===":"){
      if(type.kind!=="path"||type.path.qualifier||type.path.segments.length!==1)this.fail("expected associated item");
      const name=type.path.segments[0],args=type.path.args[0];
      if(this.eat("=")){
        const value=this.type();
        return {kind:"binding",name,args,type:value,row:this.row(at)};
      }
      this.need(":");
      const bounds=this.bounds();
      return {kind:"constraint",name,args,bounds,row:this.row(at)};
    }
    return {kind:"type",type,row:this.row(at)};
  }
  private path(trait=false):BodyPath{
    const at=this.pos,segments:Row=[],args:BodyArgument[][]=[];
    let qualifier:BodyPath["qualifier"],call:BodyPath["call"];
    if(!trait&&this.eat("<")){
      const type=this.type();
      qualifier={type,trait:this.eat("as")?this.path(true):undefined};
      this.need(">");this.need("::");
    }else if(this.eat("::")){
      segments.push("");args.push([]);
    }
    do{
      // A macro's hygienic crate token is a path root, never a local
      // identifier. Its spelling carries the exact package and lock scope.
      const hygienic=this.pos===at&&this.peek()?.startsWith("$crate:")&&this.peek(1)==="::";
      const name=hygienic?this.tokens[this.pos++]:this.name();
      if(name==="_")this.fail("expected type path segment");
      segments.push(name);
      if(this.peek()==="::"&&this.peek(1)==="<")this.pos++;
      args.push(this.peek()==="<"?this.generic(()=>this.argument()):[]);
    }while(this.eat("::"));
    if(trait&&this.eat("(")){
      const params=this.list(")",()=>this.type());
      call={params,result:this.eat("->")?this.type():undefined};
    }
    return {segments,args,qualifier,call,row:this.row(at)};
  }
  private bound():BodyBound{
    const at=this.pos;
    if(this.eat("'")){
      const name=this.name();
      return {kind:"lifetime",name,row:this.row(at)};
    }
    if(this.eat("use")){
      this.need("<");
      // An empty precise capture list explicitly excludes all parameters.
      const args=this.list(">",()=>this.argument());
      if(args.some(a=>a.kind!=="lifetime"&&(a.kind!=="type"||a.type.kind!=="path"||a.row.length!==1)))
        this.fail("invalid capture bound");
      return {kind:"use",args,row:this.row(at)};
    }
    if(this.eat("(")){
      const bound=this.bound();
      this.need(")");
      return {...bound,row:this.row(at)};
    }
    const optional=this.eat("?"),negative=!optional&&this.eat("!");
    let constant:"const"|"~const"|"[const]"|undefined;
    if(this.eat("~")){this.need("const");constant="~const";}
    else if(this.eat("[")){this.need("const");this.need("]");constant="[const]";}
    else if(this.eat("const"))constant="const";
    const binders=this.binders(),async=this.eat("async"),path=this.path(true);
    return {kind:"trait",path,binders,optional,negative,constant,async,row:this.row(at)};
  }
  bounds(lifetimes=false){
    const result:BodyBound[]=[];
    do{
      const b=this.bound();
      if(lifetimes&&b.kind!=="lifetime")this.fail("expected lifetime bound");
      result.push(b);
    }while(this.eat("+"));
    return result;
  }
  param():BodyParam{
    const at=this.pos,attrs=this.attrs();
    if(this.eat("'")){
      const name=this.name(),bounds=this.eat(":")?this.bounds(true):[];
      if(name==="_"||name==="static")this.fail("invalid lifetime parameter");
      return {kind:"lifetime",name,attrs,bounds,row:this.row(at)};
    }
    if(this.eat("const")){
      const name=this.name();
      this.need(":");
      const type=this.type(),value=this.eat("=")?this.constant():undefined;
      return {kind:"const",name,attrs,type,default:value,row:this.row(at)};
    }
    const name=this.name(),bounds=this.eat(":")?this.bounds():[];
    const value=this.eat("=")?this.type():undefined;
    return {kind:"type",name,attrs,bounds,default:value,row:this.row(at)};
  }
  predicate():BodyPredicate{
    const at=this.pos;
    if(this.eat("'")){
      const name=this.name();
      this.need(":");
      const bounds=this.bounds(true);
      return {kind:"lifetime",name,bounds,row:this.row(at)};
    }
    const binders=this.binders(),type=this.type();
    if(this.eat("=")){
      const value=this.type();
      return {kind:"equal",type,binders,value,row:this.row(at)};
    }
    this.need(":");
    const bounds=this.bounds();
    return {kind:"type",type,binders,bounds,row:this.row(at)};
  }
  private reference(at:number):BodyType{
    const lifetime=this.eat("'")?this.name():undefined,mutable=this.eat("mut"),target=this.type();
    return {kind:"reference",lifetime,mutable,target,row:this.row(at)};
  }
  private fn(at:number):BodyType{
    const binders=this.binders(),unsafe=this.eat("unsafe");
    let abi:string|undefined;
    if(this.eat("extern"))abi=this.peek()?.startsWith('"')?this.tokens[this.pos++]:'"C"';
    this.need("fn");this.need("(");
    const params:BodyFnParam[]=[];
    let variadic=false;
    while(!this.eat(")")){
      const start=this.pos,attrs=this.attrs();
      const name=this.peek(1)===":"?this.name():undefined;
      if(name)this.need(":");
      if(this.eat("..")){
        this.need(".");variadic=true;
        this.eat(",");this.need(")");break;
      }
      const type=this.type();
      params.push({name,type,attrs,row:this.row(start)});
      if(!this.eat(",")){this.need(")");break;}
    }
    const result=this.eat("->")?this.type():undefined;
    return {kind:"fn",binders,unsafe,abi,params,variadic,result,row:this.row(at)};
  }
  type():BodyType{
    const at=this.pos;
    if(this.eat("&"))return this.reference(at);
    // The lexer keeps && as one token for expressions.
    if(this.eat("&&")){
      const target=this.reference(at);
      target.row=["&",...target.row.slice(1)];
      return {kind:"reference",target,mutable:false,row:this.row(at)};
    }
    if(this.eat("*")){
      const mutable=this.eat("mut");
      if(!mutable)this.need("const");
      const target=this.type();
      return {kind:"pointer",mutable,target,row:this.row(at)};
    }
    if(this.eat("(")){
      const items=this.list(")",()=>this.type());
      if(items.length===1&&this.peek(-2)!==",")return {kind:"group",inner:items[0],row:this.row(at)};
      return {kind:"tuple",items,row:this.row(at)};
    }
    if(this.eat("[")){
      const element=this.type();
      if(this.eat("]"))return {kind:"slice",element,row:this.row(at)};
      this.need(";");
      const start=this.pos;
      while(this.peek()&&this.peek()!=="]"){
        if(opening(this.peek()))this.group();
        else if(this.peek()==="<"&&this.peek(-1)==="::")this.pos=close(this.tokens,this.pos)+1;
        else if(["}",")",",",";"].includes(this.peek()))this.fail("invalid array length");
        else this.pos++;
      }
      const length=this.row(start);
      if(!length.length)this.fail("empty array length");
      this.need("]");
      return {kind:"array",element,length,row:this.row(at)};
    }
    if(this.eat("_"))return {kind:"infer",row:this.row(at)};
    if(this.eat("!"))return {kind:"never",row:this.row(at)};
    if(this.eat("dyn")||this.eat("impl")){
      const kind=this.tokens[at]==="dyn"?"dyn":"impl";
      const bounds=this.bounds();
      return {kind,bounds,row:this.row(at)};
    }
    if(["for","unsafe","extern","fn"].includes(this.peek()))return this.fn(at);
    const path=this.path();
    if(this.eat("!")){
      const delimiter=this.peek(),input=this.group();
      return {kind:"macro",path,delimiter,input,row:this.row(at)};
    }
    return {kind:"path",path,row:this.row(at)};
  }
  finish<T>(node:T):T{
    if(this.peek()!==undefined)this.fail("unexpected type token");
    return node;
  }
}

export function parseBodyType(row:Row){const reader=new TypeReader(row);return reader.finish(reader.type());}
export function parseBodyArgument(row:Row){const reader=new TypeReader(row);return reader.finish(reader.argument());}
export function parseBodyBounds(row:Row){const reader=new TypeReader(row);return reader.finish(reader.bounds());}
export function parseBodyParam(row:Row){const reader=new TypeReader(row);return reader.finish(reader.param());}
export function parseBodyPredicate(row:Row){const reader=new TypeReader(row);return reader.finish(reader.predicate());}

// The renderer is a spelling layer. It never looks up a module or registers
// an import. Wrapper names (Ref, Slice, Dyn, etc.) denote types the caller
// supplies, just like a Rust path. A consumer can resolve a whole node
// before visiting its arguments or map a path after rendering the arguments.
type RenderType=(t:BodyType)=>string;
type RenderPath=(p:BodyPath)=>string;
export type BodyTypeView={
  type?:(t:BodyType,render:RenderType,path:RenderPath)=>string|undefined;
  path?:(p:BodyPath,args:string[][],render:RenderType)=>string|undefined;
  lifetime?:(name:string)=>string|undefined;
  argument?:(a:BodyArgument,render:RenderType)=>string|undefined;
  bound?:(b:BodyBound,render:RenderType,path:RenderPath)=>string|undefined;
  param?:(p:BodyParam,render:RenderType)=>string|undefined;
  constant?:(row:Row)=>string|undefined;
};
const applied=(name:string,args:string[])=>args.length?name+"<"+args.join(", ")+">":name;
// In type position TS also reserves contextual keywords. A module called
// infer must not turn a path into a conditional-type inference variable.
const typeKeywords=new Set(["infer","super","this","typeof","keyof","readonly","unique","is","asserts",
  "number","string","boolean","object","symbol","bigint","never","unknown","any","undefined"]);
const typeId=(name:string)=>typeKeywords.has(name)?"$"+name:tsName(name);
function primitive(name:string){
  if(name==="bool")return "boolean";
  if(name==="str"||name==="char")return "string";
  if(/^[ui](64|128)$/.test(name))return "bigint";
  if(/^(?:[ui](?:size|8|16|32)|f(?:32|64))$/.test(name))return "number";
  return typeId(name);
}

function renderer(view:BodyTypeView){
  function lifetime(name:string){return view.lifetime?.(name)??"$"+name;}
  function constant(row:Row){
    const mapped=view.constant?.(row);
    if(mapped!==undefined)return mapped;
    if(row.length===1&&identifierToken(row[0]))return typeId(identifierName(row[0]));
    const n=row.join("");
    if(/^-?(?:\d[\d_]*|0x[\da-fA-F_]+|0o[0-7_]+|0b[01_]+)$/.test(n))return n.replaceAll("_","");
    throw SyntaxError("constant requires a type-level value "+row.join(" "));
  }
  function argument(a:BodyArgument):string{
    const mapped=view.argument?.(a,type);
    if(mapped!==undefined)return mapped;
    switch(a.kind){
      case "type":return type(a.type);
      case "lifetime":return lifetime(a.name);
      case "const":return constant(a.value);
      case "binding":case "constraint":{
        if(a.args.length)throw SyntaxError("generic associated binding requires resolution "+a.name);
        const rhs=a.kind==="binding"?type(a.type):bounds(a.bounds);
        return "{ "+a.name+": "+rhs+" }";
      }
    }
  }
  function path(p:BodyPath):string{
    const args=p.args.map(group=>group.map(argument));
    const mapped=view.path?.(p,args,type);
    if(mapped!==undefined)return mapped;
    if(p.segments[0]?.startsWith("$crate:"))throw SyntaxError("hygienic path requires resolution "+p.segments[0]);
    let text="",associated=false;
    if(p.qualifier){
      const self=type(p.qualifier.type);
      text=p.qualifier.trait?"("+path(p.qualifier.trait)+" & { Self: "+self+" })":self;
      associated=true;
    }
    for(const [i,name] of p.segments.entries()){
      if(!name)continue;
      if(associated){
        if(args[i].length)throw SyntaxError("generic associated type requires resolution "+name);
        text+="["+JSON.stringify(name)+"]";
      }else{
        const key=p.segments.length===1&&!args[i].length?primitive(name):typeId(name);
        text+=(text?".":"")+applied(key,args[i]);
        associated=name==="Self"||args[i].length!==0;
      }
    }
    if(p.call){
      const params=p.call.params.map((t,i)=>"arg"+i+": "+type(t));
      const result=p.call.result?type(p.call.result):"void";
      text=applied(text,["("+params.join(", ")+") => "+result]);
    }
    return text;
  }
  function bound(b:BodyBound):string{
    const mapped=view.bound?.(b,type,path);
    if(mapped!==undefined)return mapped;
    if(b.kind==="lifetime")return lifetime(b.name);
    if(b.kind==="use")return applied("Capture",b.args.map(argument));
    let body=path(b.path);
    if(b.binders.length){
      const binders=applied("",b.binders.map(param));
      body="For<"+binders+"() => "+body+">";
    }
    if(b.async)body="Async<"+body+">";
    if(b.constant)body=applied("ConstBound",[JSON.stringify(b.constant),body]);
    if(b.negative)body="Negative<"+body+">";
    if(b.optional)body="Relaxed<"+body+">";
    return body;
  }
  function bounds(bs:BodyBound[]){return bs.map(bound).join(" & ");}
  function param(p:BodyParam):string{
    const mapped=view.param?.(p,type);
    if(mapped!==undefined)return mapped;
    if(p.attrs.length)throw SyntaxError("unresolved generic parameter attribute");
    const name=p.kind==="lifetime"?lifetime(p.name):typeId(p.name);
    if(p.kind==="const")
      return name+" extends "+type(p.type)+(p.default?" = "+constant(p.default):"");
    const constraint=p.bounds.length?" extends "+bounds(p.bounds):"";
    return name+constraint+(p.kind==="type"&&p.default?" = "+type(p.default):"");
  }
  function type(t:BodyType):string{
    const mapped=view.type?.(t,type,path);
    if(mapped!==undefined)return mapped;
    switch(t.kind){
      case "path":return path(t.path);
      case "reference":{
        const life=t.lifetime?[lifetime(t.lifetime)]:[];
        return applied(t.mutable?"RefMut":"Ref",[...life,type(t.target)]);
      }
      case "pointer":return applied(t.mutable?"MutPtr":"ConstPtr",[type(t.target)]);
      case "slice":return applied("Slice",[type(t.element)]);
      case "array":return applied("FixedArray",[type(t.element),constant(t.length)]);
      case "tuple":return t.items.length?"["+t.items.map(type).join(", ")+"]":"void";
      case "group":return "("+type(t.inner)+")";
      case "never":return "never";
      case "dyn":case "impl":return applied(t.kind==="dyn"?"Dyn":"Impl",[bounds(t.bounds)]);
      case "fn":{
        if(t.variadic||t.params.some(p=>p.attrs.length))throw SyntaxError("function ABI requires resolution");
        const reserved=new Set(t.params.flatMap(p=>p.name&&p.name!=="_"?[tsName(p.name)]:[]));
        const params=t.params.map((p,i)=>{
          let name=p.name&&p.name!=="_"?tsName(p.name):"";
          if(!name){
            name="arg"+i;
            while(reserved.has(name))name+="$";
          }
          return name+": "+type(p.type);
        });
        let fn=applied("",t.binders.map(param))+"("+params.join(", ")+") => "+(t.result?type(t.result):"void");
        if(t.abi)fn=applied("ExternFn",[t.abi,fn]);
        return t.unsafe?"UnsafeFn<"+fn+">":fn;
      }
      case "infer":throw SyntaxError("unresolved inferred type");
      case "macro":throw SyntaxError("unexpanded type macro "+t.path.segments.join("::"));
    }
  }
  return {type,path,argument,bounds,param};
}

export function renderBodyType(t:BodyType,view:BodyTypeView={}):string{return renderer(view).type(t);}
export function renderBodyPath(p:BodyPath,view:BodyTypeView={}):string{return renderer(view).path(p);}
export function renderBodyArgument(a:BodyArgument,view:BodyTypeView={}):string{return renderer(view).argument(a);}
export function renderBodyBounds(bs:BodyBound[],view:BodyTypeView={}):string{return renderer(view).bounds(bs);}
export function renderBodyParam(p:BodyParam,view:BodyTypeView={}):string{return renderer(view).param(p);}
