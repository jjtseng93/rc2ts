// Patterns share BodyReader's token offsets and path representation. A bare
// identifier is ambiguous until name resolution (e.g. None as a unit variant).
// Never classify it from its spelling or capitalization.
import {BodyReader,type Expr,type Path} from "./body-syntax";
import {close,parts,type Row} from "./item-syntax";
import {attributes} from "./record-index";
import {closers,groupEnd,identifierName,identifierToken} from "./rust-tokens";

type Span={at:number;end:number};
export type BindingPattern=Span&{
  kind:"binding";name:string;byRef:boolean;mutable:boolean;pinned?:boolean;sub?:Pattern;
};
export type PatternField={name:string;pattern:Pattern;shorthand:boolean;attrs:Row[]};
export type Pattern=BindingPattern|Span&(
  | {kind:"wild"} | {kind:"rest"} | {kind:"never"}
  | {kind:"path";path:Path}
  | {kind:"literal";token:string;negative:boolean}
  | {kind:"range";op:".."|"..="|"...";start?:Pattern;stop?:Pattern}
  | {kind:"ref";mutable:boolean;pinned?:boolean;lifetime?:string;inner:Pattern}
  | {kind:"group";inner:Pattern} | {kind:"box";inner:Pattern}
  | {kind:"tuple";items:Pattern[]} | {kind:"slice";items:Pattern[]}
  | {kind:"ctor";path:Path;items:Pattern[]}
  | {kind:"struct";path:Path;fields:PatternField[];rest:boolean}
  | {kind:"or";items:Pattern[];leading:boolean}
  | {kind:"macro";path:Path;delimiter:string;input:Row}
  | {kind:"const";input:Row}
  | {kind:"guard";inner:Pattern;guard:Expr}
);
export type PatternParameter={pattern:Pattern;annotation?:Row;attrs?:Row[]};

const reserved=new Set(("as async await break const continue dyn else enum extern false fn for if impl in let loop match "+
  "mod move mut pub ref return static struct trait true type unsafe use where while abstract become box do final macro "+
  "override priv typeof unsized virtual yield try _").split(" "));
