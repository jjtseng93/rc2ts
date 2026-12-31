// Translate immutable scalar-backed records. A concrete value is only
// published if each accessor on the input surface has an executable body.
import {bind} from "./choice-head";
import {provider,type Provider} from "./receiver-provider";
import {metadataAttribute} from "./item-attributes";
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {typedIntegerText} from "./package-constants";
import {indent,stringToken} from "./record-code";
import {memberName,recordFields,typeName} from "./record-fields";
import {decl,formals,members,method,type Method} from "./receiver-types";
import {implementations,type Input} from "./receiver-inputs";
import {groupEnd} from "./rust";
import {attributes,type Declaration,type RecordScope} from "./record-index";

type Expression={code:string;type:string;positive?:boolean};
type Signature={params:string[];type:string;instance:boolean};
type Fn=Signature&{fn:Method;context?:Provider};
const value=(code:string,type:string):Expression=>({code,type});
const expectType=(item:Expression,type?:string)=>{
  if(type&&item.type!==type)throw SyntaxError("expected "+type+", got "+item.type);
  return item;
};
// Choose the rightmost operator at the lowest precedence, ignoring
// field initializers and call arguments. In Rust bitwise & binds above ==.
function operator(row:Row){
  let best=-1,level=Number.POSITIVE_INFINITY;
  for(let i=0;i<row.length;i++){
    if(row[i]==="("||row[i]==="{"){i=groupEnd(row,i)-1;continue;}
    const rank=row[i]==="=="?0:row[i]==="&"?1:row[i]==="<"&&row[i+1]==="<"?2:
      row[i]==="+"||row[i]==="-"?3:row[i]==="*"||row[i]==="/"?4:5;
    if(rank<5&&rank<=level){best=i;level=rank;}
  }
  return best;
}

