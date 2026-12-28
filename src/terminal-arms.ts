import {ident} from "./byte-scans";
import {matchArms} from "./fragment";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {tsName} from "./rust";
import {ensure} from "./sequence-expr";
import type {terminalInputs} from "./terminal-inputs";

export function terminalArms(api:ReturnType<typeof terminalInputs>,cases:Row,v:Capture){
  const {tt,buf,fmt,tree,wrap,walk}=v,def=tsName(v.def);
  const before=v.close+"("+buf+", "+def+");",after=v.open+"("+buf+", "+def+");";
  const lines:Row=[];
  for(const {pattern,value} of matchArms(cases)){
    const c=new MethodSyntax(pattern);
    function tag(){
      c.need(tree,"::");const name=ident(c),keys=api.vars.get(name);ensure(keys);
      api.vars.delete(name);lines.push('case "'+name+'":');
      return keys;
    }
    const {keys:fields,tuple,types}=tag();
    if(shape(value,"unreachable!()")){
      let keys=fields;
      for(;;){
        if(c.accept("(","_",")"))ensure(keys.length===1);
        else c.need("{","..","}");
        if(!c.accept("|"))break;
        keys=tag().keys;
      }
      c.done();lines.push('    throw Error("unreachable");');continue;
    }
    const a:Capture={...v};
    const names:Row=[];
    if(c.peek()){
      c.need(tuple?"(":"{");
      for(const key of fields){
        if(names.length)c.need(",");
        if(tuple)names.push(ident(c));
        else {c.need(key);if(c.accept(":","_"))names.push("_");else names.push(key);}
      }
      c.need(tuple?")":"}");
    }else ensure(!fields.length);
    c.done();
    const b=new MethodSyntax(value);const row=b.group("{");b.done();
    const [x,y]=names,[first,second]=fields;
    const data=tt+"."+first;
    const call=(text:string,link="None",style="None")=>wrap+"("+[buf,text,v.indent,link,style].join(", ")+");";
    function block(...body:Row){
      lines[lines.length-1]+=" {";lines.push(indent(body.join("\n")),"    break;","}");
    }
    const reset="@close(@buf,@def)?;",render="@open(@buf,@def)?;";
    if(!x){
      const d=new MethodSyntax(row);
      const rule=d.accept("(","0","..",v.width,".","get","(",")",")",".","for_each","(","|","_","|");
      d.need(buf,".","write_all","(");
      const token=d.take(),literal=stringToken(token.slice(1));ensure(token.startsWith("b")&&literal!==undefined&&/^[\x00-\x7f]*$/.test(literal));
      d.need(")");if(rule)d.need(".","unwrap","(",")",")");else d.need("?");
      d.need(";",v.reset,"(",")",";");d.done();
      block(buf+".write_all("+JSON.stringify(literal)+(rule?".repeat("+v.width+".get())":"")+");",v.reset+"();");
    }else if(y==="_"){
      ensure(types.join(",")==="string,string|null");
      const local=row[row.indexOf("let",row.indexOf("else"))+1];
      requireShape(row,reset+"if let Some(@fmt)=@fmt{@fmt("+x+",@buf)?;}else{let @local=Style::new().effects(Effects::@effect);"+
        'write!(@buf,"{'+local+'}{'+x+'}{'+local+':#}")?;}'+render,a);
      block("const { "+x+" } = "+tt+";",before,"if ("+fmt+" !== None) {",
        "    const $r = "+fmt+"("+x+", "+buf+");","    if (!$r.ok) return $r;","} else {",
        "    const "+a.local+" = Style.new().effects("+api.effect(a.effect)+");",
        "    write("+buf+", "+a.local+", "+x+");","}",after);
    }else if(row[0]===v.close){
      ensure(!y&&types.join(",")==="string");
      const neat=row.filter((t,i)=>!(t===","&&row[i+1]===")"));
      requireShape(neat,reset+"@wrap(@buf,"+x+",@indent,None,Some(Style::new().effects(Effects::@effect)))?;"+render,a);
      block(before,call(data,"None","Some(Style.new().effects("+api.effect(a.effect)+"))"),after);
    }else if(row[0]===wrap){
      ensure(types.join(",")===(y?"string,string":"string"));
      requireShape(row,"@wrap(@buf,"+x+",@indent,"+(y?"Some("+y+")":"None")+",None)?;",a);
      block(call(data,y?"Some("+tt+"."+second+")":"None"));
    }else if(row[3]==="match"){
      ensure(types.join(",")==="number,"+v.stream);
      const d=new MethodSyntax(row);d.need("let");const local=ident(d);d.need("=","match",x);
      const rules:Row=[];
      let n=1,zero=false;
      for(const arm of matchArms(d.group("{"))){
        if(shape(arm.pattern,"0")){ensure(!zero&&shape(arm.value,"unreachable!()"));zero=true;rules.unshift('if (!'+x+') throw Error("unreachable");');continue;}
        ensure(n>0);const last=!!shape(arm.pattern,n+"..");ensure(last||shape(arm.pattern,String(n)));
        const expr=new MethodSyntax(arm.value);expr.need("AnsiColor","::");const color=api.color(ident(expr));
        expr.need(".","on_default","(",")",".","effects","(");
        const flags:Row=[];do{expr.need("Effects","::");flags.push(api.effect(ident(expr)));}while(expr.accept("|"));
        expr.need(")");expr.done();
        rules.push((n===1?"const "+local+" = ":"    ")+(last?"":x+" === "+n+" ? ")+color+".on_default().effects("+flags.join(" | ")+")"+(last?";":" :"));
        n=last?-1:n+1;
      }
      ensure(n===-1&&rules[0]?.startsWith("if"));
      requireShape(d.rest(),";"+reset+'write!(@buf,"{'+local+'}")?;@walk('+y+',@buf,Some('+local+'),0,None)?;write!(@buf,"{'+local+':#}")?;'+render+'@buf.write_all(b"\\n")?;',a);
      block("const { "+[x===first?x:first+": "+x,y===second?y:second+": "+y].join(", ")+" } = "+tt+";",...rules,before,
        buf+".write_all("+local+".render());",walk+"("+y+", "+buf+", Some("+local+"), 0, None);",
        buf+".write_all("+local+".render_reset());",after,buf+'.write_all("\\n");');
    }else{
      ensure(types.join(",")===(y?"number,":"")+v.stream);
      const d=new MethodSyntax(row);d.need("let");const name=ident(d);d.need("=");
      if(y)d.need("format","!","(");
      const text=stringToken(d.take());ensure(text!==undefined&&(!y||text.startsWith("{"+x+"}")));
      if(y)d.need(")");
      const suffix=y?text.slice(x.length+2):text;
      ensure(/^[ -~]*$/.test(suffix)&&(!y||!/[{}]/.test(suffix)));
      requireShape(d.rest(),';@wrap(@buf,&format!("{'+name+':<4}"),@indent,None,None)?;@walk('+(y||x)+',@buf,None,@indent+4,None)?;',a);
      block("const "+name+" = "+(y?data+" + ":"")+JSON.stringify(suffix)+";",call(name+".padEnd(4)"),
        walk+"("+tt+"."+(second||first)+", "+buf+", None, "+v.indent+" + 4, None);");
    }
  }
  ensure(!api.vars.size);
  return lines.join("\n");
}
