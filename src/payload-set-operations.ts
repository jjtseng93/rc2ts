// Typed operations on a set value and references into a declared slice of
// pairs. The loop updates only a local copy. Neither input is mutated.
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import {indent,stringToken} from "./record-code";
import {parts,type Row} from "./item-syntax";
import {shape} from "./record-repetitions";
import {type Declaration} from "./record-index";

export function literal(word:string){
  const value=stringToken(word);
  if(value===undefined)throw SyntaxError("expected a string literal");
  return value;
}
export function message(format:string,key:string,value:string,debug=false){
  const chunks=literal(format).split("{"+key+(debug?":?":"")+"}");
  if(chunks.length!==2||chunks.some(s=>/[{}]/.test(s)))throw SyntaxError("expected a single captured argument");
  return JSON.stringify(chunks[0])+".concat("+value+(chunks[1]?", "+JSON.stringify(chunks[1]):"")+")";
}
function distinct(...keys:string[]){
  if(new Set(keys).size!==keys.length||keys.some(k=>["this","super","self"].includes(k)))throw SyntaxError("shadowed flag binding");
  keys.forEach(typeName);
}
type Vars={left:string;right:string;arg?:string};
function contains(c:MethodSyntax,v:Vars,borrowed:boolean):string{
  if(c.accept("!"))return "!"+contains(c,v,borrowed);
  const receiver=c.take();
  if(receiver!=="self"&&receiver!==v.arg)throw SyntaxError("expected a set receiver");
  c.need(".","contains","(");
  if(borrowed)c.need("*");
  const key=c.take();
  if(key!==v.left&&key!==v.right)throw SyntaxError("unknown pair component "+key);
  c.need(")");
  return (receiver==="self"?"this":receiver)+".contains("+key+")";
}
function predicate(c:MethodSyntax,v:Vars,borrowed:boolean){
  let result=contains(c,v,borrowed);
  while(c.peek()==="&&"||c.peek()==="||")result+=" "+c.take()+" "+contains(c,v,borrowed);
  return result;
}
function updates(c:MethodSyntax,v:Vars,allowInsert:boolean):string{
  const lines:Row=[];
  while(c.peek()!==undefined){
    if(c.accept("if")){
      const cond=predicate(c,v,false);
      lines.push("if ("+cond+") {",indent(updates(new MethodSyntax(c.group("{")),v,allowInsert)),"}");
      continue;
    }
    const local=c.take(),op=c.take();
    if(local!==v.arg||op!=="-"&&!(allowInsert&&op==="|"))throw SyntaxError("invalid update of a flag set");
    c.need("=");
    const key=c.take();
    if(![v.left,v.right].includes(key))throw SyntaxError("unbound update "+key);
    c.need(";");
    lines.push(local+" = "+local+(op==="-"?".difference(":".union(")+key+");");
  }
  if(!lines.length)throw SyntaxError("empty pair update");
  return lines.join("\n");
}