class ScalarBody{
  locals=new Map<string,Expression>();
  inner=new Map<string,Signature>();
  constructor(readonly type:ScalarClass,readonly receiver:boolean){}
  use(id:string){return this.type.use(id);}
  context?:Provider;
  parameter?:string;
  format(token:string){
    const raw=stringToken(token);
    if(raw===undefined)throw SyntaxError("expected panic string");
    const escaped=raw.replaceAll("\\","\\\\").replaceAll("`","\\`").replaceAll("${","\\${")
      .replaceAll("\r","\\r").replaceAll("\n","\\n");
    if(!raw.includes("{")&&!raw.includes("}"))return JSON.stringify(raw);
    const parts:string[]=[];
    let at=0;
    for(const m of escaped.matchAll(/\{([\p{ID_Start}_][\p{ID_Continue}_]*)\}/gu)){
      const arg=this.locals.get(m[1]),head=escaped.slice(at,m.index);
      if(!arg||arg.type!=="u64"||/[{}]/.test(head))throw SyntaxError("unsupported panic capture");
      parts.push(head,"${"+arg.code+"}");
      at=m.index!+m[0].length;
    }
    if(/[{}]/.test(escaped.slice(at)))throw SyntaxError("unexpected format braces");
    return "`"+parts.join("")+escaped.slice(at)+"`";
  }
  invoke(sig:Signature|undefined,name:string,args:Row[]){
    if(!sig||args.length!==sig.params.length)throw SyntaxError("invalid scalar call "+name);
    return value(name+"("+args.map((arg,i)=>this.expr(arg,sig.params[i]==="TryInto<u64>"?"u64":sig.params[i]).code).join(", ")+")",sig.type);
  }
  expr(row:Row,expected?:string):Expression{
    const item=this.expression(row,expected);
    return expectType(item,expected);
  }
  expression(row:Row,expected?:string):Expression{
    const {name,field,width}=this.type;
    if(row[0]==="("&&groupEnd(row,0)===row.length){
      const inner=this.expr(row.slice(1,-1),expected);
      return value("("+inner.code+")",inner.type);
    }
    const op=operator(row);
    if(op>0){
      const token=row[op];
      if(token==="=="){
        const lhs=this.expr(row.slice(0,op),"u64"),rhs=this.expr(row.slice(op+1),"u64");
        return value("("+lhs.code+") === "+rhs.code,"bool");
      }
      if(expected!=="u64")throw SyntaxError("expected u64 math");
      const lhs=this.expr(row.slice(0,op),expected);
      if(token==="&"||token==="+"||token==="-"){
        const complement=token==="&"&&row[op+1]==="!";
        const rhs=this.expr(row.slice(op+1+Number(complement)),"u64");
        // The left operand is unsigned and bounded, so & ~mask only
        // preserves bits within u64 even though JS bigint is unbounded.
        if(complement&&row.length!==op+3)throw SyntaxError("unsupported compound complement");
        const expression=lhs.code+" "+token+" "+(complement?"~":"")+rhs.code;
        // The checked shift accessor returns at least one. In that
        // case subtracting one already lies in the unsigned range.
        const safe=token==="&"||token==="-"&&lhs.positive&&rhs.code==="1n";
        return value(safe?expression:this.use("u64")+".check("+expression+")",expected);
      }
      if(row[op]==="<"){
        const rhs=this.expr(row.slice(op+2),"u8");
        if(lhs.code!=="1n")throw SyntaxError("unsupported shift value");
        return value(this.use("u64")+".check(1n << BigInt("+rhs.code+"))",expected);
      }
      const right=row.slice(op+1);
      if(right.length!==1)throw SyntaxError("expected scalar literal");
      const factor=typedIntegerText(right[0],"u64");
      if(!factor||BigInt(factor.slice(0,-1).replaceAll("_",""))===0n)throw SyntaxError("expected positive scale");
      // The dividend of a generic conversion can be a value read
      // from a heterogeneous array. Keep it in the bigint domain.
      const operand=token==="/"?("BigInt("+lhs.code+")"):lhs.code;
      const expr=operand+" "+row[op]+" "+factor;
      return value(row[op]==="*"?this.use("u64")+".check("+expr+")":expr,expected);
    }
    let v:Expression,i=1;
    const k=row[0];
    if(k==="self"&&this.receiver)v=value("this",name);
    else if((k===name||k==="Self")&&row[1]==="{"){
      i=groupEnd(row,1);
      const fields=parts(row.slice(2,i-1),true);
      if(fields.length!==1||fields[0][0]!==field||fields[0][1]!==":")throw SyntaxError("missing scalar initializer");
      const init=this.expr(fields[0].slice(2),width);
      v=value("new "+name+"({ "+field+": "+init.code+" })",name);
    }else if((k===name||k==="Self")&&row[1]==="::"&&row[3]==="("){
      i=groupEnd(row,3);
      const fn=this.type.methods.get(row[2]);
      if(!fn||fn.instance)throw SyntaxError("invalid associated constructor");
      v=this.invoke(fn,name+"."+row[2],parts(row.slice(4,i-1),true));
    }else if(k==="panic"&&row[1]==="!"&&row.length===5&&row[2]==="("&&row[4]===")"&&
             this.type.info.b.owner.prelude("panic")){
      return value(this.use("panic")+"("+this.format(row[3])+")","never");
    }else if(row[1]==="("&&this.inner.has(k)){
      i=groupEnd(row,1);
      v=this.invoke(this.inner.get(k),k,parts(row.slice(2,i-1),true));
    }else if(this.locals.has(k))v=this.locals.get(k)!;
    else{
      const literal=expected&&row.length===1&&typedIntegerText(k,expected);
      if(!literal||!expected)throw SyntaxError("unsupported scalar expression "+row.slice(0,7).join(" "));
      return value(literal,expected);
    }
    while(i<row.length){
      if(row[i++]!==".")throw SyntaxError("expected scalar method");
      const method=row[i++];
      if(row[i]!=="("){
        if(method!==field||v.type!==name)throw SyntaxError("unknown scalar field "+method);
        v=value(v.code+"."+method,width);
        continue;
      }
      const end=groupEnd(row,i),args=parts(row.slice(i+1,end-1),true);
      i=end;
      if(this.type.peers.has(v.type)){
        const owner=this.type.peers.get(v.type)!;
        const f=owner.methods.get(method);
        if(!f?.instance)throw SyntaxError("unsupported scalar method "+method);
        v=this.invoke(f,v.code+"."+method,args);
        v.positive=f.type==="u64"&&f.fn.body?.join(" ")==="1 < < self . "+owner.field;
      }else if(this.context&&v.type===this.parameter&&method===this.context.get.name&&!args.length){
        v=value(v.code+"."+method+"()",this.context.record.name);
      }else if(this.context&&v.type===this.context.record.name){
        const fn=this.context.methods.get(method);
        if(!fn||args.length||fn.params.length)throw SyntaxError("invalid context method "+method);
        v=value(v.code+"."+method+"()",fn.result[0]);
      }else if(method==="try_into"&&!args.length){
        const target=v.type==="TryInto<u64>"?"u64":v.type==="u64"?"usize":undefined;
        if(!target||!this.type.info.b.owner.prelude("TryInto"))throw SyntaxError("unsupported checked conversion");
        v=value(this.use(target)+".try_into("+v.code+")","checked "+target);
      }else if(method==="ok"&&!args.length&&v.type==="checked u64"){
        v=value(v.code+".ok()","ok u64");
      }else if(method==="unwrap"&&!args.length&&["ok u64","checked usize"].includes(v.type)){
        v=value(v.code+".unwrap()",v.type.split(" ")[1]);
      }else if((method==="is_multiple_of"||method==="checked_mul"||method==="checked_add")&&args.length===1&&v.type==="u64"){
        const rhs=this.expr(args[0],"u64");
        v=value(this.use("u64")+"."+method+"("+v.code+", "+rhs.code+")",method==="is_multiple_of"?"bool":"Option<u64>");
      }else if(method==="then_some"&&v.type==="bool"&&args.length===1){
        const inner=this.expr(args[0],name);
        v=value(this.use("then_some")+"("+v.code+", "+inner.code+")","Option<"+name+">");
      }else if(method==="unwrap_or_else"&&args.length===1&&args[0][0]==="||"&&v.type.startsWith("Option<")){
        const fallback=this.expr(args[0].slice(1),"never");
        v=value(v.code+" ?? "+fallback.code,v.type.slice(7,-1));
      }else throw SyntaxError("unchecked scalar operation "+method);
    }
    return v;
  }
  checkedBlock(body:Row,lines:string[]){
    let i=0;
    while(body[i]==="let"){
      const name=typeName(body[i+1]),end=body.indexOf(";",i);
      if(this.locals.has(name)||end<i||body[i+2]!=="="||
         [this.type.name,"u64","usize","BigInt","panic"].includes(name))throw SyntaxError("invalid checked binding");
      const checked=body[end-1]==="?",expr=this.expr(body.slice(i+3,end-Number(checked)));
      if(checked&&expr.type!=="Option<u64>")throw SyntaxError("unexpected optional operand");
      lines.push("let "+name+" = "+expr.code+";");
      if(checked)lines.push("if ("+name+" === null) return null;");
      this.locals.set(name,value(name,checked?"u64":expr.type));
      i=end+1;
    }
    const then=body.indexOf("{",i+1),op=body.indexOf("<",i+1);
    if(body[i]!=="if"||op<i||then<=op)throw SyntaxError("expected a scalar bound");
    const end=groupEnd(body,then);
    if(body[end]!=="else"||body.slice(end+1).join(" ")!=="{ None }"||body[then+1]!=="Some"||body[then+2]!=="("||
       groupEnd(body,then+2)!==end-1||!this.type.info.b.owner.prelude("Some")||!this.type.info.b.owner.prelude("None"))
      throw SyntaxError("expected optional branches");
    const a=this.expr(body.slice(i+1,op),"u64"),b=this.expr(body.slice(op+1,then),"u64");
    const some=this.expr(body.slice(then+3,end-2),this.type.name);
    lines.push("if ("+a.code+" < "+b.code+") { return "+some.code+"; } else { return null; }");
  }
  code(sig:Fn){
    const {fn}=sig,body=fn.body!,head:string[]=[],lines:string[]=[];
    for(const [i,p] of fn.params.entries()){
      const key=typeName(p.name),type=sig.params[i];
      const id=body[0]==="let"&&body[1]===key?"$"+key:key;
      if(this.locals.has(key)||["BigInt","u64","usize","panic","then_some",this.type.name].includes(key))
        throw SyntaxError("shadowed constructor parameter "+key);
      this.locals.set(key,value(id,type));
      head.push(id+": "+type);
    }
    if(sig.context){
      this.context=sig.context;
      this.parameter=typeName(fn.generics[0][0]);
      this.checkedBlock(body,lines);
      const bound=this.parameter+" extends "+sig.context.trait.name;
      return "public "+fn.name+"<"+bound+">("+head.join(", ")+"): "+sig.type+" {\n"+lines.map(indent).join("\n")+"\n}";
    }
    let start=0;
    if(body[start]==="let"){
      const end=body.indexOf(";"),eq=body.indexOf("=");
      const local=typeName(body[1]);
      if(eq===4&&(body[2]!==":"||body[3]!=="u64")||![2,4].includes(eq)||end<eq||
         ["BigInt","u64","usize","panic","then_some",this.type.name].includes(local))
        throw SyntaxError("unsupported scalar binding");
      const next=this.expr(body.slice(eq+1,end),"u64");
      lines.push("let "+local+(eq===4?": u64":"")+" = "+next.code+";");
      this.locals.set(local,value(local,"u64"));
      start=end+1;
    }
    const attrs=attributes(body,start);
    if(attrs.attrs.length&&body[attrs.end]!=="fn")throw SyntaxError("unsupported tail attribute");
    if(body[attrs.end]==="fn"){
      const h=functionHeader(body,attrs.end),p=h&&parameter(h.params[0]??[]);
      if(!h||!p||h.params.length!==1||p.mutable||p.type.join("")!=="u64"||h.result.join("")!=="!"||
         h.generics.length||h.predicates.length||!attrs.attrs.every(a=>metadataAttribute(a)))
        throw SyntaxError("unsupported nested scalar function");
      const end=groupEnd(body,h.body);
      const sub=new ScalarBody(this.type,false),arg=typeName(p.name),key=typeName(h.name);
      if(arg==="panic"||["panic","u64","usize","BigInt","then_some",this.type.name].includes(key)||
          this.locals.has(key))throw SyntaxError("shadowed scalar helper");
      sub.locals.set(arg,value(arg,"u64"));
      const result=sub.expr(body.slice(h.body+1,end-1),"never");
      lines.push("function "+key+"("+arg+": u64): never {\n    return "+result.code+";\n}");
      this.inner.set(key,{params:["u64"],type:"never",instance:false});
      start=end;
    }
    const tail=this.expr(body.slice(start),sig.type);
    lines.push("return "+tail.code+";");
    return (sig.instance?"public ":"public static ")+fn.name+"("+head.join(", ")+"): "+sig.type+" {\n"+
      lines.map(indent).join("\n")+"\n}";
  }
}

