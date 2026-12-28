import {ensure} from "./body-inputs";
import {ident} from "./byte-scans";
import {binding} from "./host-project";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {stringToken} from "./record-code";
import type {Variant} from "./record-fields";
import type {Capture} from "./record-repetitions";

type Tags=Map<string,Variant>;
export function literal(c:MethodSyntax){
  const s=stringToken(c.take());
  ensure(s!==undefined,"expected modifier text");
  return JSON.stringify(s);
}
export function format(text:string,id:string){
  const parts=(JSON.parse(text) as string).split("{"+id+"}");
  ensure(parts.length===2&&parts.every(p=>!/[{}]/.test(p)),"unsupported option format");
  return JSON.stringify(parts[0])+" + String("+id+") + "+JSON.stringify(parts[1]);
}
function gate(c:MethodSyntax,n:Capture){
  c.need(n.cx,".",n.guard,"(");
  const args=[literal(c)];c.need(",");args.push(literal(c));c.need(",");args.push(literal(c));
  c.accept(",");c.need(")",";");
  return n.cx+"."+n.guard+"("+args.join(", ")+");";
}

function variant(c:MethodSyntax,tags:Tags,n:Capture){
  c.need(n.enum,"::");
  const id=binding(ident(c)),v=tags.get(id),fields:Row=[];
  ensure(v&&!v.tuple,"invalid modifier variant");
  if(v.fields){
    const f=new MethodSyntax(c.group("{")),remaining=new Set(v.fields.keys());
    while(f.peek()){
      const key=binding(ident(f));
      ensure(remaining.delete(key)&&v.fields.get(key)?.type.join("")==="Option<bool>","invalid option slot");
      f.need(":","None");
      fields.push(key+": None");
      if(!f.accept(","))break;
    }
    f.done();ensure(!remaining.size,"missing variant field");
  }
  return "new "+n.enum+"Value({ tag: "+n.enum+"."+id+(fields.length?", "+fields.join(", "):"")+" })";
}

export function optionArms(c:MethodSyntax,tags:Tags,n:Capture){
  const {kind,cx,dcx,fatal}=n;
  const fallback=variant(c,tags,n);
  c.need(",","|",kind,"|","match",kind,"{");
  const used=new Set<string>(),lines:Row=[];
  while(c.peek()!=="_"){
    const key=literal(c);
    ensure(!used.has(key),"duplicate value selector");used.add(key);
    c.need("=>");
    const block=c.accept("{");
    lines.push("case "+key+":");
    if(block&&c.peek()===cx)lines.push("    "+gate(c,n));
    lines.push("    $"+kind+" = "+variant(c,tags,n)+";","    break;");
    if(block){c.need("}");c.accept(",");}else c.need(",");
  }
  c.need("_","=>",cx,".",dcx,".",fatal,"(","format","!","(");
  lines.push("default: return "+cx+"."+dcx+"."+fatal+"("+format(literal(c),kind)+");");
  c.need(")",")",",","}",")",";");c.done();
  return {lines,fallback};
}

function select(c:MethodSyntax,n:Capture,tags:Tags,key:string){
  const options:Row=[];
  let slot="";
  do{
    if(options.length){c.need("(");ensure(literal(c)===key,"mismatched alternative");c.need(",");}
    c.need(n.enum,"::");
    const id=binding(ident(c)),v=tags.get(id);
    c.need("{");const field=binding(ident(c));
    ensure(!options.includes(id)&&(!slot||slot===field)&&v?.fields?.get(field)?.type.join("")==="Option<bool>",
      "unexpected modifier field");
    if(!c.accept(",",".."))ensure(v.fields.size===1,"incomplete field pattern");
    c.need("}",")");
    options.push(id);slot=field;
  }while(c.accept("|"));
  c.need("=>");
  const block=c.accept("{"),guard=block&&c.peek()===n.cx?gate(c,n):"";
  c.need(n.assign,"(",slot,")");
  if(block){c.need("}");c.accept(",");}else c.need(",");
  c.need("(");ensure(literal(c)===key,"expected matching variant fallback");
  c.need(",","_",")","=>",n.dcx,".",n.fatal,"(");
  const error=literal(c);c.accept(",");c.need(")",",");
  const {lib,kind,assign}=n;
  const test=options.map(id=>kind+".tag === "+n.enum+"."+id).join(" || ");
  return ["    if ("+test+") {",...(guard?["        "+guard]:[]),
    "        "+lib+"."+kind+" = new "+n.enum+"Value({ ..."+kind+", "+slot+": "+assign+"("+kind+"."+slot+") });",
    "        break;","    }","    return "+n.dcx+"."+n.fatal+"("+error+");"];
}
export function modifierArms(c:MethodSyntax,tags:Tags,n:Capture){
  const {lib,kind,flag,assign,dcx,fatal,modifier}=n;
  const used=new Set<string>(),lines:Row=[];
  while(c.accept("(")){
    const key=literal(c);
    ensure(!used.has(key),"duplicate modifier selector");used.add(key);
    lines.push("case "+key+":");
    c.need(",");
    if(c.accept("_",")","=>")){
      c.need(assign,"(","&","mut",lib,".",flag,")",",");
      lines.push("    "+lib+"."+flag+" = "+assign+"("+lib+"."+flag+");","    break;");
    }else lines.push(...select(c,n,tags,key));
  }
  c.need("_","=>",dcx,".",fatal,"(","format","!","(");
  lines.push("default: return "+dcx+"."+fatal+"("+format(literal(c),modifier)+");");
  c.need(")",")",",","}","}");c.done();
  ensure(![modifier,lib,dcx,assign,n.cx,n.value].includes(kind),"shadowed modifier tag");
  return lines;
}
