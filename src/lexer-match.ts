// Short-circuiting searches over typed tuples. Keep span arithmetic in
// UTF-8 bytes, even when a pair of delimiters encloses non-BMP scalars.
import {literal} from "./byte-scans";
import {parts,type Row} from "./item-syntax";
import type {Schema} from "./lexer-rows";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {recordInitializer} from "./record-syntax";
import {need} from "./traversal-model";

const reserved=new Set(["kw","TokenPair","Span","Pos","BytePos","Buffer","Chars","IdentKind","token"]);
type Value={code:string;type:string};
type Names=Map<string,Value>;
function bind(names:Names,id:string,type:string){
  const code=(reserved.has(id)?"$":"")+typeName(id);
  need(!names.has(id),"duplicate binding "+id);
  names.set(id,{code,type});
  return code;
}
function read(names:Names,id:string,...types:string[]){
  const value=names.get(id);
  need(value&&types.includes(value.type),"unknown or mistyped variable "+id);
  return value.code;
}
function format(r:Row,names:Names){
  need(r.length===5&&r.slice(0,3).join("")==="format!("&&r[4]===")","expected format invocation");
  const s=stringToken(r[3]),m=s&&/^([^{}]*)\{([^{}]+)\}([^{}]*)$/su.exec(s);
  need(m,"expected one display capture");
  return [JSON.stringify(m[1]),read(names,m[2],"char","str"),JSON.stringify(m[3])].join(" + ");
}

export function peek(params:Row,body:Row){
  const [input,from,to]=params;
  const a=shape(body,`let mut @chars=@input.chars();
    let @first=@chars.next()?;
    if @first!=@from{return None;}
    let @last=@chars.as_str().find(@to)?;
    Some(&@chars.as_str()[..@last])`,{input,from,to});
  need(a,"unsupported delimited substring");
  const {chars,first,last}=a;
  const all=[...params,chars,first,last].map(typeName);
  need(new Set(all).size===all.length&&!all.some(x=>reserved.has(x)),"conflicting substring locals");
  // The find result goes straight to a prefix slice on exactly the
  // searched string. Both JS operations use the same UTF-16 offsets.
  return [
    "const "+chars+" = new Chars("+input+");",
    "const "+first+" = "+chars+".next();",
    "if ("+first+" !== "+from+") return null;",
    "const "+last+" = "+chars+".as_str().indexOf("+to+");",
    "if ("+last+" < 0) return null;",
    "return "+chars+".as_str().slice(0, "+last+");"
  ].join("\n");
}

function find(c:MethodSyntax,names:Names,tables:Map<string,boolean>,chars:boolean){
  c.need("let","Some");
  const pat=c.group("("),p=shape(pat,chars?"&(_,@a,@b)":"(_,@a,@b)");
  c.need("=");
  const table=c.take();
  need(p&&tables.get(table)===chars&&!names.has(table),"expected triple lookup");
  c.need(".","iter","(",")",".","find");
  const pred=shape(c.group("("),"|&&(@key,_,_)|@key==@rhs");
  need(pred&&pred.key!==pred.rhs,"expected field predicate");
  const key=typeName(pred.key),value=read(names,pred.rhs,chars?"char":"static_str");
  c.need("else");
  const arm=c.group("{");
  c.need(";");
  const a=bind(names,p.a,"static_str"),b=bind(names,p.b,chars?"static_str":"token");
  const tmp=chars?"$chars":"$values";
  return {
    lookup:"const "+tmp+" = "+table+".find((["+key+"]) => "+key+" === "+value+");",
    guard:"if (!"+tmp+") ",
    destructure:"const [, "+a+", "+b+"] = "+tmp+";",arm
  };
}

function span(c:MethodSyntax,names:Names){
  c.need("let");const id=typeName(c.take());
  c.need("=","Span","::","with_root_ctxt");
  const [a,b,...rest]=parts(c.group("("),true);
  c.need(";");
  need(a?.length===1&&b&&!rest.length,"expected root span");
  const lo=read(names,a[0],"BytePos"),hi=new MethodSyntax(b);
  hi.need(a[0],"+","Pos","::","from_usize");
  const size=new MethodSyntax(hi.group("("));hi.done();
  const terms:Row=[];
  do{
    const term=size.take();
    let code:string;
    if(term.startsWith("'")){code=literal(term);size.need(".","len_utf8");}
    else if(names.get(term)?.type==="char"){code=read(names,term,"char");size.need(".","len_utf8");}
    else {code=read(names,term,"str","static_str");size.need(".","len");}
    size.need("(",")");
    let text="Buffer.byteLength("+code+")";
    if(size.accept("*"))text+=" * "+read(names,size.take(),"usize");
    terms.push(text);
  }while(size.accept("+"));
  size.done();
  if(names.get(id)?.type==="Span")names.delete(id);
  const dest=bind(names,id,"Span");
  return "const "+dest+" = Span.with_root_ctxt("+lo+", "+lo+" + Pos.from_usize("+terms.join(" + ")+"));";
}

