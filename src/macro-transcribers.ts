// Compile a single rule's transcriber, not the implementation it will quote.
// As with callback macros, the caller supplies parsed fragments. Keep their
// spelling intact, including a nested comma in a type and delimiters in tt.
import {groupEnd,identifierToken,rustTokens} from "./rust";
import {metadataAttribute,attributeComment} from "./item-attributes";
import {attributes,type RecordScope} from "./record-index";
import {typeName} from "./record-fields";
import {matchCaptures} from "./macro-imports";
import {nestedTranscriber} from "./macro-nested";
import {MethodSyntax} from "./method-syntax";
import type {Row} from "./item-syntax";

type Capture={name:string;many:boolean;nonempty?:boolean;kind?:"expr"|"ident"};
type Pattern={args:Capture[];derive:boolean;exported?:boolean};
function requireSyntax(condition:unknown):asserts condition{
  if(!condition)throw SyntaxError("unsupported macro transcriber");
}
function matcher(row:Row,derive:boolean):Pattern{
  const c=new MethodSyntax(row),names=new Set<string>();
  function capture(kind:string){
    c.need("$");
    const key=c.take();
    requireSyntax(identifierToken(key)&&key!=="_"&&key!=="crate"&&!key.startsWith("r#")&&!names.has(key));
    names.add(key);
    c.need(":",kind);
    return key;
  }
  function attrs(){
    c.need("$","(","#","[");
    capture("meta");
    c.need("]",")","*");
  }
  const args:Capture[]=[];
  if(derive){
    // The derive parser already supplies the name and the unit variants
    // in order. Only accept ignored attributes, visibility and discriminants.
    attrs();
    capture("vis");
    c.need("enum");
    args.push({name:capture("ident"),many:false});
    c.need("{","$","(");
    attrs();
    args.push({name:capture("ident"),many:true});
    c.need("$","(","=");
    capture(c.rest()[3]==="literal"?"literal":"expr");
    c.need(")","?",")",",","*","$","(",",",")","?","}");
  }else if(row.length){
    c.need("$","(");
    const kind=row[5];
    requireSyntax(kind==="tt"||kind==="ty");
    const name=capture(kind);
    c.need(")");
    if(kind==="ty")c.need(",");
    const op=c.take();
    requireSyntax(op==="+"||op==="*");
    if(kind==="ty")c.need("$","(",",",")","?");
    args.push({name,many:true,nonempty:op==="+"});
  }
  c.done();
  return {args,derive};
}