class ScalarClass{
  name:string;
  methods=new Map<string,Fn>();
  imports=new Set<string>();
  providers=new Map<string,Provider>();
  constructor(readonly info:Input,readonly field:string,readonly width:string,readonly peers:Map<string,ScalarClass>){
    this.name=info.b.name;
  }
  use(name:string){this.imports.add(name);return name;}
  // A table may evaluate these Copy constants at module initialisation.
  // Prove that conversion, division and the optional unwrap cannot fail
  // for this exact literal. Any other body stays out of the table.
  totalConstructor(name:string,arg:bigint){
    const fn=this.methods.get(name)?.fn,body=fn?.body;
    if(!body||!fn||this.width!=="u64"||fn.params.length!==1||arg<0n||arg>0xffff_ffff_ffff_ffffn)return false;
    const p=fn.params[0].name,local=body[1],site=body.indexOf("Self"),key=body[site+2];
    // A direct checked conversion is total on this exact in-range literal.
    if(bind(body,"let @value:u64=@input.try_into().ok().unwrap();@owner{@field:@value}",
      {input:[p],owner:[this.name],field:[this.field]}))return true;
    const checked=this.methods.get(key),check=checked?.fn.body;
    if(!checked||!check||checked.instance||checked.params.length!==1||checked.params[0]!=="u64"||
       checked.type!=="Option<"+this.name+">"||site<0)return false;
    const prefix="let"+local+"="+p+".try_into().ok().unwrap();Self::"+key+"("+local+").unwrap_or_else(||panic!(";
    if(body.slice(0,-3).join("")!==prefix||!stringToken(body.at(-3)!)||body.slice(-2).join("")!=="))")return false;
    const value=checked.fn.params[0].name,divisor=check[4];
    if(check.join("")!==value+".is_multiple_of("+divisor+").then_some("+this.name+"{"+this.field+":"+value+"/"+divisor+"})")return false;
    const factor=typedIntegerText(divisor,"u64");
    if(!factor)return false;
    const scale=BigInt(factor.slice(0,-1).replaceAll("_",""));
    return scale>0n&&arg%scale===0n;
  }
  signature(fn:Method):Fn|undefined{
    const result=fn.result.join(""),type=result==="Self"?this.name:result==="Option<Self>"?"Option<"+this.name+">":result;
    const params=fn.params.map(p=>p.type.join(""));
    if(fn.predicates.length||!fn.body)return;
    if(memberName(fn.name)!==fn.name||["constructor","prototype","name","length"].includes(fn.name))
      throw SyntaxError("unsupported scalar member "+fn.name);
    if(fn.generics.length){
      const g=fn.generics[0];
      if(fn.generics.length!==1||g.length!==3||g[1]!==":"||fn.receiver!=="value"||params.length!==2||
         params[1]!=="&"+g[0]||![this.name,"u64"].includes(params[0])||type!=="Option<"+this.name+">")return;
      if(fn.decl.attrs.some(a=>!metadataAttribute(a))||!this.info.b.owner.prelude("Option")||
         this.peers.has(g[0])||["u64","Option",g[2]].includes(g[0]))throw SyntaxError("unsupported bounded scalar method");
      const context=this.providers.get(g[2])??provider(this.info.b.owner,g[2],this.peers);
      this.providers.set(g[2],context);
      params[1]=typeName(g[0]);
      this.use("Option");
      return {fn,params,type,instance:true,context};
    }
    if(fn.receiver==="value"&&!params.length&&["usize","u64"].includes(type))this.use(type);
    else if(fn.receiver==="value"&&params.length===1&&params[0]!==this.name&&this.peers.has(params[0])&&
            (type===this.name||type==="bool")&&fn.body[0]==="let"){
      if(type==="bool"){
        if(!this.info.b.owner.primitive(type))throw SyntaxError("shadowed boolean type");
        this.use(type);
      }
    }else if(!fn.receiver&&params.length===1&&params[0]==="implTryInto<u64>"&&type===this.name){
      if(!this.info.b.owner.prelude("TryInto"))throw SyntaxError("unresolved TryInto");
      params[0]=this.use("TryInto")+"<u64>";
    }else if(!fn.receiver&&params.length===1&&params[0]==="u64"&&type==="Option<"+this.name+">"){
      if(!this.info.b.owner.prelude("Option"))throw SyntaxError("unresolved Option");
      this.use("Option");
    }else return;
    if(fn.decl.attrs.some(a=>!metadataAttribute(a)))throw SyntaxError("unsupported scalar attribute");
    return {fn,params,type,instance:!!fn.receiver};
  }
  // A checked u64 bit count can also control a 128-bit narrowing
  // operation. Preserve the zero-size fast path before shifting.
  narrowing(d:Declaration){
    if(d.attrs.some(a=>!metadataAttribute(a))||this.width!=="u64")return;
    const owner=this.info.b.owner;
    const q=bind(d.row.slice(d.start),"fn @method(self,@value:u128)->@target{let @size=self.@bits();if @size==0{return 0;}let @shift=128-@size;@@@expr}")
      ??bind(d.row.slice(d.start),"fn @method(&self)->u128{u128::MAX>>(128-self.@bits())}");
    if(!q||!owner.primitive("u128"))return;
    const getter=memberName(q.bits[0]),bits=this.methods.get(getter);
    if(!bits?.instance||bits.params.length||bits.type!=="u64")return;
    const key=memberName(q.method[0]);
    if(!q.expr)return "public "+key+"(): "+this.use("u128")+" { return u128.MAX >> u128.shift(128n - this."+getter+"()); }";
    const type=q.target[0],signed=type==="i128";
    if(!["u128","i128"].includes(type)||!owner.primitive(type))return;
    if(!bind(q.expr,signed?"((@value<<@shift) as i128)>>@shift":"(@value<<@shift)>>@shift",q))return;
    const [value,size,shift]=[q.value,q.size,q.shift].map(t=>memberName(t[0]));
    if(new Set([value,size,shift,"this","u128","i128","BigInt"]).size!==7)return;
    return "public "+key+"("+value+": "+this.use("u128")+"): "+this.use(type)+" {\n"+
      "    let "+size+" = this."+getter+"();\n"+
      "    if ("+size+" === 0n) { return 0n; }\n"+
      "    let "+shift+" = u128.shift(128n - "+size+");\n"+
      "    return BigInt.as"+(signed?"Int":"Uint")+"N(128, "+value+" << "+shift+") >> "+shift+";\n}";
  }
  constant(d:Declaration){
    const r=d.row.slice(d.start);
    if(r[0]!=="const"||r[2]!==":"||![this.name,"Self"].includes(r[3])||r[4]!=="="||r.at(-1)!==";")return;
    if(d.attrs.some(a=>!metadataAttribute(a))||["constructor","prototype","name","length"].includes(r[1]))
      throw SyntaxError("unsupported scalar constant");
    const init=new ScalarBody(this,false).expr(r.slice(5,-1),this.name);
    return "static get "+memberName(r[1])+"(): "+this.name+" { return "+init.code+"; }";
  }
  items:{d:Declaration;code?:string;sig?:Fn;name?:string}[]=[];
  collect(){
    const {b,ops}=this.info,items=this.items;
    this.use(this.width);
    for(const {row,open,trait} of implementations(b)){
      if(trait.length)continue;
      for(const d of members(row,open)){
        if(d.vis!=="pub")continue;
        const code=this.constant(d)??this.narrowing(d);
        if(code){items.push({code,d});continue;}
        if(d.row[d.start+Number(d.row[d.start]==="const")]!=="fn")continue;
        const h=functionHeader(d.row,d.start+Number(d.row[d.start]==="const"));
        if(!h)continue;
        if(h.result[0]==="Result"){items.push({name:h.name,d});continue;}
        if(!ops.has(h.name)&&!h.params.some(p=>p.includes("TryInto")||p.includes("u64")||p.some(t=>this.peers.has(t))))continue;
        const fn=method(d),sig=fn&&this.signature(fn);
        if(!sig)continue;
        if(this.methods.has(sig.fn.name))throw SyntaxError("duplicate scalar method "+sig.fn.name);
        this.methods.set(sig.fn.name,sig);
        items.push({d,sig});
      }
    }
    if(!ops.size||[...ops.keys()].some(key=>!this.methods.get(key)?.instance))
      throw SyntaxError("incomplete scalar receiver "+this.name);
  }
  emit(extra?:Map<string,{source:string;ts:string}>,ordered=false){
    const {b}=this.info;
    const items=this.items.filter(i=>!i.name||extra?.has(i.name));
    if(items.filter(i=>i.name).length!==(extra?.size??0))throw SyntaxError("missing checked constructor");
    const field=this.field,type=field+": "+this.width;
    if(ordered&&[field,...this.methods.keys()].some(k=>["value","min","max"].includes(k)))
      throw SyntaxError("conflicting derived ordering member");
    const base=ordered?" extends "+this.use("Ord")+"<"+this.width+">":"";
    const property=ordered?"private get "+field+"(): "+this.width+" { return this.value; }":"private readonly "+type+";";
    const init=ordered?"super("+field+");":"this."+field+" = "+field+";";
    const lines=["export class "+this.name+base+" {","    "+property,
      "    private constructor({ "+field+" }: { "+type+" }) { "+init+" }"];
    for(const {code,sig,name} of items)lines.push(indent(name?extra!.get(name)!.ts:code??new ScalarBody(this,!!sig?.instance).code(sig!)));
    lines.push("}");
    const rs=decl(b).row.join(" ")+" impl "+b.name+" { "+items.map(i=>i.d.row.join(" ")).join(" ")+" }";
    return {rs,ts:lines.join("\n"),imports:this.imports,methods:this.methods};
  }
}

