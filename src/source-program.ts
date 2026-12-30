import {wideMatches} from "./host-wide-match";
import {parameter} from "./item-syntax";
import {recordInitializer,updateLiteral} from "./record-syntax";
import {Groups,boundary,split,RecordDef,variantBindings} from "./source-groups";
import {SourceItems,Item,ident,parts,close,type Row} from "./source-items";
import {argumentCall,argumentPrelude,strPrelude,memPrelude,printPrelude,writePrelude} from "./argument-prelude";
import {decodeRustString} from "./unescape";
import {typedIntegerText} from "./package-constants";
import {integerDivision} from "./scalar-block";
import type {ProgramRuntime} from "./program-args";
import {cStringLiteral,checkFormat,type CEntry} from "./c-entry";

const indent=(s:string)=>s.split("\n").map(l=>"    "+l).join("\n");
const braces=(lines:string[])=>"{\n"+indent(lines.join("\n"))+"\n}";
const scalarInteger=(s:string)=>/^[iu](8|16|32|size)$/.test(s);
const binaryOperators=new Set(["=","+","-","*","/","%","+=","-=","<",">","==","!=","<=",">="]);
const scalarBorrow=(ty?:Row)=>ty?.[0]==="&"&&scalarInteger(ty.at(-1)!)&&
  ["","'static"].includes(ty.slice(1,-1).join(""));
const mutableBorrow=(ty?:Row)=>ty?.length===3&&ty[0]==="&"&&ty[1]==="mut"&&scalarInteger(ty[2]);
// Scalar places whose address is taken must remain addressable across
// calls. A named property gives Bun a stable shape even in an argument.
const cellType=(ty:string,shared=false)=>"{"+(shared?"readonly ":"")+"v: "+ty+"}";
const cellValue=(expr:string)=>"{v: "+expr+"}";
function integerInitializer(row:Row,type:string){
  const negative=row[0]==="-";
  const value=typedIntegerText(row.at(-1)!,type,negative);
  if(value===undefined||row.length!==1+Number(negative))throw SyntaxError("invalid "+type+" initializer");
  return value;
}
type Local={
  type:string; annotation?:string; types?:Map<string,string>; trait?:string; mutable?:boolean; moved?:boolean; length?:number; text?:string;
  alias?:string; borrowed?:boolean; target?:string; raw?:boolean; global?:boolean;
  address?:boolean; shared?:boolean; storage?:string; ordinal?:number; literal?:Row; place?:string;
  closure?:Local[]; input?:boolean; formatArity?:number; byteFormat?:number;
};
class Scope {
  vars=new Map<string,Local>();
  cells=new Set<string>();
  unsafe=false;
  constructor(parent?:Scope){
    if(parent){this.cells=parent.cells;this.vars=new Map(parent.vars);this.unsafe=parent.unsafe;}
  }
}

function unitEnum(def:RecordDef){
  for(const variant of def.variants.values())if(variant.payload)return false;
  return true;
}

export class SourceProgram extends SourceItems{
  private globals=new Scope();
  private fieldCells=new Set<string>();
  private readonly referenceCalls:boolean;
  private nullable=new Set<string>();
  private numbers=new Set<string>();
  private stringAPI=false;
  private printing=false;
  private layouts=new Map<string,number[]>();
  private offsets=new Map<string,Map<string,number>>();

