// Rust can include a file consisting solely of local declarations. A
// closed match over &str has no module dependencies or name lookups.
import {BodyReader,type Expr} from "./body-syntax";
import {ensure} from "./body-inputs";
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {groupEnd} from "./rust";
import {visibility} from "./use";

function path(expr:Expr){
  ensure(expr.kind==="path"&&!expr.path.qualifier&&expr.path.args.every(a=>!a.length),"expected plain path");
  return expr.path.segments;
}
function string(token:string){
  const value=stringToken(token);
  ensure(value!==undefined,"expected string literal");
  return JSON.stringify(value);
}

function resultEnum(t:Row,i:number){
  const access=visibility(t,i);
  i=access.end;
  if(t[i]!=="enum"||t[i+2]!=="{")return;
  const id=typeName(t[i+1]),end=groupEnd(t,i+2),entries=parts(t.slice(i+3,end-1));
  const variants=new Map<string,boolean>(),fields:Row=[];
  for(const [index,item] of entries.entries()){
    const name=memberName(item[0]),payload=item.length>1;
    if(variants.has(name)||payload&&item.slice(1).join(" ")!=="( & ' static str )")return;
    variants.set(name,payload);
    fields.push(name+": "+(payload?"variant("+index+")<str<\"static\">>":index)+",");
  }
  if(!variants.size||!Array.from(variants.values()).some(Boolean))return;
  const publish=access.scope?"export ":"";
  const ts=publish+"const "+id+" = {\n"+indent(fields.join("\n"))+"\n} as const;\n"+
    publish+"type "+id+" = Variant<typeof "+id+">;";
  return {id,end,ts,variants};
}
type ResultEnum=NonNullable<ReturnType<typeof resultEnum>>;

function branch(expr:Expr,result:ResultEnum,names:Set<string>):string{
  if(expr.kind==="literal")return "$match = "+string(expr.token)+"; break;";
  if(expr.kind==="jump"&&expr.op==="return"&&expr.value&&!expr.label){
    const [name,member,...more]=path(expr.value);
    ensure(!more.length&&name===result.id&&result.variants.get(member)===false,"unknown early return variant");
    return "return "+name+"."+member+";";
  }
  ensure(expr.kind==="match"&&expr.arms.length,"expected nonempty match");
  const [param,...more]=path(expr.value);
  ensure(!more.length&&names.has(param),"unbound string scrutinee");
  const cases:Row=[],seen=new Set<string>();
  let fallback=false;
  for(const {pattern,body,attrs,guard} of expr.arms){
    ensure(!attrs.length&&!guard&&!fallback&&pattern.length%2===1,"unexpected string arm");
    const labels:Row=[];
    for(let i=0;i<pattern.length;i+=2){
      ensure(!i||pattern[i-1]==="|","expected disjunction");
      if(pattern[i]==="_"){
        ensure(pattern.length===1,"unreachable alternatives");
        labels.push("default:");fallback=true;
      }else{
        const key=string(pattern[i]);
        ensure(!seen.has(key),"duplicate string pattern");
        seen.add(key);labels.push("case "+key+":");
      }
    }
    const code=branch(body,result,names);
    cases.push(labels.join(" ")+(body.kind==="match"?"\n"+indent(code+"\nbreak;"):" "+code));
  }
  ensure(fallback,"missing match fallback");
  return "switch ("+param+") {\n"+indent(cases.join("\n"))+"\n}";
}

function render(t:Row,compat:string){
  let i=0;
  const out:Row=[];
  function notes(){while(t[i]?.startsWith("//"))out.push(t[i++]);}
  notes();
  const result=resultEnum(t,i);
  if(!result)return;
  i=result.end;
  out.push('import { type str, type Variant, variant } from '+JSON.stringify(compat)+';',"",result.ts,"");
  const reserved=new Set(["str","Variant","variant"]);
  if(reserved.has(result.id))return;
  reserved.add(result.id);
  let count=0;
  while(i<t.length){
    notes();
    if(i===t.length)break;
    const access=visibility(t,i),fn=functionHeader(t,access.end);
    if(!fn||fn.generics.length||fn.predicates.length||t[fn.body]!=="{"||fn.result.join("")!==result.id)return;
    const name=typeName(fn.name);
    if(reserved.has(name))return;
    reserved.add(name);
    const names=new Set<string>(),params:Row=[];
    for(const arg of fn.params){
      const p=parameter(arg);
      if(!p||p.mutable||!["& str","& ' static str"].includes(p.type.join(" ")))return;
      const id=typeName(p.name);
      if(reserved.has(id)||names.has(id))return;
      names.add(id);
      params.push(id+": str");
    }
    i=groupEnd(t,fn.body);
    const [stmt,...rest]=new BodyReader(t.slice(fn.body+1,i-1)).read();
    if(!stmt||rest.length||stmt.kind!=="expr"||stmt.semi||stmt.attrs.length||stmt.value.kind!=="call")return;
    const {callee,args}=stmt.value,[id,member,...extra]=path(callee);
    if(extra.length||id!==result.id||!result.variants.get(member)||args.length!==1||args[0].kind!=="match")return;
    // Evaluate the match once before constructing the payload. A diverging
    // arm exits the enclosing function, including inside a nested match.
    const code="let $match: str<\"static\">;\n"+branch(args[0],result,names)+"\nreturn "+id+"."+member+"($match);";
    out.push((access.scope?"export ":"")+"function "+name+"("+params.join(", ")+"): "+id+" {\n"+indent(code)+"\n}","");
    count++;
  }
  if(count)return out.join("\n").trimEnd()+"\n";
}

export function stringMatches(t:Row,compat:string){
  if(!t.includes("enum")||!t.includes("match")||!t.includes("str")||t.includes("use"))return;
  try{return render(t,compat);}
  catch(e){if(!(e instanceof SyntaxError))throw e;}
}

// Check the actual exported declarations as well as the loaded output.
// The caller can only narrow the result by shape if exactly one variant
// has a payload and every other variant is a plain numeric value.
export function stringProvider(t:Row,compat:string,ts:string,fn:string,id:string,hit:string){
  const row=t.filter(s=>!s.startsWith("//"));
  const result=resultEnum(row,0);
  ensure(result&&result.id===id&&result.variants.get(hit)&&
    [...result.variants.values()].filter(Boolean).length===1&&visibility(row,0).scope,"expected single-payload result");
  let ok=false;
  for(let i=result.end;i<row.length;){
    const vis=visibility(row,i),f=functionHeader(row,vis.end);
    ensure(f&&vis.scope&&f.params.length===2&&f.params.every(p=>p.slice(1).join("")===":&str")&&
      f.result.join("")===id,"expected binary string lookup");
    if(f.name===fn)ok=true;
    i=groupEnd(row,f.body);
  }
  ensure(ok&&stringMatches(t,compat)===ts.replace(/^\/\/ Generated by rc2ts\.\n/,""),"unverified string lookup provider");
  return result.variants;
}