// Interpolate only actual metavariables. Backticks, backslashes and ${}
// inside literal tokens or documentation must survive two lexers.
function quote(source:string){
  return source.replace(/\\|`|\$\{/g,"\\$&").replaceAll("\r","\\r");
}

export function quoted(source:string,remarks:string[]){
  return function literal(pos:number,end:number){
    // Line comments in a transcriber are not part of the resulting token
    // stream. Keep those on the JS code, and keep /// docs on the Rust item.
    const text=source.slice(pos,end),at:number[]=[];
    if(!text.includes("//"))return quote(text);
    const words=rustTokens(text,true,at);
    let next=0,out="";
    for(let i=0;i<words.length;i++){
      const word=words[i];
      if(!word.startsWith("//")||/^\/\/(?:!|\/(?!\/))/.test(word))continue;
      out+=text.slice(next,at[i]).trimEnd();next=at[i]+word.length;
      remarks.push(word.replace(/[\r\u2028\u2029]/g,"$&//"));
    }
    return quote(out+text.slice(next));
  }
}

function transcribe(source:string,t:Row,offsets:number[],from:number,to:number,p:Pattern){
  const used=new Set<string>();
  const steps:string[]=[],remarks:string[]=[];
  const declaration=p.args.map(a=>"$"+a.name+(a.many&&!a.kind?"s":""));
  requireSyntax(new Set(declaration).size===declaration.length);
  const literal=quoted(source,remarks);
  const repeat=p.args.find(a=>a.many);
  function span(start:number,end:number,inside=false):string{
    let pos=offsets[start-1]+t[start-1].length,text="";
    for(let i=start;i<end;i++){
      if(t[i]!=="$")continue;
      text+=literal(pos,offsets[i]);
      if(t[i+1]==="("){
        requireSyntax(!inside&&repeat);
        const stop=groupEnd(t,i+1);
        requireSyntax(stop<end);
        if(p.exported){
          // Optional comma followed by zero or more trailing expressions.
          // The distinction between absent and present but empty is visible.
          requireSyntax(t.slice(i,stop+1).join(" ")==="$ ( , $ ( $ "+repeat.name+" , ) * ) ?");
          text+="${extra($"+repeat.name+")}";used.add(repeat.name);
          i=stop;pos=offsets[i]+1;continue;
        }
        const sep=["*","+"].includes(t[stop])?"":t[stop];
        const op=stop+Number(!!sep);
        requireSyntax(op<end&&(t[op]==="*"||t[op]==="+"&&repeat.nonempty));
        const part=span(i+2,stop-1,true),key="$"+repeat.name;
        if(part.trim()==="${"+key+"}"){
          text+=" ${"+key+"s.join("+JSON.stringify(sep||" ")+")} ";
        }else{
          // Native AOT cannot always prove the array returned by .map.
          // Emit the transcriber's own loop; never unroll its invocations.
          requireSyntax(!sep);
          if(text.trim())steps.push((steps.length?"out +=":"let out =")+" `"+text+"`;");
          else if(!steps.length)steps.push('let out = "";');
          const start=/^\s/.test(part)?"":" ",end=/\s$/.test(part)?"":" ";
          steps.push("for (const "+key+" of "+key+"s) out += `"+start+part+end+"`;");
          text="";
        }
        i=op;
      }else{
        const name=t[++i];
        if(name==="crate"){
          // Local rules in this module are bound to their defining crate.
          requireSyntax(t[i+1]==="::");
          text+=p.exported?"${$crate}":"crate";
        }else{
          const arg=p.args.find(v=>v.name===name);
          requireSyntax(arg&&(!arg.many||inside));
          used.add(name);
          const expr="${$"+name+"}";
          text+=arg.kind==="expr"&&t[i+1]==="."?"("+expr+")":expr;
        }
      }
      pos=offsets[i]+t[i].length;
    }
    if(inside)requireSyntax(t.slice(start,end).some((x,i)=>x==="$"&&t[start+i+1]===repeat?.name));
    return text+literal(pos,offsets[end]);
  }
  const body=span(from,to);
  requireSyntax((steps.length||body.trim())&&p.args.every(a=>used.has(a.name)));
  const params=p.args.map((a,i)=>a.kind
    ?declaration[i]+(a.many?"?: expr[]":": "+a.kind)
    :declaration[i]+": "+(!a.many?"string":a.nonempty?"readonly [string, ...string[]]":"string[]"));
  if(p.exported)params.unshift("$crate: ident");
  const signature="("+params.join(", ")+")";
  if(!steps.length&&!p.derive)return {signature,remarks,code:" => `"+body+"`"};
  steps.push(steps.length&&!body.trim()?"return out;":"return "+(steps.length?"out + ":"")+"`"+body+"`;");
  const indent=p.derive?"    ":"";
  const code=" {\n"+steps.map(line=>indent+"    "+line).join("\n")+"\n"+indent+"}";
  return {signature,remarks,code};
}

// A constant listing every variant needs a trait in the type namespace
// and a same-name derive in the macro namespace. Render the interface and
// the macro as distinct declarations and verify the defining crate path.
function variantTrait(t:Row,scope:RecordScope){
  const c=new MethodSyntax(t);
  c.need("pub","(","crate",")","trait");const id=typeName(c.take());
  c.need(":","Copy","+","'","static","{","const");const field=typeName(c.take());
  c.need(":","&","[","Self","]",";","}");
  requireSyntax(scope.prelude("Copy")&&id!=="derive");
  return {id,field,end:t.length-c.rest().length,
    ts:"export interface "+id+"<Self> { readonly "+field+": readonly Self[]; }"};
}

function variantRule(row:Row,p:Pattern,decl:ReturnType<typeof variantTrait>,scope:RecordScope){
  const [type,variant]=p.args,c=new MethodSyntax(row);
  requireSyntax(p.derive&&!variant.name.startsWith(type.name));
  c.need("impl","$","crate","::");
  const path=["crate",typeName(c.take())];
  while(c.accept("::"))path.push(typeName(c.take()));
  const binding=scope.find(path);
  requireSyntax(binding?.kind==="trait"&&binding.owner===scope&&binding.name===decl.id);
  c.need("for","$",type.name,"{","const",decl.field,":","&","[","$",type.name,"]","=","&","[");
  c.need("$","(","$",type.name,"::","$",variant.name,",",")","*","]",";","}");c.done();
  const ty="$"+type.name,v="$"+variant.name;
  return [ty,v,"impl "+path.join("::")+" for "+ty+" { const "+decl.field+": &["+ty+"] = &[",
    " "+ty+"::"+v+", ","]; }"].map(s=>JSON.stringify(s)).join(", ");
}

function render(source:string,tokens:Row,index?:()=>RecordScope){
  const offsets:number[]=[],t=rustTokens(source,false,offsets);
  const active=tokens.filter(x=>!x.startsWith("//"));
  // Do not quote declarations discarded or modified by cfg/include.
  requireSyntax(active.length===t.length&&active.every((x,i)=>x===t[i]));
  const lines:string[]=[],rules=new Map<string,number>(),names=new Set<string>(),exports=new Set<string>();
  let prev=0,decl:ReturnType<typeof variantTrait>|undefined,alias:string|undefined;
  for(let i=0;i<t.length;){
    const before=source.slice(prev,offsets[i]).trim();
    if(before)lines.push(...rustTokens(before,"docs").map(x=>x.replace(/[\r\u2028\u2029]/g,"$&//")));
    if(t[i]==="#"){
      const a=attributes(t,i);
      requireSyntax(a.end>i&&a.attrs.every(attr=>metadataAttribute(attr)));
      for(const attr of a.attrs)lines.push(attributeComment(["#","[",...attr,"]"]));
      i=a.end;
    }
    if(t.slice(i,i+5).join(" ")==="pub ( crate ) trait"){
      requireSyntax(index&&!decl&&!names.size);
      decl=variantTrait(t.slice(i),index());names.add(decl.id);
      lines.unshift('import { derive } from "@rc2ts/host";',"");
      lines.push(decl.ts,"");i+=decl.end;
    }else if(decl&&t.slice(i,i+5).join(" ")==="pub ( crate ) use"){
      const key=typeName(t[i+5]);
      requireSyntax(!alias&&rules.has(key)&&t[i+6]==="as"&&t[i+7]===decl.id&&t[i+8]===";");
      alias=key;exports.add(key);lines.push("export { "+key+" as "+decl.id+" };","");i+=9;
    }else if(t[i]==="pub"&&t[i+1]==="struct"&&t[i+3]===";"){
      const key=typeName(t[i+2]);
      requireSyntax(!names.has(key));names.add(key);
      lines.push("export class "+key+" {}","");
      i+=4;
    }else if(t.slice(i,i+5).join(" ")==="pub ( crate ) use"&&t[i+6]===";"){
      const key=typeName(t[i+5]);
      requireSyntax(rules.has(key)&&!exports.has(key));exports.add(key);
      lines.push("export { "+key+" };","");
      i+=7;
    }else{
      requireSyntax(t[i]==="macro_rules"&&t[i+1]==="!"&&t[i+3]==="{");
      const key=typeName(t[i+2]);
      requireSyntax(!names.has(key));names.add(key);
      const end=groupEnd(t,i+3)-1;
      i+=4;
      const derive=t[i]==="derive";
      if(derive){requireSyntax(t[i+1]==="("&&t[i+2]===")");i+=3;}
      requireSyntax(t[i]==="(");
      const arrow=groupEnd(t,i);
      if(!decl&&!derive&&identifierToken(t[i+1])&&(t[i+2]==="{"||arrow===i+3)){
        const remarks:string[]=[];
        const code=nestedTranscriber(t,offsets,key,i,end,quoted(source,remarks));
        lines.push(...remarks);
        rules.set(key,lines.length);
        lines.push(code,"");
        i=end+1;
        prev=offsets[end]+t[end].length;
        continue;
      }
      const p=matcher(t.slice(i+1,arrow-1),derive);
      requireSyntax(t[arrow]==="=>"&&t[arrow+1]==="{");
      const stop=groupEnd(t,arrow+1);
      requireSyntax(stop+Number(t[stop]===";")===end);
      const value=transcribe(source,t,offsets,arrow+2,stop-1,p);
      lines.push(...value.remarks);
      rules.set(key,lines.length);
      const pattern=quote(source.slice(offsets[i],offsets[arrow-1]+1));
      if(decl){
        requireSyntax(index&&derive&&key!=="derive");
        const args=variantRule(t.slice(arrow+2,stop-1),p,decl,index());
        lines.push("const "+key+" = derive(\n    \`"+pattern+"\`,\n    "+args+",\n);","");
      }else if(derive)lines.push("const "+key+" = {\n    derive: `"+pattern+"`,\n    expand"+value.signature+value.code+"\n};","");
      else if(value.code.startsWith(" =>"))lines.push("const "+key+" = "+value.signature+value.code+";","");
      else lines.push("function "+key+value.signature+value.code,"");
      i=end+1;
    }
    prev=offsets[i-1]+t[i-1].length;
  }
  // Textual macro_use consumers need the compiled transcriber too. Rust
  // visibility is checked independently by the module index.
  for(const [key,i] of rules)if(!exports.has(key))lines[i]="export "+lines[i];
  lines.push(...rustTokens(source.slice(prev),"docs").map(x=>x.replace(/[\r\u2028\u2029]/g,"$&//")));
  if(decl)requireSyntax(alias&&rules.size===1);
  if(rules.size)return lines.join("\n").trimEnd()+"\n";
}

export function macroTranscribers(source:string,tokens:Row,index?:()=>RecordScope){
  if(!tokens.includes("macro_rules"))return;
  try{return render(source,tokens,index);}
  catch(e){if(!(e instanceof SyntaxError))throw e;}
}

// Supply the same bound fragments to a translated derive as the import
// resolver would supply to the original macro. Neither the type name nor
// the variant names are guessed from the consuming file.
export function applyEnumDerive(rule:{derive:string;expand:(name:string,variants:string[])=>string},input:Row){
  const raw=rustTokens(rule.derive);
  requireSyntax(raw[0]==="("&&groupEnd(raw,0)===raw.length);
  const row=raw.slice(1,-1),[type,variant]=matcher(row,true).args;
  const bindings=matchCaptures(row,input);
  if(!bindings)return;
  const name=bindings.get(type.name),group=bindings.get(variant.name);
  requireSyntax(Array.isArray(name)&&name.length===1&&group&&!Array.isArray(group));
  return rule.expand(name[0],group.rows.map(set=>{
    const id=set.get(variant.name);
    requireSyntax(Array.isArray(id)&&id.length===1);
    return id[0];
  }));
}

// Exported expr/ident rules take the defining crate as a separate input,
// plus already parsed fragments, just like the local type transcribers.
// Keep the matcher entirely at translation time.
export function expressionTranscribers(source:string,rows:Row[]){
  const offsets:number[]=[],t=rustTokens(source,false,offsets),names=new Set<string>();
  let start=t.length-rows.reduce((n,r)=>n+r.length,0);
  return rows.map(row=>{
    const at=start;start+=row.length;
    requireSyntax(at>=0&&row.every((x,i)=>t[at+i]===x));
    const a=attributes(row),i=at+a.end;
    requireSyntax(a.attrs.length===1&&a.attrs[0].join("")==="macro_export"&&
      t[i]==="macro_rules"&&t[i+1]==="!"&&t[i+3]==="{"&&t[i+4]==="(");
    const key=typeName(t[i+2]),arrow=groupEnd(t,i+4);
    requireSyntax(!names.has(key)&&t[arrow]==="=>"&&t[arrow+1]==="{");
    names.add(key);
    const stop=groupEnd(t,arrow+1);
    requireSyntax(stop+Number(t[stop]===";")===start-1&&t[start-1]==="}");
    const args:Capture[]=[],c=new MethodSyntax(t.slice(i+5,arrow-1)),seen=new Set(["crate"]);
    while(c.rest().length){
      const many=c.rest()[1]==="(";
      if(many)c.need("$","(",",");
      else if(args.length)c.need(",");
      if(many)c.need("$","(");
      c.need("$");
      const name=c.take();c.need(":");
      const kind=c.take();
      requireSyntax(identifierToken(name)&&!seen.has(name)&&name!=="_"&&!name.startsWith("r#")&&
        (kind==="expr"||kind==="ident"&&!many));
      seen.add(name);args.push({name,many,kind});
      if(many){c.need(")",",","*",")","?");c.done();}
    }
    const v=transcribe(source,t,offsets,arrow+2,stop-1,{derive:false,exported:true,args});
    requireSyntax(v.code.startsWith(" =>"));
    return {key,code:"export const "+key+" = "+v.signature+v.code+";"};
  });
}

// A local expression macro may have a second arm accepting one extra
// argument. As for exported rules, take already parsed expression fragments
// and return one expansion. The caller owns subsequent recursive invocations.
export function localExpressionArms(source:string,key:string,body:Row){
  const offsets:number[]=[],t=rustTokens(source,false,offsets);
  const hits=t.flatMap((v,i)=>v==="macro_rules"&&t[i+1]==="!"&&t[i+2]===key?[i+3]:[]);
  requireSyntax(hits.length===1&&t[hits[0]]==="{"&&groupEnd(t,hits[0])===hits[0]+body.length&&
    body.every((x,j)=>x===t[hits[0]+j]));
  let i=hits[0]+1;
  const end=i+body.length-2,arms=[];
  while(i<end){
    const args:Capture[]=[],seen=new Set<string>();
    requireSyntax(t[i]==="(");
    const arrow=groupEnd(t,i),c=new MethodSyntax(t.slice(i+1,arrow-1));
    while(c.rest().length){
      if(args.length)c.need(",");
      c.need("$");
      const name=c.take();
      c.need(":","expr");
      requireSyntax(identifierToken(name)&&!name.startsWith("r#")&&name!=="_"&&name!=="crate"&&!seen.has(name));
      args.push({name,kind:"expr",many:false});seen.add(name);
    }
    requireSyntax(t[arrow]==="=>"&&t[arrow+1]==="{");
    const stop=groupEnd(t,arrow+1);
    const v=transcribe(source,t,offsets,arrow+2,stop-1,{derive:false,args});
    requireSyntax(v.code.startsWith(" =>")&&!v.remarks.length&&stop<=end&&t[stop]===";");
    arms.push({args,code:v.code.slice(3).trim()});
    i=stop+1;
  }
  requireSyntax(arms.length===2&&i===end);
  const [first,second]=arms,n=first.args.length;
  requireSyntax(n+1===second.args.length&&first.args.every((a,j)=>a.name===second.args[j].name));
  const params=second.args.map((a,j)=>"$"+a.name+(j===n?"?:":":")+"expr");
  return "function "+typeName(key)+"("+params.join(",")+"){\n"+
    "    if($"+second.args[n].name+"===undefined)return "+first.code+"\n    return "+second.code+"\n}\n";
}

// A fixed-arity rule can mix literal type and identifier fragments. As
// with expressionTranscribers, pass the defining crate separately. The
// caller supplies already parsed fragment strings, including any nested
// type arguments. Do not split them at invocation time.
export function fixedTranscriber(source:string,row:Row){
  const offsets:number[]=[],t=rustTokens(source,false,offsets),a=attributes(row);
  const key=typeName(row[a.end+2]);
  requireSyntax(a.attrs.length===1&&a.attrs[0].join("")==="macro_export"&&
    row[a.end]==="macro_rules"&&row[a.end+1]==="!"&&row[a.end+3]==="{"&&row[a.end+4]==="(");
  const hits=t.flatMap((word,i)=>word===key&&t[i-1]==="!"&&t[i-2]==="macro_rules"?[i-2-a.end]:[]);
  requireSyntax(hits.length===1&&hits[0]>=0&&row.every((x,i)=>t[hits[0]+i]===x));
  const start=hits[0]+a.end+3,end=groupEnd(t,start),arrow=groupEnd(t,start+1);
  requireSyntax(end===hits[0]+row.length&&t[arrow]==="=>"&&t[arrow+1]==="{");
  const stop=groupEnd(t,arrow+1);
  requireSyntax(stop+Number(t[stop]===";")===end-1);
  const c=new MethodSyntax(t.slice(start+2,arrow-1)),args:Capture[]=[],names=new Set(["crate"]);
  while(c.rest().length){
    if(args.length)c.need(",");
    c.need("$");
    const name=c.take();
    c.need(":");
    const kind=c.take();
    requireSyntax(identifierToken(name)&&name!=="_"&&!name.startsWith("r#")&&!names.has(name)&&
      (kind==="ty"||kind==="ident"));
    names.add(name);
    args.push({name,many:false,kind:kind==="ident"?kind:undefined});
  }
  const value=transcribe(source,t,offsets,arrow+2,stop-1,{derive:false,exported:true,args});
  requireSyntax(value.code.startsWith(" =>"));
  return [...value.remarks,"export const "+key+" = "+value.signature+value.code+";"];
}
