// Parse a function body without throwing away places, type arguments or
// pattern tokens. Semantic consumers must opt in to every node they emit.
// Token indices refer to the original row (without trivia).
import {close,parts,type Row} from "./item-syntax";
import {attributes} from "./record-index";
import {groupEnd,identifierToken,itemEnd} from "./rust";

export type Expr=Node & {at:number;end:number};
export type Path={segments:Row;args:Row[][];qualifier?:Row};
export type RecordField={name:string;value?:Expr;attrs:Row[]};
export type Arm={pattern:Row;guard?:Expr;body:Expr;attrs:Row[]};
export type Statement={at:number;end:number;attrs:Row[]} & (
  | {kind:"item";row:Row}
  | {kind:"let";pattern:Row;annotation?:Row;value?:Expr;otherwise?:Expr}
  | {kind:"expr";value:Expr;semi:boolean}
);
export type Node=
  | {kind:"path";path:Path}
  | {kind:"literal";token:string}
  | {kind:"group";inner:Expr}
  | {kind:"tuple"|"array";items:Expr[];count?:Expr}
  | {kind:"struct";path:Path;fields:RecordField[];base?:Expr;defaults:boolean}
  | {kind:"call";callee:Expr;args:Expr[]}
  | {kind:"field";base:Expr;key:string;types:Row[]}
  | {kind:"index";base:Expr;index:Expr}
  | {kind:"macro";path:Path;delimiter:string;input:Row}
  | {kind:"closure";move:boolean;params:Row[];result?:Row;body:Expr}
  | {kind:"unary";op:string;value:Expr}
  | {kind:"try";value:Expr}
  | {kind:"cast";value:Expr;target:Row}
  | {kind:"binary";op:string;lhs:Expr;rhs:Expr}
  | {kind:"range";op:string;start?:Expr;stop?:Expr}
  | {kind:"jump";op:string;label?:string;value?:Expr}
  | {kind:"bind";pattern:Row;value:Expr}
  | {kind:"if";test:Expr;yes:Expr;no?:Expr}
  | {kind:"match";value:Expr;arms:Arm[]}
  | {kind:"block";statements:Statement[];modifier?:string;label?:string}
  | {kind:"loop";op:string;label?:string;pattern?:Row;input?:Expr;body:Expr}
  | {kind:"attributed";attrs:Row[];value:Expr};

const priorities=new Map<string,number>();
[
  "= += -= *= /= %= &= |= ^= <<= >>=",
  ".. ..=","||","&&","== != < > <= >=","|","^","&","<< >>","+ -","* / %","as"
].forEach((ops,i)=>{for(const key of ops.split(" "))priorities.set(key,i+1);});
const open=(x:string)=>x==="["||x==="{"||x==="(";
const terminator=(x:string|undefined)=>!x||[",",";",")","]","}","=>"].includes(x);
export function braced(v:Expr):boolean{
  return v.kind==="block"||v.kind==="if"||v.kind==="match"||v.kind==="loop"||
    v.kind==="macro"&&v.delimiter==="{"||v.kind==="attributed"&&braced(v.value);
}