  private self="self";
  private outputs:string[]=[];
  constructor(g:Groups,readonly runtime:ProgramRuntime,private readonly entry=true,private readonly host?:CEntry){
    super(g);
    this.referenceCalls=!!host||this.items.some(i=>i.kind==="fn"&&i.params.some(row=>{
      const type=parameter(row)?.type;
      return scalarBorrow(type)||mutableBorrow(type);
    }));
  }
  // Only locals whose addresses are taken need shared mutable storage.
  private findCells(s:Scope,row:Row){
      for(const t of row){
        const nested=this.g.nodes.get(t);
        if(nested)this.findCells(s,nested);
      }
      for(let i=0;i<row.length;i++)if(row[i]==="&"&&(row[i-1]==="="||
        this.referenceCalls&&(i===0||row[i-1]===","||row[i+1]==="mut"))){
        let at=i+1;
        if(row[at]==="raw")at++;
        if(row[at]==="mut"||row[at]==="const")at++;
        if(!row[at+1]?.startsWith("[")&&row[at+1]!==".")s.cells.add(row[at]);
      }
  }
  private type(row:Row):string{
    if(!row.length)return "void";
    const t=row[0];
    if(t==="*"&&this.host)return this.host.pointer(row);
    if(this.referenceCalls&&(scalarBorrow(row)||mutableBorrow(row)))
      return cellType(this.type([row.at(-1)!]),!mutableBorrow(row));
    if(this.host&&t==="&"){
      const inner=row.at(-1)!;
      if(row.length===2&&inner==="str")return "str";
      if(row.length===2&&inner.startsWith("[")&&!this.g.body(inner).includes(";"))
        return "readonly "+this.type([inner]);
      if(row.slice(1,-1).join("")==="'static"&&this.records.has(inner))return "Readonly<"+ident(inner)+">";
      throw SyntaxError("unverified reference parameter");
    }
    if(t==="fn"&&row[1]?.startsWith("(")){
      if(row.length>2&&row[2]!=="->")throw SyntaxError("unsupported function pointer type");
      const args=parts(this.g.body(row[1])).map((p,i,all)=>{
        const named=parameter(p);
        return (named?ident(named.name):all.length===1?"_":"arg"+i)+": "+this.type(named?.type??p);
      });
      return "("+args.join(", ")+") => "+this.type(row.slice(3));
    }
    if(t.startsWith("(")&&row.length===1)
      return "["+parts(this.g.body(t)).map(p=>this.type(p)).join(", ")+"]";
    if(t==="&"||t==="dyn"||t==="mut"||t.startsWith("'"))return this.type(row.slice(1));
    if(t.startsWith("[")){
      const [element,count]=split(this.g.body(t),";");
      return this.type(element)+"[]"+(count?" & {length: "+this.type(count)+"}":"");
    }
    if(/^\d+$/.test(t))return t;
    if(t==="bool")return "boolean";
    if(t==="!"&&row.length===1)return "never";
    if(t==="usize"&&!this.host)return "number";
    if(/^[iu](8|16|32|64|128|size)$/.test(t))this.numbers.add(t);
    if(t==="Self"&&row[1]==="::")return ident(row[2]);
    if(row[1]==="<")return ident(t)+"<"+parts(row.slice(2,-1)).map(p=>this.type(p)).join(", ")+">";
    return ident(t);
  }
  private name(s:Scope,t:string){
    const v=s.vars.get(t);
    if(v?.global&&v.mutable&&!s.unsafe)throw SyntaxError("E0133 mutable static "+t);
    if(v?.address)throw SyntaxError("opaque pointer requires a cast to usize");
    if(v?.moved)throw SyntaxError("E0382 use of moved value "+t);
    if(t==="self")return this.self;
    return v?.alias??ident(t);
  }
  private range(s:Scope,name:string,group:string){
    const row=this.g.body(group),i=row.indexOf("..");
    const v=s.vars.get(name),base=this.name(s,name);
    if(i<0){
      // A constant subscript into a known-size array is checked here.
      // A slice or a dynamic offset still needs a run-time bounds check.
      if(this.host&&v&&row.length===1&&/^\d+$/.test(row[0])){
        const count=v.type.startsWith("[")?this.g.body(v.type)[2]:undefined;
        const length=v.length??(count&&/^\d+$/.test(count)?Number(count):undefined);
        if(length!==undefined){
          if(Number(row[0])>=length)throw SyntaxError("index out of bounds");
          return base+"["+Number(row[0])+"]";
        }
      }
      const offset=this.expr(s,row,true);
      return this.host?this.host.index(base,offset):base+"["+offset+"]";
    }
    const lo=this.expr(s,row.slice(0,i))||"0",hi=this.expr(s,row.slice(i+1));
    if(v){
      for(const n of [lo,hi])if(n&&/^\d+$/.test(n)){
        if(v.length!==undefined&&+n>v.length)throw SyntaxError("slice bounds");
        if(v.text!==undefined&&boundary(v.text,+n)<0)throw SyntaxError("invalid UTF-8 boundary");
      }
      if(hi&&+hi<+lo)throw SyntaxError("slice bounds");
    }
    return base+".slice("+lo+(hi?", "+hi:"")+")";
  }
  private writing=false;
  private print(s:Scope,group:string,name:string){
    if(!name.endsWith("ln"))this.writing=true;
    const [format,...params]=parts(this.g.body(group));
    if(!format&&name.endsWith("ln")){
      this.printing=true;
      return name+'("")';
    }
    if(!format?.[0]?.startsWith('"'))throw SyntaxError("expected format string");
    const text=decodeRustString(format[0].slice(1,-1));
    const args:string[]=[];
    let n=0;
    const fmt=text.replace(/\{\{|\}\}|\{([^{}]*)\}/g,(token,field)=>{
      if(field===undefined)return token;
      const p=field?[field]:params[n++];
      if(!p)throw SyntaxError("missing format argument");
      args.push(this.expr(s,p));
      return "{}";
    });
    if(n!==params.length)throw SyntaxError("unused format argument");
    this.printing=true;
    return name+"("+[JSON.stringify(fmt),...args].join(", ")+")";
  }
  // Infer a closure's format parameter from the cast at its use site.
  // Every concrete call must still supply a checked, immutable string.
  private formatValue(s:Scope,token:string,arity:number,bytes=false):string{
    if(bytes){
      const data=s.vars.get(token);
      if(!data||data.mutable||data.byteFormat!==arity)throw SyntaxError("unverified match format");
      return this.name(s,token);
    }
    if(token.startsWith('"')){
      const text=decodeRustString(token.slice(1,-1));
      checkFormat(text,arity);
      return cStringLiteral(text);
    }
    const local=s.vars.get(token);
    if(!local||local.mutable)throw SyntaxError("unverified format string");
    if(local.input&&(local.type===""||local.type==="str")){
      if(local.formatArity!==undefined&&local.formatArity!==arity)
        throw SyntaxError("conflicting format argument counts");
      local.formatArity=arity;
      local.type="str";
    }else if(local.text!==undefined)checkFormat(local.text,arity);
    else throw SyntaxError("unverified format string");
    return this.name(s,token);
  }
  private expr(s:Scope,row:Row,index=false):string{
    if(!row.length)return "";
    if(row[0]==="unsafe"&&row.length===2&&row[1].startsWith("{")){
      const child=new Scope(s);
      child.unsafe=true;
      const body=this.g.body(row[1]);
      if(!body.length||body.includes(";"))throw SyntaxError("expected a single unsafe expression");
      return this.expr(child,body);
    }
    if(this.host&&row[1]==="::"&&!s.vars.has(row[0])){
      const output=this.host.call(row,s.unsafe,arg=>this.expr(s,arg),(key,count,bytes)=>this.formatValue(s,key,count,bytes));
      if(output)return output;
    }
    if(this.host&&row.at(-2)==="as"){
      const arg=row.slice(0,-2);
      if(arg.length===1&&s.vars.get(arg[0])?.address&&row.at(-1)==="usize")
        return ident(arg[0])+" as usize";
      const ty=s.vars.get(arg[0])?.type;
      const from=arg.length===1?ty:
        arg.length===2&&arg[1].startsWith("(")?this.functions.get(arg[0])?.result[0]:
        arg.length===2&&arg[1].startsWith("[")&&ty?.startsWith("[")?this.g.body(ty)[0]:undefined;
      if(!from)throw SyntaxError("unknown type of cast operand");
      return this.host.integer(this.expr(s,arg),from,row.at(-1)!,index);
    }
    if(row[1]==="!"&&["println","print","eprintln","eprint"].includes(row[0]))return this.print(s,row[2],row[0]);
    if(row[0]==="match")return this.match(s,row);
    const out:string[]=[];
    // Calls, subscripts and parentheses are grouped by the lexer. Finish a
    // quotient at the next binary operator so a / b * c truncates before
    // multiplying, while a * b / c includes the product in its numerator.
    // The C entry has its own wide integer representation (native bigint).
    const divides=!this.host&&row.includes("/")&&!row.some(t=>{
      const ty=s.vars.get(t)?.type??this.functions.get(t)?.result[0];
      return ty==="f32"||ty==="f64";
    });
    let product=0,slash=-1;
    function finishDivision(){
      if(slash<0)return;
      const left=out.slice(product,slash).join(""),right=out.slice(slash+1).join("").trim();
      if(!left||!right)throw SyntaxError("missing division operand");
      const literal=/^-?\d+$/.test(right);
      if(literal&&Number(right)===0)throw SyntaxError("整數除數不可為零");
      out.splice(product,out.length-product,integerDivision(left,right,literal));
      slash=-1;
    }
    for(let i=0;i<row.length;i++){
      const t=row[i],next=row[i+1],prev=row[i-1];
      const reader=this.runtime.readers.get(t);
      const trait=s.vars.get(t)?.trait;
      const closure=s.vars.get(t)?.closure;
      if(closure){
        if(!next?.startsWith("("))throw SyntaxError("unverified closure escape");
        const args=parts(this.g.body(next),true);
        if(args.length!==closure.length)throw SyntaxError("E0061 "+t);
        const values=args.map((arg,n)=>{
          const formal=closure[n];
          if(formal.formatArity===undefined)return this.expr(s,arg);
          if(arg.length!==1)throw SyntaxError("unverified format argument");
          return this.formatValue(s,arg[0],formal.formatArity);
        });
        out.push(this.name(s,t)+"("+values.join(", ")+")");
        i++;
      }else if(trait&&next==="."&&row[i+3]?.startsWith("(")){
        const method=ident(row[i+2]);
        if(this.g.body(row[i+3]).length)throw SyntaxError("unsupported trait arguments");
        out.push(trait+"."+method+"("+ident(t)+")");
        i+=3;
      }else if(reader){
        const args=parts(this.g.body(row[++i])).map(p=>this.expr(s,p));
        out.push(argumentCall(reader.result,args[0],args[1]));
      }else if(t==="as")throw SyntaxError("unsupported cast");
      else if(t==="&"){
        if(this.host){
          const v=s.vars.get(next);
          if(v?.storage&&i+2===row.length&&scalarInteger(v.type)){
            this.name(s,next); // Check access before borrowing the storage.
            out.push(v.storage);i++;
            continue;
          }
          if(i+2!==row.length||!v||!(v.type.startsWith("[")||v.length!==undefined||this.records.has(v.type)))
            throw SyntaxError("unverified borrow");
        }
        if(next==="mut")i++;
      }else if(t==="*"&&(!prev||["=","+=","-=","+","-","*","/"].includes(prev))){
        const ptr=s.vars.get(next);
        const field=row[i+2]==="."?row[i+3]:undefined;
        if(this.referenceCalls&&ptr&&(field?scalarBorrow(this.defs.get(ptr.type)?.fields.get(field)):ptr.shared)){
          const name=this.name(s,next)+(field?"."+ident(field):"");
          i+=field?3:1;
          if(["=","+=","-="].includes(row[i+1]))throw SyntaxError("E0594 shared reference");
          out.push(name+".v");
        }else if(ptr?.target){
          if(ptr.raw&&!s.unsafe)throw SyntaxError("E0133 unsafe raw pointer");
          if(!ptr.mutable&&["=","+=","-="].includes(row[i+2]))throw SyntaxError("E0594 shared reference");
          out.push(this.name(s,next)+(this.referenceCalls?".v":".value"));i++;
        }else if(this.host)throw SyntaxError("unverified dereference");
      }else if(divides&&t==="-"&&(!prev||binaryOperators.has(prev))){
        out.push(prev==="-"?" -":"-");
      }else if(binaryOperators.has(t)){
        finishDivision();
        if(divides&&t==="/")slash=out.length;
        out.push(" "+t+" ");
        if(t!=="*"&&t!=="/"&&t!=="%")product=out.length;
      }else if(t.startsWith("(")||t.startsWith("[")){
        const list=parts(this.g.body(t)).map(p=>this.expr(s,p));
        const array=t[0]==="["||list.length>1&&!prev;
        out.push((array?"[":"(")+list.join(", ")+(array?"]":")"));
      }else if(t.startsWith('"')){
        const text=decodeRustString(t.slice(1,-1));
        out.push(this.host?cStringLiteral(text):JSON.stringify(text));
      }
      else if(/^\d+$/.test(t))out.push(t);
      else if(t==="."){
        if(/^\d+$/.test(next)){out.push("["+next+"]");i++;}
        else if(next==="len"&&s.vars.get(prev)?.text===undefined){out.push(".length");i+=2;}
        else {
          const cell=this.fieldCells.has(s.vars.get(prev)?.type+"."+next);
          out.push("."+ident(next)+(cell?".v":""));i++;
        }
      }else if((t==="std"||t==="core")&&row[i+2]==="mem")i+=3;
      else if(["size_of","align_of","offset_of"].includes(t)){
        const end=t==="offset_of"?i+2:close(row,i+2)+1;
        const arg=t==="offset_of"?this.g.body(row[end]):row.slice(i+3,end-1);
        out.push(this.memory(t,arg));i=end;
      }else if(next?.startsWith("[")&&s.vars.has(t)){
        if(this.host&&["=","+=","-="].includes(row[i+2]))throw SyntaxError("unverified array write");
        out.push(this.range(s,t,next));i++;
      }else if(next==="::"||this.records.has(t)&&this.records.get(t)?.kind==="struct"){
        const call=this.construct(s,row,i);
        out.push(call.code);i=call.end;
      }else if(next?.startsWith("(")&&this.functions.has(t)){
        out.push(this.call(s,t,next,[]));i++;
      }else{
        if(this.host&&!s.vars.has(t)&&!this.functions.has(t)&&t!=="true"&&t!=="false")
          throw SyntaxError("unknown value "+t);
        out.push(this.name(s,t));
      }
    }
    finishDivision();
    return out.join("");
  }
  private closure(s:Scope,name:string,rhs:Row,lines:string[],binding:Local){
    const move=rhs[0]==="move";
    if(move)rhs=rhs.slice(1);
    const end=rhs[0]==="||"?0:rhs.indexOf("|",1);
    if(end<0)throw SyntaxError("expected closure parameters");
    const inner=new Scope(s);
    const params=parts(rhs.slice(1,end)).map(p=>{
      const [key,,...ty]=p;
      if(p.length!==1&&!parameter(p))throw SyntaxError("unsupported closure parameter");
      const parameterType=ty.join(" ")==="& str"?"str":ty[0]??"";
      const local:Local={type:parameterType,input:true};
      inner.vars.set(key,local);
      return {key,ty,local};
    });
    const body=rhs.slice(end+1);
    const block=body[0]==="unsafe"&&body.length===2||body[0]?.startsWith("{")&&body.length===1;
    const content=block?this.g.body(body.at(-1)!):body;
    const mentions=(tokens:Row,key:string):boolean=>tokens.some(t=>t===key||
      this.g.nodes.has(t)&&mentions(this.g.body(t),key));
    for(const [key,local] of s.vars){
      if(local.global||inner.vars.get(key)!==local||!mentions(content,key))continue;
      if(!move){local.borrowed=true;continue;}
      let alias=ident(name)+"_"+ident(key);
      while(s.vars.has(alias))alias+="_";
      lines.push("const "+alias+" = "+this.name(s,key)+";");
      inner.vars.set(key,{...local,alias,storage:undefined});
    }
    if(block&&body[0]==="unsafe")inner.unsafe=true;
    const code=block?this.block(inner,content,true):this.expr(inner,content);
    const args=params.map(({key,ty,local})=>{
      if(!local.type)throw SyntaxError("E0282 closure parameter "+key);
      return ident(key)+": "+this.type(ty.length?ty:[local.type]);
    });
    if(this.host)binding.closure=params.map(p=>p.local);
    return "("+args.join(", ")+") => "+code;
  }
  private bind(s:Scope,stmt:Row,lines:string[],drops:string[]){
    const joint=stmt.indexOf(">=");
    if(joint>0&&!stmt.includes("="))stmt.splice(joint,1,">","=");
    const eq=stmt.indexOf("="),mutable=stmt[1]==="mut",at=mutable?2:1;
    const name=stmt[at],rhs=stmt.slice(eq+1),[head,next]=rhs;
    if(eq<0||!head)throw SyntaxError("expected initializer");
    if(name.startsWith("(")||stmt[at+1]?.startsWith("{")){
      const tuple=name.startsWith("("),group=tuple?name:stmt[at+1];
      const keys=parts(this.g.body(group)).map(p=>ident(p[0]));
      for(const k of keys)s.vars.set(k,{type:""});
      lines.push("let "+(tuple?"[":"{")+keys.join(", ")+(tuple?"]":"}")+" = "+this.expr(s,rhs)+";");
      return;
    }
    const annotation=stmt[at+1]===":"?stmt.slice(at+2,eq):[];
    const local:Local={type:annotation[0]??"",mutable};
    if(this.referenceCalls&&(s.vars.has(name)||this.functions.has(name))){
      local.ordinal=(s.vars.get(name)?.ordinal??1)+1;
      local.alias=ident(name)+"$"+local.ordinal;
    }
    let prefix="let "+(local.alias??ident(name)),init:string;
    if(annotation[0]?.startsWith("("))prefix+=": "+this.type(annotation);
    if(["|","||","move"].includes(head))init=this.closure(s,name,rhs,lines,local);
    else if(this.host&&head==="match"&&rhs.length===3&&rhs[2].startsWith("{")&&
            scalarInteger(s.vars.get(next)?.type??"")){
      if(annotation.length||mutable)throw SyntaxError("unsupported match binding");
      const result=this.host.byteMatch(this.name(s,next),s.vars.get(next)!.type,rhs[2]);
      local.byteFormat=result.arity;
      init=result.code;
    }
    else if(this.host&&rhs.length===5&&rhs.slice(1,4).join(" ")==="as * mut"){
      if(s.vars.get(head)?.type!=="usize"||annotation.length||mutable)
        throw SyntaxError("unverified address cast");
      local.address=true;
      init=this.host.address(this.name(s,head),rhs[4]);
    }
    else if(head==="&"&&!rhs.at(-1)?.startsWith("[")){
      const target=rhs.at(-1)!;
      const owner=s.vars.get(target);
      if(!owner)throw SyntaxError("unknown reference");
      if(this.referenceCalls){
        this.name(s,target);
        if(!owner.storage||rhs.length!==(next==="raw"?4:next==="mut"?3:2))throw SyntaxError("unverified borrow");
        local.place=owner.storage;
      }
      local.target=target;local.raw=next==="raw";local.mutable=rhs.includes("mut");
      if(this.referenceCalls){local.type=owner.type;local.literal=owner.literal;}
      if(local.mutable&&!owner.mutable)throw SyntaxError("E0596");
      init=owner.storage??ident(target);
    }else if(head.startsWith('"')){
      local.text=decodeRustString(head.slice(1,-1));
      if(this.host){
        if(rhs.length!==1)throw SyntaxError("unsupported string initializer");
        init=cStringLiteral(local.text);
        local.type="str";
      }else{
        this.stringAPI=true;
        init="new $str("+JSON.stringify(local.text)+")";
      }
    }else if(head.startsWith("[")){
      local.length=parts(this.g.body(head)).length;
      if(annotation.length){
        const [element,count]=split(this.g.body(annotation[0]),";");
        if(count&&+count[0]!==local.length)throw SyntaxError("E0308 array length");
        prefix+=": "+this.type(element)+"[]";
      }
      init=this.expr(s,rhs);
    }else init=this.initializer(s,local,rhs,annotation,drops,name);
    if(s.cells.has(name)&&!this.records.has(local.type)&&(!this.referenceCalls||local.length===undefined&&!local.type.startsWith("["))){
      local.storage=local.alias??ident(name);
      if(this.referenceCalls&&!annotation.length&&/^\d+$/.test(rhs.at(-1)!)&&rhs.length===1+Number(head==="-"))
        local.literal=rhs;
      init=this.referenceCalls?cellValue(init):"{value: "+init+"}";
      local.alias=local.storage+(this.referenceCalls?".v":".value");
    }
    if(local.annotation)prefix+=": "+local.annotation;
    s.vars.set(name,local);
    lines.push(prefix+" = "+init+";");
  }
  private block(s:Scope,row:Row,tail=false,lines:string[]=[]){
    const drops:string[]=[];
    for(let i=0;i<row.length;){
      const t=row[i];
      if(t.startsWith("//")){lines.push(t);i++;continue;}
      if(t===";"){i++;continue;}
      if(t.startsWith("{")||t==="unsafe"){
        const child=new Scope(s);
        if(t==="unsafe"){child.unsafe=true;i++;}
        // A JavaScript block label keeps the unsafe boundary visible after
        // the Rust access checks. Do not shadow an enclosing label.
        const prefix=this.host&&t==="unsafe"?(s.unsafe?"// unsafe\n":"unsafe: "):"";
        const body=this.g.body(row[i++]);
        lines.push(prefix+this.block(child,body,tail&&i===row.length));
        continue;
      }
      if(["for","if","while"].includes(t)){
        const at=row.findIndex((v,j)=>j>i&&v.startsWith("{"));
        if(at<0)throw SyntaxError("expected block");
        const child=new Scope(s),body=this.g.body(row[at]),cond=row.slice(i+1,at);
        if(t==="for"){
          const name=cond[cond.indexOf("in")-1];
          child.vars.set(name,{type:""});
          lines.push("for (const "+ident(name)+" of "+this.expr(s,cond.slice(cond.indexOf("in")+1))+") "+this.block(child,body));
        }else if(t==="while"&&cond[0]==="let"){
          const variable=this.g.body(cond[4])[0],variant=ident(cond[3]);
          const counter=s.vars.get(cond[6]);
          if(!counter?.mutable)throw SyntaxError("E0596 iterator needs mut");
          child.vars.set(variable,{type:""});
          let step="step";while(child.vars.has(step))step+="_";
          lines.push("let "+step+";","while (("+step+" = "+this.expr(s,cond.slice(6))+") !== null) "+
            this.block(child,body).replace("{\n","{\n    let {"+variant+": "+ident(variable)+"} = "+step+";\n"));
        }else{
          let code=t+" ("+this.expr(s,cond)+") "+this.block(child,body,tail);
          if(row[at+1]==="else")code+=" else "+this.block(new Scope(s),this.g.body(row[at+2]),tail);
          lines.push(code);
        }
        i=at+(row[at+1]==="else"?3:1);
        continue;
      }
      const end=row.indexOf(";",i),stmt=row.slice(i,end<0?undefined:end);
      if(t==="let")this.bind(s,stmt,lines,drops);
      else if(t==="drop"&&stmt[1]?.startsWith("(")){
        const key=this.g.body(stmt[1])[0];
        lines.push(...this.destroy(this.name(s,key),s.vars.get(key)?.type??""));
        const local=s.vars.get(key);
        if(local)local.moved=true;
      }else{
        if(s.vars.get(t)?.borrowed&&["+=","-=","="].includes(stmt[1]))throw SyntaxError("E0506 captured value");
        if(this.host&&!s.vars.get(t)?.mutable&&["+=","-=","="].includes(stmt[1]))
          throw SyntaxError("E0384 immutable variable "+t);
        if(s.vars.get(t)?.global&&["+=","-=","="].includes(stmt[1])){
          const local=s.vars.get(t)!;
          if(!local.mutable)throw SyntaxError("E0594 immutable static "+t);
          if(this.records.has(local.type))throw SyntaxError("cannot replace a referenced global object");
        }
        if(stmt[1]==="."&&["=","+=","-="].includes(stmt[3])){
          const owner=s.vars.get(t);
          if(owner&&this.defs.has(owner.type)){
            if(!owner.mutable)throw SyntaxError("E0594 immutable field "+stmt[2]);
            if(!this.defs.get(owner.type)!.fields.has(stmt[2]))throw SyntaxError("E0609 unknown field "+stmt[2]);
          }
        }
        if(t==="return")lines.push("return"+(stmt.length>1?" "+this.expr(s,stmt.slice(1)):"")+";");
        else lines.push((tail&&end<0?"return ":"")+this.expr(s,stmt)+";");
      }
      i=end<0?row.length:end+1;
    }
    for(const k of drops.reverse()){
      const local=s.vars.get(k);
      if(local&&!local.moved)lines.push(...this.destroy(ident(k),local.type));
    }
    return braces(lines);
  }
  private call(s:Scope,name:string,group:string,explicit:Row[]){
    const fn=this.functions.get(name)!;
    if(explicit.length&&explicit.length!==fn.generics.length)throw SyntaxError("E0107");
    const args=parts(this.g.body(group));
    if(this.referenceCalls&&args.length!==fn.params.length)throw SyntaxError("E0061 "+name);
    args.forEach((arg,i)=>{
      const p=fn.params[i];
      if(p?.includes("dyn")){
        const trait=p[p.indexOf("dyn")+1],ty=s.vars.get(arg.at(-1)!)?.type;
        if(!ty||!this.records.get(ty)?.traits.includes(trait))throw SyntaxError("E0277 missing trait "+trait);
      }
      const generic=fn.generics.findIndex(v=>v[0]===p?.[2]);
      if(generic>=0){
        const bound=fn.generics[generic][2];
        if(bound&&bound!=="Copy"&&!this.impls.some(v=>v.traits.includes(bound)))throw SyntaxError("E0277 "+bound);
        if(explicit[generic]?.[0]==="bool"&&/^\d/.test(arg[0]))throw SyntaxError("E0308");
      }
    });
    const gen=explicit.length?"<"+explicit.map(p=>this.type(p)).join(", ")+">":"";
    const borrows=new Map<string,boolean>();
    const values=args.map((arg,i)=>{
      const ty=this.referenceCalls?parameter(fn.params[i])?.type:undefined;
      const mutable=mutableBorrow(ty);
      if(!ty||!mutable&&!scalarBorrow(ty)){
        if(ty?.length===1&&scalarInteger(ty[0])&&arg[0]==="&")throw SyntaxError("E0308 unexpected reference");
        return this.expr(s,arg);
      }
      const place=this.borrowPlace(s,arg,ty.at(-1)!,mutable);
      const storage=arg.length===1?s.vars.get(arg[0])?.place??place:place;
      if(borrows.has(storage)&&(mutable||borrows.get(storage)))throw SyntaxError("E0499 duplicate mutable argument");
      borrows.set(storage,mutable);
      return place;
    });
    return ident(name)+gen+"("+values.join(", ")+")";
  }
  private borrowPlace(s:Scope,arg:Row,expected:string,mutable:boolean){
    if(arg.length===1){
      const local=s.vars.get(arg[0]);
      if(local&&(local.target||local.shared)&&(!mutable||local.mutable)&&!local.raw){
        if(local.literal&&!local.type){integerInitializer(local.literal,expected);local.type=expected;}
        if(local.type===expected)return this.name(s,arg[0]);
      }
    }
    if(arg[0]!=="&"||mutable&&arg[1]!=="mut")throw SyntaxError("expected a borrowed argument");
    const place=arg.slice(arg[1]==="mut"?2:1),owner=s.vars.get(place[0]);
    if(!owner||owner.target||arg[1]==="mut"&&(!owner.mutable||owner.borrowed))
      throw SyntaxError("E0596 mutable borrow");
    const target=this.name(s,place[0]);
    if(place.length===1&&owner.storage){
      if(owner.literal&&!owner.type){integerInitializer(owner.literal,expected);owner.type=expected;}
      if(owner.type===expected)return owner.storage;
    }
    if(place.length===3&&place[1]==="."){
      const record=this.defs.get(owner.type),field=record?.fields.get(place[2]);
      if(field?.length===1&&field[0]===expected&&!record?.copy){
        this.fieldCells.add(owner.type+"."+place[2]);
        return target+"."+ident(place[2]);
      }
    }
    throw SyntaxError("E0308 borrowed argument "+expected);
  }
  private fn(item:Item,method=false,signature=false){
    const scope=new Scope();
    scope.vars=new Map(this.globals.vars);
    this.findCells(scope,item.body);
    const params:string[]=[],prefix:string[]=[];
    for(const p of item.params){
      if(p.includes("self"))continue;
      const binding=parameter(p);
      if(!binding)throw SyntaxError("unsupported function parameter");
      const {name:key,type:ty}=binding;
      const storage=this.referenceCalls&&scope.cells.has(key)&&ty.length===1&&scalarInteger(ty[0])?ident(key):undefined;
      const input=storage?"$"+storage:ident(key);
      params.push(input+": "+this.type(ty));
      if(storage)prefix.push("let "+storage+" = "+cellValue(input)+";");
      const param=item.generics.find(param=>param[0]===ty[0]);
      scope.vars.set(key,{type:ty.at(-1)!,mutable:ty[0]==="&"?ty.includes("mut"):binding.mutable,
        shared:this.referenceCalls&&scalarBorrow(ty),
        storage,alias:storage?storage+".v":undefined,
        target:this.referenceCalls&&mutableBorrow(ty)?key:undefined,
        trait:param?this.traitBound(param)?.traits[0]:undefined});
    }
    const param=item.generics.find(p=>p[0]===item.result[0]);
    const bound=param&&this.traitBound(param);
    const result=item.result.length&&!bound?": "+this.type(item.result):"";
    const gen=this.generics(item);
    const start=(method?"":"function ")+item.name+gen+"("+params.join(", ")+")"+result;
    if(signature)return start+";";
    if(this.host&&!method&&!gen&&!prefix.length&&result===": i32"){
      const host=this.host,reserved=new Set(scope.vars.keys());
      const body=item.body.includes("macro_rules")?host.counts.control(this.g.flat(item.body),reserved):
        wideMatches(this.g,item.body,reserved,host.wide,host.counts);
      if(body)return start+" "+body;
    }
    if(gen&&item.result.length&&!item.body.includes(";")){
      // Bun's stdin loader accepts JSX. A trailing comma disambiguates an
      // unconstrained type parameter from an opening tag.
      const paramsTS=gen.includes(",")||gen.includes(" extends ")?gen:gen.slice(0,-1)+",>";
      return "const "+item.name+" = "+paramsTS+"("+params.join(", ")+")"+result+" => "+this.expr(scope,item.body)+";";
    }
    return start+" "+this.block(scope,item.body,!!item.result.length,prefix);
  }
  private initializer(s:Scope,v:Local,rhs:Row,annotation:Row,drops:string[],key:string){
    if(this.host&&rhs.at(-2)==="as"&&scalarInteger(rhs.at(-1)!)){
      const result=rhs.at(-1)!;
      if(annotation.length&&v.type!==result)throw SyntaxError("E0308 cast type");
      v.type=result;
    }
    if(rhs.length===2&&rhs[1].startsWith("(")){
      const result=this.functions.get(rhs[0])?.result;
      if(result?.length===1&&(this.referenceCalls||this.records.has(result[0])))v.type=result[0];
    }
    const owner=s.vars.get(rhs[0]);
    if(owner&&rhs.length===1){
      if(owner.closure||owner.byteFormat!==undefined)throw SyntaxError("unverified closure or format alias");
      if(owner.global&&this.records.has(owner.type)&&!this.defs.get(owner.type)?.copy)
        throw SyntaxError("E0507 move out of static "+rhs[0]);
      v.type=owner.type;
      const code=this.name(s,rhs[0]);
      const def=this.defs.get(v.type);
      if(def?.copy)return def.variants.size&&unitEnum(def)?code:"{..."+code+"}";
      if(this.records.has(v.type)){owner.moved=true;drops.push(key);}
      return code;
    }
    const record=this.records.get(rhs[0]);
    if(record){
      v.type=record.name;
      drops.push(key);
      if(record.kind==="enum"&&record.generics.length)return this.variant(s,v,rhs,annotation);
      if(record.kind==="enum"&&!record.methods.length){
        if(annotation.length&&annotation.join("")!==record.name)throw SyntaxError("E0308 enum type");
        // A variable annotation alone narrows a known constructor to its
        // current alternative. Widen the initializer for all match arms.
        const code=this.expr(s,rhs);
        return unitEnum(this.defs.get(record.name)!)?code+" as "+record.name:"<"+record.name+">"+code;
      }
      if(record.kind==="struct"&&!record.methods.length&&!record.generics.length)v.annotation=record.name;
      if(record.generics.length&&rhs[1].startsWith("{")){
        const def=this.defs.get(record.name)!;
        v.types=new Map();
        for(const field of parts(this.g.body(rhs[1]))){
          const ty=def.fields.get(field[0])?.[0];
          if(!ty)throw SyntaxError("E0609 unknown field");
          const array=ty.startsWith("[");
          const param=array?this.g.body(ty)[0]:ty;
          const arg=array?this.g.body(field[2])[0]:field[2];
          const actual=s.vars.get(arg)?.type||(/^\d+$/.test(arg)?"i32":"");
          if(actual)v.types.set(param,actual);
        }
      }
      if(annotation[1]==="<"&&record.generics.some(p=>p[0]==="const")){
        const n=record.generics.findIndex(p=>p[0]==="const");
        const count=parts(annotation.slice(2,-1))[n]?.[0];
        for(const field of parts(this.g.body(rhs[1]))){
          if(field[2]?.startsWith("[")&&parts(this.g.body(field[2])).length!==Number(count))throw SyntaxError("E0308");
        }
      }
    }
    return this.expr(s,rhs);
  }
  private destroy(name:string,type:string):string[]{
    const record=this.records.get(type);
    if(!record||record.kind==="enum")return [];
    const out=record.traits.includes("Drop")?[name+".drop();"]:[];
    for(const [field,ty] of this.defs.get(type)!.fields){
      if(this.records.has(ty[0]))out.push(...this.destroy(name+"."+ident(field),ty[0]));
    }
    return out;
  }
  private construct(s:Scope,row:Row,start:number){
    const name=row[start],record=this.records.get(name);
    let end=start+1;
    if(row[end]==="::"&&row[end+1]==="<"){
      const limit=close(row,end+1);
      const types=parts(row.slice(end+2,limit));
      if(this.functions.has(name))return {code:this.call(s,name,row[limit+1],types),end:limit+1};
      end=limit+1;
    }
    if(!record)throw SyntaxError("unknown constructor "+name);
    if(record.kind==="enum"){
      const tag=ident(row[++end]);
      if(!record.generics.length&&!record.methods.length){
        const def=this.defs.get(name)!,variant=def.variants.get(tag);
        if(!variant)throw SyntaxError("unknown variant "+tag);
        let data="true";
        if(!variant.payload){
          if(row[end+1]?.startsWith("(")||row[end+1]?.startsWith("{"))throw SyntaxError("expected unit constructor");
          if(unitEnum(def))return {code:name+"."+tag,end};
        }else{
          const group=row[++end];
          if(!group?.startsWith(variant.payload))throw SyntaxError("missing variant payload");
          const body=this.g.body(group);
          if(variant.payload==="{"){
            const fields=recordInitializer(body,variant.fields.keys());
            if(fields.base||fields.remaining.size)throw SyntaxError("invalid variant fields");
            const members=fields.fields.map(({key,value,shorthand})=>shorthand?this.name(s,key):ident(key)+": "+this.expr(s,value));
            data="{ "+members.join(", ")+" }";
          }else{
            const fields=parts(body,true).map(p=>this.expr(s,p));
            if(fields.length!==variant.fields.size)throw SyntaxError("variant arity");
            data=fields.length===1?fields[0]:"["+fields.join(", ")+"]";
          }
        }
        return {code:"{ "+tag+": "+data+" }",end};
      }
      const payload=row[end+1]?.startsWith("(")?this.g.body(row[++end]):undefined;
      const code=record.generics.length?(payload?"{"+tag+": "+this.expr(s,payload)+"}":this.nullable.has(name)?"null":"{"+tag+": true}"):
        name+"."+tag+"("+parts(payload??[]).map(p=>this.expr(s,p)).join(", ")+")";
      return {code,end};
    }
    const input=this.g.body(row[end]),layout=this.defs.get(name)!.fields;
    let data:string;
    if(row[end].startsWith("(")){
      const args=parts(input,true);
      if(args.length!==layout.size)throw SyntaxError("wrong number of tuple fields");
      data="{"+args.map((p,i)=>i+": "+this.expr(s,p)).join(", ")+"}";
    }else{
      const {fields,base,remaining}=recordInitializer(input,layout.keys());
      const entries=fields.map(({key,value,shorthand})=>{
        if(shorthand&&!s.vars.has(value[0]))throw SyntaxError("unknown local "+value[0]);
        const rhs=this.expr(s,value);
        if(this.fieldCells.has(name+"."+key))return ident(key)+": "+cellValue(rhs);
        return shorthand&&rhs===ident(key)?rhs:ident(key)+": "+rhs;
      });
      data="{"+entries.join(", ")+"}";
      if(base){
        const local=base.length===1?s.vars.get(base[0]):undefined;
        const result=base.length===2&&base[1].startsWith("(")?this.functions.get(base[0])?.result[0]:undefined;
        if((local?.type??result)!==name)throw SyntaxError("E0308 wrong update base for "+name);
        if(record.generics.length||record.traits.includes("Drop")||
            [...remaining].some(k=>!/^([iu](8|16|32|size)|bool|char)$/.test(layout.get(k)![0])))
          throw SyntaxError("unsupported record update with non-scalar fields");
        data=updateLiteral(name,entries,this.expr(s,base),!!local,fields.map(f=>f.value));
      }
    }
    return {code:record.methods.length?name+"("+data+")":data,end};
  }
  private generics(item:Item){
    const gen=item.generics.map(p=>{
      if(p[0]==="const")return ident(p[1])+" extends "+this.type(p.slice(3));
      const impl=item.kind==="fn"?this.traitBound(p):undefined;
      return ident(p[0])+(impl?" extends "+this.type([impl.name]):"");
    });
    return gen.length?"<"+gen.join(", ")+">":"";
  }
  private record(item:Item){
    const def=this.defs.get(item.name)!;
    const fields=Array.from(def.fields,([name,ty])=>{
      const type=this.type(ty);
      const member=this.fieldCells.has(item.name+"."+name)?cellType(type):type;
      return (/^\d+$/.test(name)?name:ident(name))+": "+member;
    });
    if(!item.methods.length){
      this.outputs.push("type "+item.name+this.generics(item)+" = { "+fields.join(", ")+" };");
      return;
    }
    this.outputs.push("interface "+item.name+this.generics(item)+" { "+fields.join(", ")+" }");
  }
  private implementation(item:Item){
    if(!this.records.has(item.name))return this.primitiveTrait(item);
    const trait=this.traits.get(item.traits[0]);
    const methods=item.methods;
    const mutable=methods.some(m=>m.params[0]?.includes("mut"));
    this.self=mutable?"this":"self";
    const def=this.defs.get(item.name)!;
    const members=Array.from(def.fields.keys(),key=>key+": self"+(/^\d/.test(key)?"["+key+"]":"."+key));
    const gen=this.generics(item);
    const input=item.name+(item.args.length?"<"+parts(item.args).map(a=>this.type(a)).join(", ")+">":"");
    if(gen&&!mutable)members.splice(0,members.length,"...self");
    for(const method of methods){
      const expected=trait?.methods.find(m=>m.name===method.name);
      if(expected&&expected.result.join("")!==method.result.join(""))throw SyntaxError("E0308 trait return");
      if(item.assoc.size){
        const result=method.result.slice();
        for(const [k,v] of item.assoc){
          const at=result.indexOf(k);
          if(at>=2)result.splice(at-2,3,...v);
        }
        method.result=result;
      }
      if(gen&&!mutable&&method.params.length===1&&!method.body.includes(";")){
        const constant=item.generics.find(p=>p[0]==="const"&&p[1]===method.body[0]);
        const field=constant&&[...def.fields].find(([,ty])=>ty[0].startsWith("[")&&this.g.body(ty[0]).includes(constant[1]));
        const expr=field?"self."+ident(field[0])+".length":this.expr(new Scope(),method.body);
        members.push(method.name+": (): "+this.type(method.result)+" => "+expr);
      }else members.push(this.fn(method,true));
    }
    this.self="self";
    return "function "+item.name+gen+"(self: "+input+") "+braces(["return "+braces(members.map((m,i)=>m+(i+1<members.length?",":"")))+";"]);
  }
  private memory(op:string,arg:Row){
    const type=arg[0];
    if(!this.records.has(type))return String(this.query(op,arg));
    if(!this.layouts.has(type)){
      this.layouts.set(type,[this.query("size_of",[type]),this.query("align_of",[type])]);
    }
    const args=[JSON.stringify(type)];
    if(op==="offset_of"){
      const field=arg[2];
      let offsets=this.offsets.get(type);
      if(!offsets)this.offsets.set(type,offsets=new Map());
      offsets.set(field,this.query(op,arg));
      args.push(JSON.stringify(field));
    }
    return "std.mem."+op+"("+args.join(", ")+")";
  }
  private memoryTable(){
    const types=Array.from(this.layouts,([k,v])=>ident(k)+": ["+v.join(", ")+"]");
    const fields=Array.from(this.offsets,([k,v])=>ident(k)+": {"+Array.from(v,([f,n])=>ident(f)+": "+n).join(", ")+"}");
    return "const std = $mem({"+types.join(", ")+"}, {"+fields.join(", ")+"});";
  }
  // Recursive sum types with a scalar variant and a branch of borrowed
  // children. Keep the constructor calls and evaluate every match at runtime.
  private recursiveEnum(item:Item){
    const def=this.defs.get(item.name)!;
    if(def.variants.size!==2||!item.methods.length)throw SyntaxError("unsupported enum shape");
    const arms=new Map<string,Row>();
    const first=item.methods[0];
    if(first.body[0]!=="match"||first.body[1]!=="self")throw SyntaxError("expected match self");
    for(const arm of parts(this.g.body(first.body[2])))arms.set(arm[2],arm);
    const variants=Array.from(def.variants,([name,v])=>{
      const arm=arms.get(name);
      if(!arm)throw SyntaxError("E0004 missing match arm "+name);
      const names=parts(this.g.body(arm[3])).map(p=>ident(p[0]));
      if(names.length!==v.fields.size)throw SyntaxError("E0023");
      return {name:ident(name),names,types:[...v.fields.values()]};
    });
    const scalar=variants.find(v=>v.types.length===1&&/^[iu]\d+$/.test(v.types[0][0]));
    const branch=variants.find(v=>v.types.length&&v.types.every(t=>t[0]==="&"&&t.includes(item.name)));
    if(!scalar||!branch)throw SyntaxError("unsupported recursive variant");
    const value=scalar.names[0],ty=this.type(scalar.types[0]),children=branch.names;
    const params=children.map(n=>n+": "+item.name);
    const members=[
      "static "+scalar.name+"("+value+": "+ty+") { return new "+item.name+"("+value+"); }",
      "static "+branch.name+"("+params.join(", ")+") { return new "+item.name+"(0, "+children.join(", ")+"); }",
      "constructor(public "+value+": "+ty+", "+children.map(n=>"public "+n+"?: "+item.name).join(", ")+") {}"
    ];
    for(const method of item.methods){
      if(method.body[0]!=="match"||method.body[1]!=="self")throw SyntaxError("expected match self");
      const code=(variant:typeof variants[number])=>{
        const arm=parts(this.g.body(method.body[2])).find(a=>a[2]===variant.name);
        if(!arm)throw SyntaxError("E0004");
        const scope=new Scope();
        parts(this.g.body(arm[3])).forEach(([n],i)=>scope.vars.set(n,{type:"",alias:variant.names[i]}));
        return this.expr(scope,arm.slice(arm.indexOf("=>")+1));
      };
      members.push(method.name+"(): "+this.type(method.result)+" "+braces([
        "let {"+[value,...children].join(", ")+"} = this;",
        "if ("+children.map(n=>"!"+n).join(" || ")+") return "+code(scalar)+";",
        "return "+code(branch)+";"
      ]));
    }
    this.outputs.push("class "+item.name+" "+braces(members));
  }