export class FlagOperations{
  readonly tables=new Map<string,string>();
  readonly strings=new Set<string>();
  constructor(readonly owner:string,private names:ReadonlySet<string>,private insert:boolean){}
  private flag(c:MethodSyntax){
    const id=c.take();
    c.need("::");
    const key=typeName(c.take());
    if((id!==this.owner&&id!=="Self")||!this.names.has(key))throw SyntaxError("unresolved flag "+id+"::"+key);
    return this.owner+"."+key;
  }
  private table(c:MethodSyntax){
    c.need("Self","::");
    const name=c.take();
    if(!this.tables.has(name))throw SyntaxError("undeclared flag pair slice "+name);
    return this.owner+"."+name;
  }
  pairs(d:Declaration){
    const {row,start}=d,c=new MethodSyntax(row.slice(start));
    c.need("const");
    const name=typeName(c.take());
    if(d.vis||this.tables.has(name)||this.names.has(name)||["prototype","name","length","default","all","empty","caller","arguments","singles"].includes(name))throw SyntaxError("invalid associated slice");
    c.need(":","&","'","static","[","(",this.owner,",",this.owner,")","]","=","&");
    const pairs=parts(c.group("["),true).map(t=>{
      const tuple=new MethodSyntax(t);
      tuple.need("(");
      const left=this.flag(tuple);
      tuple.need(",");
      const right=this.flag(tuple);
      tuple.accept(",");
      tuple.need(")");
      tuple.done();
      return "["+left+", "+right+"],";
    });
    c.need(";");
    c.done();
    const storage="pairs"+this.tables.size;
    this.tables.set(name,storage);
    return "private static get "+name+"() {\n    return "+storage+" ??= [\n"+indent(indent(pairs.join("\n")))+"\n    ] as const;\n}";
  }
  stringsMatch(body:Row,input?:string){
    const c=new MethodSyntax(body),seen=new Set<string>(),arms:Row=[];
    c.need(input?"Ok":"Some","(","match",input??"self");
    const list=parts(c.group("{"),true);
    c.need(")");
    c.done();
    const fallback=new MethodSyntax(list.pop()??[]);
    for(const part of list){
      const arm=new MethodSyntax(part);
      const key=input?JSON.stringify(literal(arm.take())):this.flag(arm);
      arm.need("=>");
      const value=input?this.flag(arm):JSON.stringify(literal(arm.take()));
      arm.done();
      if(seen.has(key))throw SyntaxError("duplicate match key "+key);
      seen.add(key);
      arms.push("["+key+", "+value+"],");
    }
    if(!arms.length)throw SyntaxError("empty string match");
    let extra="";
    if(input){
      const alias=typeName(fallback.take());
      fallback.need("=>","return","Err","(","format","!","(");
      extra=", "+message(fallback.take(),alias,input);
      fallback.need(")",")");
    }else fallback.need("_","=>","return","None");
    fallback.done();
    return "return "+(input?"parseFlags("+input:"matchFlags(this")+", [\n"+indent(arms.join("\n"))+"\n]"+extra+");";
  }
  find(body:Row){
    const c=new MethodSyntax(body),table=this.table(c);
    c.need(".","into_iter","(",")",".","find","(","|","&","(");
    const left=typeName(c.take());
    c.need(",");
    const right=typeName(c.take());
    distinct(left,right,this.owner);
    c.need(")","|");
    const cond=predicate(c,{left,right},true);
    c.need(")",".","copied","(",")");
    c.done();
    return "const pair = "+table+".find((["+left+", "+right+"]) => "+cond+");\nreturn pair ? Some([...pair]) : None;";
  }
  combine(body:Row,arg:string){
    const c=new MethodSyntax(body);
    c.need("for","&","(");
    const left=typeName(c.take());
    c.need(",");
    const right=typeName(c.take());
    distinct(left,right,arg,this.owner);
    c.need(")","in");
    const table=this.table(c);
    const loop=updates(new MethodSyntax(c.group("{")),{left,right,arg},this.insert);
    const lhs=c.take();
    c.need("|");
    const rhs=c.take();
    c.done();
    if(![lhs,rhs].every(k=>k==="self"||k===arg))throw SyntaxError("unbound set union");
    return "for (const ["+left+", "+right+"] of "+table+") {\n"+indent(loop)+"\n}\nreturn "+
      (lhs==="self"?"this":lhs)+".union("+(rhs==="self"?"this":rhs)+");";
  }
  inherent(d:Declaration,head:Row,body:Row){
    if(d.vis!=="pub")throw SyntaxError("private flag operation");
    const name=typeName(head[1]);
    if(shape(head,"fn @name(self)->Option<&'static str>")){
      this.strings.add(name);
      return "public "+name+"(): Option<str<'static'>> {\n"+indent(this.stringsMatch(body))+"\n}";
    }
    const local={type:this.owner};
    if(shape(head,"fn @name(self)->Option<(@type,@type)>",local))
      return "public "+name+"(): Option<["+this.owner+", "+this.owner+"]> {\n"+indent(this.find(body))+"\n}";
    const param=shape(head,"fn @name(self,mut @arg:@type)->@type",local);
    if(param)return "public "+name+"("+param.arg+": "+this.owner+"): "+this.owner+" {\n"+
      indent(this.combine(body,param.arg))+"\n}";
    throw SyntaxError("unknown flag operation "+name);
  }
}