export class BodyReader{
  pos=0;
  constructor(readonly tokens:Row){}
  private peek(n=0){return this.tokens[this.pos+n];}
  private fail(message:string):never{
    throw SyntaxError(message+" at "+this.pos+" near "+this.tokens.slice(this.pos,this.pos+7).join(" "));
  }
  private get(){
    if(!this.peek())this.fail("unexpected end");
    return this.tokens[this.pos++];
  }
  private ident(){
    if(!identifierToken(this.peek()))this.fail("expected identifier");
    return this.get();
  }
  private eat(t:string){
    if(this.peek()!==t)return false;
    this.pos++;return true;
  }
  private need(t:string){if(!this.eat(t))this.fail("expected "+t);}
  private attrs(){
    const {attrs,end}=attributes(this.tokens,this.pos);
    this.pos=end;return attrs;
  }
  private group(){
    const i=this.pos;
    this.pos=groupEnd(this.tokens,i);
    return this.tokens.slice(i+1,this.pos-1);
  }
  private scan(until:string[],angles=false){
    const i=this.pos;
    while(this.peek()&&!until.includes(this.peek())){
      if(open(this.peek()))this.pos=groupEnd(this.tokens,this.pos);
      else if(this.peek()==="<"&&(angles||this.tokens[this.pos-1]==="::"))this.pos=close(this.tokens,this.pos)+1;
      else if(terminator(this.peek())&&this.peek()!==",")this.fail("unfinished pattern or type");
      else this.pos++;
    }
    if(this.pos===i)this.fail("expected pattern or type");
    return this.tokens.slice(i,this.pos);
  }
  private typeArgs(){
    if(this.peek()!=="<")return [];
    const start=this.pos;
    this.pos=close(this.tokens,this.pos)+1;
    const args=parts(this.tokens.slice(start+1,this.pos-1));
    if(!args.length||args.some(a=>!a.length))this.fail("empty generic argument");
    return args;
  }
  private path(asType=false):Path{
    const segments:Row=[],args:Row[][]=[];
    let qualifier:Row|undefined;
    if(this.peek()==="<"){
      const from=this.pos;
      this.pos=close(this.tokens,this.pos)+1;
      qualifier=this.tokens.slice(from+1,this.pos-1);
      this.need("::");
    }else if(this.eat("::")){segments.push("");args.push([]);}
    do{
      segments.push(this.ident());
      const fish=this.peek()==="::"&&this.peek(1)==="<";
      if(fish)this.pos++;
      args.push(fish||asType?this.typeArgs():[]);
    }while(this.eat("::"));
    return {segments,args,qualifier};
  }
  private cast(){
    const at=this.pos;
    while(this.peek()==="*"||this.peek()==="&"){
      if(this.get()==="*"){if(!this.eat("const"))this.need("mut");}
      else{if(this.eat("'"))this.ident();this.eat("mut");}
    }
    if(this.eat("dyn"))this.path(true);
    else if(this.peek()==="("||this.peek()==="[")this.group();
    else this.path(true);
    return this.tokens.slice(at,this.pos);
  }
  private op(){
    let op=this.peek(),n=1;
    for(;n<3&&this.peek(n)&&priorities.has(op+this.peek(n));n++)op+=this.peek(n);
    return {op,n,prec:priorities.get(op)??0};
  }
  private block(modifier?:string,label?:string):Expr{
    const at=this.pos;
    this.need("{");const statements=this.statements();this.need("}");
    return {at,end:this.pos,kind:"block",statements,modifier,label};
  }
  private list(end:string){
    const items:Expr[]=[];
    while(!this.eat(end)){
      items.push(this.expr());
      if(!this.eat(",")){this.need(end);break;}
    }
    return items;
  }
  private control(op:string,label?:string):Node{
    if(op==="if"){
      const test=this.expr(1,true);
      const yes=this.block(),no=this.eat("else")?this.peek()==="if"?this.expr(1,false,true):this.block():undefined;
      return {kind:"if",test,yes,no};
    }
    if(op==="match"){
      const value=this.expr(1,true),arms:Arm[]=[];
      this.need("{");
      while(!this.eat("}")){
        const attrs=this.attrs(),pattern=this.scan(["if","=>"]);
        const guard=this.eat("if")?this.expr():undefined;
        this.need("=>");const body=this.expr(1,false,true);
        arms.push({pattern,guard,body,attrs});
        if(!this.eat(",")&&this.peek()!=="}"&&!braced(body))this.fail("missing arm comma");
      }
      return {kind:"match",value,arms};
    }
    if(!["for","loop","while"].includes(op))this.fail("invalid loop");
    const pattern=op==="for"?this.scan(["in"]):undefined;
    if(pattern)this.need("in");
    const input=op==="loop"?undefined:this.expr(1,true);
    return {kind:"loop",op,pattern,input,label,body:this.block()};
  }
  private prefix(noStruct:boolean):Node{
    const token=this.peek();
    if(token==="#"){
      const attrs=this.attrs();
      if(!attrs.length)this.fail("unexpected #");
      return {kind:"attributed",attrs,value:this.expr(13,noStruct)};
    }
    if(token==="{"||(["unsafe","const","try","async"].includes(token)&&this.peek(1)==="{")){
      return this.block(token==="{"?undefined:this.get());
    }
    if(this.eat("'")){
      const label=this.ident();this.need(":");
      return this.peek()==="{"?this.block(undefined,label):this.control(this.get(),label);
    }
    if(["for","while","loop","if","match"].includes(token))return this.control(this.get());
    if(this.eat("let")){
      const pattern=this.scan(["="]);this.need("=");
      return {kind:"bind",pattern,value:this.expr(5,noStruct)};
    }
    if(["break","return","continue","yield","become"].includes(token)){
      const op=this.get(),label=(op==="break"||op==="continue")&&this.eat("'")?this.ident():undefined;
      const value=op==="continue"||terminator(this.peek())||noStruct&&this.peek()==="{"?undefined:this.expr(1,noStruct);
      return {kind:"jump",op,label,value};
    }
    if(token==="|"||token==="||"||token==="move"){
      const move=this.eat("move"),params:Row[]=[];
      if(!this.eat("||")){
        this.need("|");
        while(!this.eat("|")){
          params.push(this.scan([",","|"],true));
          if(!this.eat(",")){this.need("|");break;}
        }
      }
      const result=this.eat("->")?this.scan(["{"],true):undefined;
      return {kind:"closure",move,params,result,body:result?this.block():this.expr(1,noStruct)};
    }
    if(["!","-","*","&","&&"].includes(token)){
      let op=this.get();
      if(op==="&"||op==="&&"){
        if(this.eat("raw")){op+=" raw "+(this.eat("mut")?"mut":(this.need("const"),"const"));}
        else if(this.eat("mut"))op+=" mut";
      }
      return {kind:"unary",op,value:this.expr(13,noStruct)};
    }
    if(this.eat("..")){
      const op=this.eat("=")?"..=":"..";
      const stop=terminator(this.peek())||noStruct&&this.peek()==="{"?undefined:this.expr(3,noStruct);
      if(!stop&&op==="..=")this.fail("missing range end");
      return {kind:"range",op,stop};
    }
    if(this.eat("(")){
      if(this.eat(")"))return {kind:"tuple",items:[]};
      const inner=this.expr();
      if(this.eat(")"))return {kind:"group",inner};
      this.need(",");return {kind:"tuple",items:[inner,...this.list(")")]};
    }
    if(this.eat("[")){
      if(this.eat("]"))return {kind:"array",items:[]};
      const first=this.expr();
      if(this.eat(";")){
        const count=this.expr();this.need("]");
        return {kind:"array",items:[first],count};
      }
      if(this.eat("]"))return {kind:"array",items:[first]};
      this.need(",");return {kind:"array",items:[first,...this.list("]")]};
    }
    if(token==="true"||token==="false"||/^(?:\d|b?'|(?:b|c)?(?:r#*)?")/.test(token))return {kind:"literal",token:this.get()};
    const path=this.path();
    if(this.eat("!")){
      const delimiter=this.peek(),input=this.group();
      return {kind:"macro",path,delimiter,input};
    }
    if(!noStruct&&this.eat("{")){
      const fields:RecordField[]=[];
      let base:Expr|undefined,defaults=false;
      while(!this.eat("}")){
        if(this.eat("..")){
          if(this.peek()!=="}")base=this.expr();
          else defaults=true;
          this.need("}");break;
        }
        const attrs=this.attrs(),name=this.get(),value=this.eat(":")?this.expr():undefined;
        fields.push({attrs,name,value});
        if(!this.eat(",")){this.need("}");break;}
      }
      return {kind:"struct",path,fields,base,defaults};
    }
    return {kind:"path",path};
  }
  expr(min=1,noStruct=false,statement=false):Expr{
    const at=this.pos;
    let current:Expr={...this.prefix(noStruct),at,end:this.pos};
    for(;;){
      let next:Node;
      if(this.eat(".")){
        const key=this.get(),types=this.eat("::")?this.typeArgs():[];
        next={kind:"field",base:current,key,types};
      }else if(this.eat("?"))next={kind:"try",value:current};
      else if(statement&&braced(current))break;
      else if(this.eat("("))next={kind:"call",callee:current,args:this.list(")")};
      else if(this.eat("[")){
        const index=this.expr();this.need("]");next={kind:"index",base:current,index};
      }else{
        const {op,prec,n}=this.op();
        if(prec<min)break;
        this.pos+=n;
        if(op==="as")next={kind:"cast",value:current,target:this.cast()};
        else if(prec===2){
          const stop=terminator(this.peek())||noStruct&&this.peek()==="{"?undefined:this.expr(3,noStruct);
          if(!stop&&op==="..=")this.fail("missing range end");
          next={kind:"range",op,start:current,stop};
        }else next={kind:"binary",op,lhs:current,rhs:this.expr(prec===1?1:prec+1,noStruct)};
      }
      current={...next,at,end:this.pos};
    }
    return current;
  }
  statements():Statement[]{
    const out:Statement[]=[];
    while(this.pos<this.tokens.length&&this.peek()!=="}"){
      if(this.eat(";"))continue;
      const at=this.pos,attrs=this.attrs(),key=this.peek();
      if(this.eat("let")){
        const pattern=this.scan([":","=",";"]);
        const annotation=this.eat(":")?this.scan(["=",";"],true):undefined;
        const value=this.eat("=")?this.expr():undefined;
        const otherwise=value&&this.eat("else")?this.block():undefined;
        this.need(";");
        out.push({kind:"let",attrs,at,end:this.pos,pattern,annotation,value,otherwise});
      }else if(["use","fn","impl","struct","type","enum","trait","static","macro_rules","macro","mod"].includes(key)||
        key==="const"&&this.peek(1)!=="{"||key==="unsafe"&&this.peek(1)==="fn"){
        const end=itemEnd(this.tokens,this.pos);
        if(end<=this.pos)this.fail("empty local item");
        out.push({kind:"item",at,end,attrs,row:this.tokens.slice(this.pos,end)});
        this.pos=end;
      }else{
        const value=this.expr(1,false,true),semi=this.eat(";");
        if(!semi&&!braced(value)&&this.peek()&&this.peek()!=="}")this.fail("missing semicolon");
        out.push({kind:"expr",attrs,at,end:this.pos,value,semi});
      }
    }
    return out;
  }
  read(){
    const result=this.statements();
    if(this.peek())this.fail("unexpected closing delimiter");
    return result;
  }
}