  private variant(s:Scope,local:Local,rhs:Row,ann:Row){
    const item=this.records.get(rhs[0])!;
    const explicit=rhs[2]==="<"?parts(rhs.slice(3,close(rhs,2))):[];
    let ty:string;
    const code=this.expr(s,rhs);
    if(ann.length)ty=this.type(ann);
    else if(explicit.length)ty=item.name+"<"+explicit.map(p=>this.type(p)).join(", ")+">";
    else{
      const group=rhs.at(-1)!;
      if(!group.startsWith("(")||item.generics.length!==1)throw SyntaxError("E0282 missing type");
      const payload=this.g.body(group);
      const owner=s.vars.get(payload[0]);
      let type=owner?.type;
      if(payload[1]==="."&&owner){
        const method=this.records.get(owner.type)?.methods.find(m=>m.name===payload[2]);
        type=owner.types?.get(method?.result[0]??"");
      }
      if(!type&&/^\d+$/.test(payload[0]))type="i32";
      if(!type)throw SyntaxError("E0282 unknown payload");
      ty=item.name+"<"+this.type([type])+">";
    }
    const actual=ann.length?parts(ann.slice(2,-1)):explicit;
    if(actual.length){
      if(actual.length!==item.generics.length)throw SyntaxError("E0107");
      local.types=new Map(item.generics.map(([name],i)=>[name,this.type(actual[i])]));
    }
    local.annotation=ty;
    return code;
  }
  private match(s:Scope,row:Row):string{
    const value=this.name(s,row[1]);
    const item=this.records.get(s.vars.get(row[1])?.type??"");
    if(!item)throw SyntaxError("unknown match type");
    const variants=parts(item.body);
    const arms=parts(this.g.body(row[2]));
    const def=item.generics.length?undefined:this.defs.get(item.name);
    const seen=new Set<string>();
    const cases=arms.map(arm=>{
      const arrow=arm.indexOf("=>");
      const body=arm.slice(arrow+1);
      if(arm[0]==="_")return {test:"",code:this.expr(s,body)};
      const tag=ident(arm[2]);
      if(arm[0]!==item.name||arm[1]!=="::"||arrow<3)throw SyntaxError("E0308 match arm");
      seen.add(tag);
      if(def){
        const variant=def.variants.get(tag);
        if(!variant)throw SyntaxError("unknown variant "+tag);
        const bindings=variantBindings(this.g,variant,arm.slice(3,arrow));
        const inner=new Scope(s),names=new Map<string,string>();
        for(const [name,key] of bindings){
          names.set(key,ident(name));
          inner.vars.set(name,{type:variant.fields.get(key)![0]});
        }
        const test=unitEnum(def)?value+" === "+item.name+"."+tag:JSON.stringify(tag)+" in "+value;
        let code=this.expr(inner,body);
        if(!names.size)return {test,code};
        // Keep the source's pattern and local names inside the narrowed
        // branch. A single tuple field returned directly needs no closure.
        let pattern:string;
        if(variant.payload==="{"){
          pattern="{ "+Array.from(names,([field,id])=>field===id?id:ident(field)+": "+id).join(", ")+" }";
        }else if(variant.fields.size===1){
          if(body.length===1&&bindings.has(body[0]))return {test,code:value+"."+tag};
          pattern=names.get("0")!;
        }else{
          pattern="["+Array.from(variant.fields.keys(),k=>names.get(k)??"").join(", ")+"]";
          // Passing the tuple itself keeps Bun's iterator and field
          // access separate, including when this is the selected arm.
          return {test,code:"(("+pattern+") => "+code+")("+value+"."+tag+")"};
        }
        code="(({ "+tag+": "+pattern+" }) => "+code+")("+value+")";
        return {test,code};
      }
      const variant=variants.find(v=>v[0]===tag);
      if(!variant)throw SyntaxError("E0308 match arm");
      const test=JSON.stringify(tag)+" in "+value;
      if(!variant[1])return {test,code:this.expr(s,body)};
      const key=ident(this.g.body(arm[3])[0]);
      const inner=new Scope(s);
      // TS narrows an explicitly typed initializer to the constructed arm.
      // In a different arm the 'in' check then gives an unknown payload.
      const [payload]=this.g.body(variant[1]);
      const ty=s.vars.get(row[1])?.types?.get(payload);
      inner.vars.set(key,{type:ty??"",alias:ty?"("+key+" as "+ty+")":key});
      const result=ty&&body.length===1&&body[0]===key?key+" as "+ty:this.expr(inner,body);
      return {test,code:"(({"+tag+": "+key+"}) => "+result+")("+value+")"};
    });
    if(!cases.length||cases.at(-1)!.test&&seen.size!==variants.length)throw SyntaxError("E0004 non-exhaustive match");
    return cases.reduceRight((acc,c)=>acc?c.test+" ? "+c.code+" : "+acc:c.code,"");
  }
  private primitiveTrait(item:Item){
    const [trait]=item.traits;
    const ty=this.type([item.name]);
    const members=item.methods.map(m=>{
      if(m.params.length!==1||m.result[0]!==item.name)throw SyntaxError("unsupported primitive impl");
      return m.name+": (self: "+ty+") => "+this.expr(new Scope(),m.body);
    });
    return "const "+trait+": "+trait+"<"+ty+"> = "+braces([members.join(",\n")])+";";
  }
  private traitBound(p:Row){
    if(!p[2]||p[2]==="Copy")return;
    const impls=this.impls.filter(i=>i.traits.includes(p[2]));
    if(!impls.length)throw SyntaxError("E0277 "+p[2]);
    if(impls.length!==1)throw SyntaxError("ambiguous trait bound");
    return impls[0];
  }
  private enumeration(item:Item){
    if(!item.generics.length){
      if(item.methods.length)return this.recursiveEnum(item);
      const def=this.defs.get(item.name)!,prefix=item.vis==="pub"?"export ":"";
      if(!def.variants.size)throw SyntaxError("uninhabited enum");
      if(unitEnum(def)){
        this.outputs.push(prefix+"enum "+item.name+" "+braces([...def.variants.keys()].map(n=>ident(n)+",")));
        return;
      }
      const cases:string[]=[];
      for(const [tag,variant] of def.variants){
        const named=variant.payload==="{";
        const fields=Array.from(variant.fields,([key,t])=>(named?ident(key)+": ":"")+this.type(t));
        const ty=!variant.payload?"true":named?"{ "+fields.join(", ")+" }":fields.length===1?fields[0]:"["+fields.join(", ")+"]";
        cases.push("{ "+ident(tag)+": "+ty+" }");
      }
      this.outputs.push(prefix+"type "+item.name+" = "+cases.join(" | ")+";");
      return;
    }
    const nullable=this.impls.some(impl=>impl.methods.some(m=>m.result[0]===item.name&&m.result.includes("Self")));
    if(nullable)this.nullable.add(item.name);
    const variants=parts(item.body).map(([name,group])=>group?"{"+ident(name)+": "+this.type(this.g.body(group))+"}":nullable?"null":"{"+ident(name)+": true}");
    this.outputs.push("type "+item.name+this.generics(item)+" = "+variants.join(" | ")+";");
  }
  private declareStatic(item:Item){
    const {result,name,mutable}=item,type=result[0];
    const shared=!!this.host&&scalarBorrow(result);
    const integer=scalarInteger(type);
    if(!shared&&(result.length!==1||!(this.records.has(type)||integer||type.startsWith("["))))
      throw SyntaxError("unsupported static type");
    if(this.globals.vars.has(name)||this.functions.has(name))throw SyntaxError("E0428 "+name);
    const storage=this.referenceCalls&&integer&&this.globals.cells.has(name)?name:undefined;
    const alias=storage?storage+".v":undefined;
    this.globals.vars.set(name,{type,mutable,global:true,alias,shared,storage});
  }
  private staticValue(s:Scope,type:Row,body:Row):string{
    if(type.length===1&&scalarInteger(type[0]))return integerInitializer(body,type[0]);
    if(this.host&&type[0]==="&"){
      const value=body.length===2&&body[0]==="unsafe"?this.g.body(body[1]):body;
      const target=s.vars.get(value[1]);
      if(value.length!==2||value[0]!=="&"||!target||target.type!==type.at(-1))
        throw SyntaxError("expected a reference to an initialized static");
      return this.expr(s,body);
    }
    const layout=this.defs.get(type[0])?.fields;
    if(!layout||body[0]!==type[0]||body.length!==2||!body[1].startsWith("{"))
      throw SyntaxError("expected a struct literal");
    const {fields,base}=recordInitializer(this.g.body(body[1]),layout.keys());
    if(base)throw SyntaxError("unverified static update");
    return "{"+fields.map(({key,value})=>{
      const init=this.staticValue(s,layout.get(key)!,value);
      return ident(key)+": "+(this.fieldCells.has(type[0]+"."+key)?cellValue(init):init);
    }).join(", ")+"}";
  }
  private staticDefinition(s:Scope,item:Item){
    const {name,body,result}=item;
    const local=this.globals.vars.get(name)!;
    let ty=this.type(result),value:string;
    if(local.type.startsWith("[")){
      const [element,sep,count,...tail]=this.g.body(local.type);
      if(!scalarInteger(element)||sep!==";"||tail.length||body.length!==1||!body[0].startsWith("["))
        throw SyntaxError("expected a fixed integer array");
      const entries=parts(this.g.body(body[0]));
      if(entries.length!==Number(count))throw SyntaxError("E0308 array length");
      value="["+entries.map(entry=>integerInitializer(entry,element)).join(", ")+"]";
    }else{
      value=this.staticValue(s,result,body);
      if(local.storage){
        ty=cellType(ty);
        value=cellValue(value);
      }
    }
    s.vars.set(name,local);
    return (item.mutable?"let ":"const ")+name+": "+ty+" = "+value+";";
  }
  run(source?:string){
    let firstFunction:number|undefined;
    const globals=this.items.filter(item=>item.kind==="static");
    if(this.referenceCalls&&globals.length)for(const item of [...globals,...this.functions.values()])
      this.findCells(this.globals,item.body);
    for(const item of globals)this.declareStatic(item);
    // Field storage is part of the record's type and of every constructor,
    // which can precede the borrowing function. Resolve those calls once
    // against the lexical bindings before emitting declarations in order.
    if(this.referenceCalls&&Array.from(this.g.nodes.values()).some(row=>
      row.some((t,i)=>t==="&"&&row[i+(row[i+1]==="mut"?3:2)]==="."))){
      for(const fn of this.functions.values())this.fn(fn);
    }
    const initialized=new Scope();
    for(const item of this.items){
      if(item.notes.length)this.outputs.push(item.notes.join("\n"));
      const start=this.outputs.length;
      if(item.kind==="fn"){
        firstFunction??=this.outputs.length;
        this.outputs.push(this.fn(item));
      }
      else if(item.kind==="static")this.outputs.push(this.staticDefinition(initialized,item));
      else if(item.kind==="struct")this.record(item);
      else if(item.kind==="enum")this.enumeration(item);
      else if(item.kind==="impl"&&this.records.get(item.name)?.kind!=="enum")this.outputs.push(this.implementation(item));
      else if(item.kind==="trait"){
        if(item.methods.some(m=>m.result[0]==="Self")){
          this.outputs.push((item.vis==="pub"?"export ":"")+"interface "+item.name+"<Self> "+braces(item.methods.map(m=>m.name+"(self: Self): Self")));
          continue;
        }
        const params=item.assoc.size?"<"+[...item.assoc.keys()].join(", ")+">":"";
        // Associated-type traits can clash with ambient JS declarations.
        this.outputs.push((params?"export ":"")+"interface "+item.name+params+" "+braces(item.methods.map(m=>this.fn(m,true,true))));
      }
      if(item.vis==="pub"&&this.outputs.length>start&&!this.outputs[start].startsWith("export "))
        this.outputs[start]="export "+this.outputs[start];
    }
    if(this.layouts.size)this.outputs.splice(firstFunction??0,0,this.memoryTable());
    const aliases=this.host?.imports(this.numbers)??Array.from(this.numbers,k=>"type "+k+" = number;").join("\n");
    const lines=[
      this.runtime.readers.size?argumentPrelude:"",
      this.stringAPI?strPrelude:"",
      this.printing?printPrelude:"",
      this.writing?writePrelude:"",
      this.layouts.size?memPrelude:"",
      ...this.outputs
    ];
    const start=this.entry?(this.host?.start()??"main();"):"";
    const code=[aliases,...lines,start].filter(Boolean).join("\n\n")+"\n";
    return this.host&&this.entry&&source?this.host.register(source,this.numbers,lines,code):code;
  }
}