const roots=new Set(["self","Self","super","crate"]);
const canonical=(name:string)=>identifierName(name).normalize("NFC");
const endOfPattern=(t:string|undefined)=>!t||[",",")","]","}","|","if",":"].includes(t);
const number=(t:string)=>/^\d/.test(t);
const literal=(t:string)=>number(t)||t==="true"||t==="false"||/^b?'[\s\S]+'$/.test(t)||/^[bc]?(?:r(#*))?"[\s\S]*"\1$/.test(t);
const bound=(p:Pattern)=>p.kind==="path"||p.kind==="const"||
  p.kind==="literal"&&(number(p.token)||/^b?'/.test(p.token));

class PatternReader{
  pos=0;
  constructor(readonly row:Row){
    // A malformed token tree in an opaque macro or type must not swallow
    // a following parameter or arm, even for mixed delimiter kinds.
    const stack:Row=[];
    for(const t of row){
      const close=closers.get(t);
      if(close)stack.push(close);
      else if((t===")"||t==="]"||t==="}")&&stack.pop()!==t)throw SyntaxError("mismatched pattern delimiter");
    }
    if(stack.length)throw SyntaxError("unclosed pattern delimiter");
  }
  private peek(n=0){return this.row[this.pos+n];}
  private fail(reason:string):never{
    throw SyntaxError(reason+" at "+this.pos+" near "+this.row.slice(this.pos,this.pos+7).join(" "));
  }
  private eat(t:string){if(this.peek()!==t)return false;this.pos++;return true;}
  private need(t:string){if(!this.eat(t))this.fail("expected "+t);}
  private ident(path=false){
    const t=this.peek();
    if(!identifierToken(t)||reserved.has(t)||!path&&roots.has(t))this.fail("expected pattern name");
    identifierName(t);
    this.pos++;
    return t;
  }
  private group(){
    const at=this.pos;
    this.pos=groupEnd(this.row,at);
    return this.row.slice(at+1,this.pos-1);
  }
  private angles(){
    const at=this.pos;
    this.pos=close(this.row,at)+1;
    const body=this.row.slice(at+1,this.pos-1);
    if(!body.length)this.fail("empty angle brackets");
    return body;
  }
  private path():Path{
    const segments:Row=[],args:Row[][]=[];
    let qualifier:Row|undefined;
    if(this.peek()==="<"){qualifier=this.angles();this.need("::");}
    else if(this.eat("::")){segments.push("");args.push([]);}
    do{
      segments.push(this.ident(true));
      const fish=this.peek()==="::"&&this.peek(1)==="<";
      if(fish)this.pos++;
      const params=fish?parts(this.angles()):[];
      if(params.some(p=>!p.length))this.fail("empty generic argument");
      args.push(params);
    }while(this.eat("::"));
    return qualifier?{segments,args,qualifier}:{segments,args};
  }
  private mode(){
    if(this.peek()==="pin"&&["mut","const"].includes(this.peek(1))){
      this.pos+=2;
      return {pinned:true,mutable:this.row[this.pos-1]==="mut"};
    }
    return {mutable:this.eat("mut")};
  }
  private binding(shorthand=false,allowRest=false):BindingPattern{
    const at=this.pos,byRef=this.eat("ref");
    const mode=byRef?this.mode():{mutable:this.eat("mut")};
    const name=this.ident();
    const sub=!shorthand&&this.eat("@")?this.single(allowRest?"bound":undefined):undefined;
    return {at,end:this.pos,kind:"binding",name,byRef,...mode,sub};
  }
  private record(at:number,path:Path):Pattern{
    const fields:PatternField[]=[],seen=new Set<string>();
    let rest=false;
    while(!this.eat("}")){
      if(this.eat("..")){rest=true;this.need("}");break;}
      const a=attributes(this.row,this.pos);this.pos=a.end;
      if(a.attrs.some(r=>!r.length))this.fail("empty field attribute");
      const shorthand=this.peek(1)!==":";
      let name:string,pattern:Pattern;
      if(shorthand){
        const b=this.binding(true);name=b.name;pattern=b;
      }else{
        name=/^(0|[1-9]\d*)$/.test(this.peek())?this.row[this.pos++]:this.ident();
        this.need(":");pattern=this.alternatives();
      }
      if(seen.has(canonical(name)))this.fail("duplicate field "+name);
      seen.add(canonical(name));
      fields.push({name,pattern,shorthand,attrs:a.attrs});
      if(!this.eat(",")){this.need("}");break;}
    }
    return {kind:"struct",at,end:this.pos,path,fields,rest};
  }
  private list(at:number,close:"]"|")",path?:Path):Pattern{
    const items:Pattern[]=[];
    let rest=false,trailing=false;
    while(!this.eat(close)){
      const item=this.alternatives(close==="]"?"slice":"tuple");
      if(item.kind==="rest"||item.kind==="binding"&&item.sub?.kind==="rest"){
        if(rest)this.fail("duplicate rest pattern");
        rest=true;
      }
      items.push(item);
      trailing=this.eat(",");
      if(!trailing){this.need(close);break;}
    }
    const end=this.pos;
    if(path)return {kind:"ctor",at,end,path,items};
    if(close===")"&&!rest&&items.length===1&&!trailing)return {kind:"group",at,end,inner:items[0]};
    return {kind:close==="]"?"slice":"tuple",at,end,items};
  }
  private endpoint():Pattern{
    const at=this.pos;
    if(this.eat("const")){
      if(this.peek()!=="{")this.fail("expected const block");
      return {kind:"const",at,input:this.group(),end:this.pos};
    }
    const negative=this.eat("-"),token=this.peek();
    if(negative&&!number(token))this.fail("expected numeric literal");
    if(literal(token)){
      this.pos++;return {kind:"literal",at,end:this.pos,token,negative};
    }
    const path=this.path();
    return {kind:"path",at,end:this.pos,path};
  }
  private single(context?:"slice"|"tuple"|"bound"):Pattern{
    const at=this.pos,token=this.peek();
    if(this.eat("_"))return {kind:"wild",at,end:this.pos};
    if(this.eat("!"))return {kind:"never",at,end:this.pos};
    if(this.eat("("))return this.list(at,")");
    if(this.eat("["))return this.list(at,"]");
    if(token==="&"||token==="&&"||token==="box"){
      this.pos++;
      const mode=token==="box"?undefined:this.mode();
      const inner=this.single();
      if(inner.kind==="range"&&inner.op!=="...")this.fail("ambiguous borrowed range");
      const end=this.pos;
      if(!mode)return {kind:"box",at,end,inner};
      const value:Pattern={kind:"ref",at,end,...mode,inner};
      return token==="&&"?{kind:"ref",at,end,mutable:false,inner:value}:value;
    }
    if(token==="ref"||token==="mut"||identifierToken(token)&&!roots.has(token)&&!reserved.has(token)&&
        !["::","(","{","!",".."].includes(this.peek(1)))return this.binding(false,context==="slice");
    const start=token===".."?undefined:this.endpoint();
    if(this.eat("..")){
      const op=this.eat("=")?"..=":this.eat(".")?"...":"..";
      if(!start&&op===".."&&endOfPattern(this.peek())){
        if(!context||!["]",")",","].includes(this.peek()))this.fail("rest outside list");
        return {kind:"rest",at,end:this.pos};
      }
      if(start&&!bound(start)||!start&&op==="...")this.fail("invalid lower range bound");
      const stop=op===".."&&endOfPattern(this.peek())?undefined:this.endpoint();
      if(stop&&!bound(stop))this.fail("invalid upper range bound");
      if(context==="slice"&&(!start||!stop))this.fail("ambiguous slice range");
      return {kind:"range",at,end:this.pos,op,start,stop};
    }
    if(!start)this.fail("expected pattern");
    if(start.kind!=="path")return start;
    const path=start.path;
    if(this.eat("("))return this.list(at,")",path);
    if(this.eat("{"))return this.record(at,path);
    if(this.eat("!")){
      if(path.qualifier||path.args.some(r=>r.length))this.fail("qualified pattern macro");
      const delimiter=this.peek(),input=this.group();
      return {kind:"macro",at,end:this.pos,path,delimiter,input};
    }
    return start;
  }
  alternatives(context?:"slice"|"tuple"):Pattern{
    const at=this.pos,leading=this.eat("|"),items=[this.single(context)];
    while(this.eat("|"))items.push(this.single());
    let pattern=items[0];
    if(leading||items.length>1){
      if(items.some(p=>p.kind==="rest"||p.kind==="binding"&&p.sub?.kind==="rest"))this.fail("rest in alternation");
      pattern={kind:"or",at,end:this.pos,items,leading};
    }
    if(context&&this.eat("if")){
      const r=new BodyReader(this.row);r.pos=this.pos;
      const guard=r.expr();this.pos=r.pos;
      pattern={kind:"guard",at,end:this.pos,inner:pattern,guard};
    }
    return pattern;
  }
  private receiver():Pattern|undefined{
    const at=this.pos,borrow=this.eat("&");
    let lifetime:string|undefined;
    if(borrow&&this.eat("'")){
      lifetime=this.peek();
      if(!identifierToken(lifetime))this.fail("expected receiver lifetime");
      this.pos++;
    }
    const mutable=this.eat("mut");
    if(this.peek()!=="self"||this.peek(1)==="::"){this.pos=at;return;}
    const inner:BindingPattern={kind:"binding",at:borrow?this.pos:at,end:this.pos+1,name:"self",byRef:false,mutable:!borrow&&mutable};
    this.pos++;
    return borrow?{kind:"ref",at,end:this.pos,mutable,lifetime,inner}:inner;
  }
  parameter():PatternParameter{
    const {attrs,end}=attributes(this.row);this.pos=end;
    if(attrs.some(a=>!a.length))this.fail("empty parameter attribute");
    const receiver=this.receiver(),pattern=receiver??this.single();
    let annotation:Row|undefined;
    if(this.eat(":")){
      if(receiver?.kind==="ref")this.fail("borrowed receiver cannot have an explicit type");
      const at=this.pos;
      while(this.pos<this.row.length){
        const t=this.peek();
        if([":",",",";","=","=>","|"].includes(t))this.fail("invalid type annotation");
        this.pos=t==="<"?close(this.row,this.pos)+1:closers.has(t)?groupEnd(this.row,this.pos):this.pos+1;
      }
      annotation=this.row.slice(at);
      if(!annotation.length||["&","*","::","->","'","+"].includes(annotation.at(-1)!))this.fail("incomplete type annotation");
    }
    this.finish();
    return attrs.length?{pattern,annotation,attrs}:{pattern,annotation};
  }
  finish(){if(this.pos!==this.row.length)this.fail("unexpected pattern token");}
}

export function readPattern(row:Row):Pattern{
  const reader=new PatternReader(row),p=reader.alternatives();
  reader.finish();return p;
}

// For each entry of Expr.closure.params or functionHeader.params. A type is
// kept in the original scope for the consumer's type resolver.
export function readPatternParameter(row:Row):PatternParameter{return new PatternReader(row).parameter();}

// Only a *bare* name can be a unit variant or a constant. Resolve before
// comparing the bindings of alternatives. Do not silently drop macro captures.
export function patternBindings(pattern:Pattern,isPath?:(name:string,p:BindingPattern)=>boolean){
  type Names=Map<string,BindingPattern>;
  function collect(p:Pattern,out:Names){
    switch(p.kind){
      case "binding":{
        const name=canonical(p.name);
        if(!p.sub&&!p.byRef&&!p.mutable&&isPath?.(name,p))break;
        if(out.has(name))throw SyntaxError("duplicate pattern binding "+name);
        out.set(name,p);
        if(p.sub)collect(p.sub,out);
        break;
      }
      case "or":{
        const first:Names=new Map();
        collect(p.items[0],first);
        for(const q of p.items.slice(1)){
          const other:Names=new Map();collect(q,other);
          if(first.size!==other.size)throw SyntaxError("inconsistent bindings in alternatives");
          for(const [name,x] of first){
            const y=other.get(name);
            if(!y||x.byRef!==y.byRef||x.mutable!==y.mutable||x.pinned!==y.pinned)
              throw SyntaxError("inconsistent pattern binding "+name);
          }
        }
        for(const [name,x] of first){
          if(out.has(name))throw SyntaxError("duplicate pattern binding "+name);
          out.set(name,x);
        }
        break;
      }
      case "ref":case "group":case "box":case "guard":collect(p.inner,out);break;
      case "tuple":case "slice":case "ctor":for(const q of p.items)collect(q,out);break;
      case "struct":for(const f of p.fields)collect(f.pattern,out);break;
      case "macro":throw SyntaxError("expand pattern macro "+p.path.segments.join("::"));
    }
  }
  const names:Names=new Map();collect(pattern,names);return names;
}
