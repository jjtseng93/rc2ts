// Like other transcribers, consume already parsed Rust fragments. A named
// section is an array of complete matcher rows. Repeated metavariables in a
// row stay together even if the transcriber uses only some of its columns.
import {groupEnd,identifierToken} from "./rust";
import {typeName} from "./record-fields";
import type {Row} from "./item-syntax";

type Literal=(pos:number,end:number)=>string;
type Arm={pattern:Row;first:number;end:number};
type Column={kind:string;section:string;many:boolean};
function need(ok:unknown):asserts ok{
  if(!ok)throw SyntaxError("unsupported nested macro transcriber");
}
function plain(name:string){
  need(identifierToken(name)&&name!=="_"&&name!=="crate"&&!name.startsWith("r#"));
  return typeName(name);
}
function sections(pattern:Row){
  const fields=new Map<string,Column>(),names=new Set<string>(),params:string[]=[];
  let ignored=false;
  for(let i=0;i<pattern.length;){
    const section=plain(pattern[i]);
    need(!names.has(section)&&pattern[i+1]==="{"&&pattern[i+2]==="$"&&pattern[i+3]==="(");
    names.add(section);
    const end=groupEnd(pattern,i+3);
    need(pattern[end]==="*"&&pattern[end+1]==="}");
    const row=pattern.slice(i+4,end-1);
    i=end+2;
    if(row.join("")==="$_:tt"){
      need(!ignored);
      ignored=true;
      params.push(section+": readonly string[]");
      continue;
    }
    const props:string[]=[];
    for(let j=0;j<row.length;){
      if(row[j]!=="$"){j++;continue;}
      const many=row[j+1]==="(";
      let at=j,next=j+4;
      if(many){
        const close=groupEnd(row,j+1);
        need(row[close]==="*");
        const group=row.slice(j+2,close-1);
        if(group.length===4&&group[3]==="tt")at=j+2;
        else{
          need(group.length===7&&group[0]==="#"&&group[1]==="["&&group[5]==="meta"&&group[6]==="]");
          at=j+4;
        }
        next=close+1;
      }
      const key=plain(row[at+1]),kind=row[at+3];
      need(row[at]==="$"&&row[at+2]===":"&&!fields.has(key));
      need(many||["ident","ty","expr","literal","tt","meta"].includes(kind));
      fields.set(key,{section,kind,many});
      props.push("        "+key+": "+(many&&kind==="meta"?"readonly string[]":"string")+";");
      j=next;
    }
    need(props.length);
    params.push(section+": readonly {\n"+props.join("\n")+"\n    }[]");
  }
  need(fields.size);
  return {fields,params};
}

export function nestedTranscriber(t:Row,offsets:number[],key:string,first:number,end:number,literal:Literal){
  const arms:Arm[]=[];
  for(let i=first;i<end;){
    need(t[i]==="(");
    const arrow=groupEnd(t,i);
    need(t[arrow]==="=>"&&t[arrow+1]==="{");
    const stop=groupEnd(t,arrow+1);
    need(stop===end||stop<end&&t[stop]===";");
    arms.push({pattern:t.slice(i+1,arrow-1),first:arrow+2,end:stop-1});
    i=stop+1;
  }
  const fallback=arms.pop();
  need(fallback);
  let crate=false;
  const text=(a:number,b:number)=>literal(offsets[a-1]+t[a-1].length,offsets[b]);
  const prefix="function "+key+"(";
  if(arms.length){
    // Exact identifier arms precede a single type-fragment fallback.
    const p=fallback.pattern;
    need(p.length===4&&p[0]==="$"&&p[2]===":"&&p[3]==="ty");
    const arg=plain(p[1]),seen=new Set<string>();
    const code:string[]=[];
    const render=(arm:Arm,isFallback:boolean)=>{
      let from=arm.first,body="";
      for(let i=from;i<arm.end;i++)if(t[i]==="$"){
        body+=text(from,i);
        const name=t[++i];
        if(name==="crate")crate=true;
        else need(isFallback&&name===arg);
        body+="${$"+name+"}";
        from=i+1;
      }
      return "`"+body+text(from,arm.end)+"`";
    };
    for(const a of arms){
      need(a.pattern.length===1);
      const name=plain(a.pattern[0]);
      need(!seen.has(name));
      seen.add(name);
      code.push("    if ($"+arg+" === "+JSON.stringify(name)+") return "+render(a,false)+";");
    }
    code.push("    return "+render(fallback,true)+";");
    return prefix+"$"+arg+": string"+(crate?", $crate: string":"")+") {\n"+code.join("\n")+"\n}";
  }

  const {fields,params}=sections(fallback.pattern);
  const used=new Set<string>();
  function span(a:number,b:number,section?:string):string{
    let out="",from=a;
    for(let i=a;i<b;i++){
      if(t[i]!=="$")continue;
      out+=text(from,i);
      if(t[i+1]==="("){
        const stop=groupEnd(t,i+1);
        need(stop<b&&t[stop]==="*");
        if(section){
          const group=t.slice(i+2,stop-1);
          const attrs=group.length===5&&group[0]==="#"&&group[1]==="["&&group[4]==="]";
          const at=attrs?2:0;
          need((attrs||group.length===2)&&group[at]==="$");
          const field=group[at+1],c=fields.get(field);
          need(c?.many&&c.section===section&&c.kind===(attrs?"meta":"tt"));
          // Only literal identity repetition is supported for tt input.
          // Splice the whole parsed span so joint punctuation, including
          // the apostrophe of a lifetime, cannot acquire spaces.
          out+="${$."+field+(attrs?'.reduce((s, attr) => s + `#[${attr}]`, "")':"")+"}";
        }else{
          let name:string|undefined;
          for(let j=i+2;j<stop-1;j++){
            if(t[j]!=="$"||t[j+1]==="("||t[j+1]==="crate")continue;
            const c=fields.get(t[j+1]);
            need(c&&(!name||c.section===name));
            name=c.section;
          }
          // Independent repetitions cannot silently be zipped together.
          need(name);
          used.add(name);
          out+="${"+name+".reduce((s, $) => s + `"+span(i+2,stop-1,name)+'`, "")}';
        }
        i=stop;
      }else{
        const name=t[++i];
        if(name==="crate"){crate=true;out+="${$crate}";}
        else{
          const c=fields.get(name);
          need(c&&!c.many&&c.section===section);
          if(c.kind==="expr")need(t[i-2]==="("&&t[i+1]===")");
          out+="${$."+name+"}";
        }
      }
      from=i+1;
    }
    return out+text(from,b);
  }
  const body=span(fallback.first,fallback.end);
  need(used.size);
  if(crate)params.push("$crate: string");
  return prefix+"\n    "+params.join(",\n    ")+',\n) {\n    return `'+body+'`;\n}';
}