function construct(c:MethodSyntax,names:Names,diag:string,schema:Schema){
  c.need("Some","(",diag,"::");
  const tag=c.take(),fields=schema.get(tag);
  need(fields,"unknown diagnostic tag");
  const entry=recordInitializer(c.group("{"),fields.keys());
  need(!entry.base,"unsupported record update");
  c.need(")");c.done();
  const items=entry.fields.map(({key,value})=>{
    const ty=fields.get(key)!;
    let expr:string;
    if(ty==="string"&&value[0]==="format")expr=format(value,names);
    else if(ty==="string"&&shape(value,"@id.to_string()"))expr=read(names,value[0],"char","str","static_str")+".toString()";
    else{
      need(value.length===1,"expected local field");
      expr=read(names,value[0],ty);
    }
    return expr===key?key:key+": "+expr;
  });
  return "{ tag: "+JSON.stringify(tag)+", "+items.join(", ")+" }";
}
export function substitutions(params:Row,body:Row,tables:Map<string,boolean>,diag:string,schema:Schema,
                              helpers:Set<string>,notes:(remain:number)=>Row){
  const c=new MethodSyntax(body),names:Names=new Map(),out:Row=[];
  const [lexer,pos]=params;
  params.forEach((p,i)=>need(bind(names,p,["Lexer","BytePos","char","usize"][i])===p,"shadowed lookup parameter"));
  const first=find(c,names,tables,true);
  need(shape(first.arm,"return (None,None);"),"missing tuple fallback");
  out.push(first.lookup,first.guard+"return [null, null];",first.destructure,span(c,names));
  const second=find(c,names,tables,false),other=new MethodSyntax(second.arm);
  other.need("let");const msg=typeName(other.take());other.need("=","format","!");
  const f=other.group("(");need(f.length===1,"unsupported bug message");
  const text=format(["format","!","(",f[0],")"],names);
  other.need(";",lexer,".","dcx","(",")",".","span_bug","(");
  const loc=read(names,other.take(),"Span");
  other.need(",",msg,")",";");other.done();
  need(!names.has(msg)&&!reserved.has(msg),"shadowed bug message");
  out.push(second.lookup,second.guard+"{",indent("const "+msg+" = "+text+";\nreturn "+read(names,lexer,"Lexer")+".dcx().span_bug("+loc+", "+msg+");"),"}",second.destructure,...notes(c.rest().length));
  c.need("let");const result=typeName(c.take());
  c.need("=","if","let","Some","(");
  const s=typeName(c.take());
  c.need(")","=");
  const helper=c.take(),[input,from,to,...rest]=parts(c.group("("),true);
  need(helpers.has(helper)&&!names.has(helper)&&input&&shape(input,"&@lexer.src[@lexer.src_index(@pos)..]",{lexer,pos})&&
    from?.length===1&&to?.length===1&&!rest.length,"expected source suffix and delimiters");
  const hit=new MethodSyntax(c.group("{")),nested=new Map(names);
  const part=bind(nested,s,"str");
  need(part!==helper,"shadowed substring helper");
  const nestedSpan=span(hit,nested),yes=construct(hit,nested,diag,schema);
  c.need("else");
  const miss=new MethodSyntax(c.group("{")),fallback=new Map(names);
  miss.need("let");const owned=typeName(miss.take());
  miss.need("=");const raw=read(names,miss.take(),"static_str");
  miss.need(".","to_string","(",")",".","repeat","(");
  const count=read(names,miss.take(),"usize");
  miss.need(")",";");
  const value=bind(fallback,owned,"string"),no=construct(miss,fallback,diag,schema);
  need(!nested.has(result)&&!fallback.has(result)&&!helpers.has(result),"shadowed result");
  const dest=bind(names,result,"diagnostic");
  c.need(";","(","*");const token=read(names,c.take(),"token");c.need(",",result,")");c.done();
  out.push("let "+dest+": "+diag+";",
    "const "+part+" = "+helper+"(utf8("+lexer+".src, "+lexer+".src_index("+pos+")), "+literal(from[0])+", "+literal(to[0])+");",
    "if ("+part+" !== null) {",indent(nestedSpan+"\n"+dest+" = "+yes+";"),"} else {",
    indent("const "+value+" = "+raw+".toString().repeat("+count+");\n"+dest+" = "+no+";"),"}",
    "return ["+token+", "+dest+"];");
  return out.join("\n");
}