function scalarClass(info:Input,peers:Map<string,ScalarClass>){
  if(info.params.length||info.inherited||info.base)return;
  const {b}=info,{row}=decl(b),{end}=formals(b);
  const fields=recordFields(row.slice(end+1,-1));
  const attrs=decl(b).attrs;
  if(fields.size!==1||!b.owner.primitive("u64")||!b.owner.primitive("usize")||
     attrs.some(a=>!metadataAttribute(a)&&(a[0]!=="derive"||a[1]!=="("||a.at(-1)!==")"))||
     !attrs.some(a=>a[0]==="derive"&&a[1]==="("&&a.at(-1)===")"&&
       parts(a.slice(2,-1)).some(r=>r.length===1&&r[0]==="Copy")))return;
  const f=[...fields.values()][0];
  if(f.vis||f.initial||f.type.length!==1||!["u8","u64"].includes(f.type[0])||!b.owner.primitive(f.type[0]))return;
  return new ScalarClass(info,f.name,f.type[0],peers);
}

export function scalarClasses(inputs:Iterable<Input>){
  const groups=new Map<RecordScope,Map<string,ScalarClass>>();
  for(const input of inputs){
    const {owner,name}=input.b,peers=groups.get(owner)??new Map<string,ScalarClass>();
    const cls=scalarClass(input,peers);
    if(cls){
      peers.set(name,cls);
      groups.set(owner,peers);
    }
  }
  for(const group of groups.values())for(const cls of group.values())cls.collect();
  return groups;
}
