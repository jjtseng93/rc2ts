// Exhaustive by-value matches on unit, single and double tuple variants.
// Constructor and visitor tables are derived solely from the declarations.
// The writer and every fallible formatting expression remain in the caller.
import {implementationItems} from "./associated-impl-syntax";
import {debugInputs} from "./debug-variant-inputs";
import {attributeComment} from "./item-attributes";
import {parametersAt,parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {arms} from "./query-patterns";
import {stringToken} from "./record-code";
import {typeName,variants} from "./record-fields";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

type Fields={params:string[];nested?:string;guards?:Row};
export type Family={name:string;param:string;fields:Map<string,Fields>};
export function variantFunctions({name,param,fields}:Family,dispatch=true,methodGenerics=false){
  const generic="<"+param+(methodGenerics?"":" extends Interner")+">",target="source."+name+"<"+param+">",build:Row=[],cases:Row=[];
  for(const [key,{params,nested,guards=[]}] of fields){
    const args=params.map((t,i)=>"a"+i+": "+(nested?"source.":"")+t);
    const slots=nested?"null, null, a0":(params.length?"a0":"null")+", "+(params.length===2?"a1":"null")+", null";
    const payload=nested?"self.nested":["self.data","self.other"].slice(0,params.length).join(", ");
    // A machine word in a shared object slot loses the payload type in
    // Native. Give direct scalar tuples their own allocation site.
    const scalar=params.some(t=>t==="usize"||t==="u8"||t==="bool");
    const value=scalar?'{ tag: "'+key+'", data: a0'+(params.length===2?', other: a1':'')+' }':'variant("'+key+'", '+slots+')';
    const signature='    '+key+(methodGenerics?generic:'')+'('+args.join(", ")+'): '+target+' {';
    const sep=methodGenerics?",":"";
    if(guards.length)build.push(signature,...guards.map(g=>"        "+g),"        return "+value+";","    }"+sep);
    else build.push(signature+' return '+value+'; }'+sep);
    cases.push('    if (self.tag === "'+key+'") return arms.'+key+'('+payload+');');
  }
  const factory=methodGenerics?" = {":" = class "+generic+" {";
  return ["export const "+name+factory,...build,"};","",...(dispatch?[
    "export function match"+name+generic.slice(0,-1)+", R>(self: "+target+", arms: Arms<"+target+", R>): R {",
    ...cases,'    throw TypeError("invalid enum variant");',"}",""]:[])];
}
function write(body:Row,f:string,params:Row){
  const c=new MethodSyntax(body);
  c.need("write","!","(",f,",");
  const text=stringToken(c.take());
  c.need(")");c.done();
  need(text!==undefined,"literal Debug format");
  const names:string[]=[];
  const rest=text.replace(/\{([^{}:]+):\?\}/gu,(_,name:string)=>{
    need(params.includes(name),"debug field "+name);
    names.push(name);
    return "";
  });
  need(!/[{}]/u.test(rest)&&params.every(k=>names.includes(k)),"only simple Debug captures");
  return "write("+[f,JSON.stringify(text),...names].join(", ")+")";
}
function format(c:MethodSyntax,{name,param,fields}:Family){
  c.need("{","fn","fmt","(","&","self",",");
  const f=typeName(c.take());
  need(!["self","write","fmt","match"+name].includes(f),"formatter binding");
  c.need(":","&","mut","fmt","::","Formatter","<","'","_",">",")","->","fmt","::","Result","{","match","self");
  const remaining=new Map(fields),lines:Row=[];
  for(const {patterns,body} of arms(c.group("{"))){
    need(patterns.length===1,"one variant per formatting arm");
    const lhs=new MethodSyntax(patterns[0]);
    lhs.need(name,"::");
    const key=lhs.take(),field=remaining.get(key);
    need(field,"distinct variant "+key);remaining.delete(key);
    const params:Row=[];
    if(field.params.length){
      lhs.need("(");
      for(let i=0;i<field.params.length;i++){
        if(i)lhs.need(",");
        const v=typeName(lhs.take());
        need(!params.includes(v)&&![f,"write","self","fmt"+field.nested].includes(v),"formatter parameter");
        params.push(v);
      }
      lhs.need(")");
    }
    lhs.done();
    let rendered:string;
    if(body[0]==="write"){
      need(!field.nested,"nested enum requires direct fmt");
      rendered=write(body,f,params);
    }else{
      need(params.length===1&&shape(body,params[0]+".fmt("+f+")"),"Debug forwarding");
      rendered=field.nested?"fmt"+field.nested+"("+params[0]+", "+f+")":params[0]+".fmt("+f+")";
    }
    lines.push("        "+key+": ("+params.join(", ")+") => "+rendered+",");
  }
  c.need("}","}");c.done();
  need(!remaining.size,"exhaustive Debug match");
  return ["export function fmt"+name+"<"+param+" extends Interner>(self: "+name+"<"+param+">, "+f+": fmt.Formatter): fmt.Result {",
    "    return match"+name+"(self, {",...lines,"    });","}"];
}
export function debugVariants(tokens:Row,resolve:Pick<ResolveUse,"recordIndex"|"isDerive"|"deriveType">){
  if(!resolve.recordIndex||!tokens.includes("derive_where")||!tokens.includes("enum")||!tokens.includes("Formatter"))return;
  const plan=implementationItems(tokens,["enum","impl"]);
  if(!plan||!plan.items.some(e=>e.kind==="enum")||!plan.groups.flat().some(u=>u.selfImport))return;
  const {notes,items}=plan,ctx=resolve.recordIndex(),locals=new Set<string>();
  for(const {kind,d} of items)if(kind==="enum"){
    const name=typeName(d.row[d.start+1]),b=ctx.scope.find([name]);
    need(b?.kind==="enum"&&b.owner===ctx.scope&&d.vis==="pub"&&!locals.has(name)&&
      !["Interner","Variant","fmt","write","source","Arms","variant","DebugPayload"].includes(name),"generic enum "+name);
    locals.add(name);
  }
  const env=debugInputs(ctx,plan.groups.flat(),resolve,locals),families=new Map<string,Family>();
  const eq=new Set<string>(),debug=new Set<string>(),head=notes(items[0].at),lines:Row=[];
  for(const {kind,d:{row,start,attrs,vis},at} of items){
    const {params,end}=parametersAt(row,start+(kind==="enum"?2:1));
    need(params.length===1&&shape(params[0],"@param:Interner"),"one interner parameter");
    const param=typeName(params[0][0]);
    need(!locals.has(param)&&!["Variant","Interner","source","ty","Arms","fmt"].includes(param),"generic name collision");
    lines.push(...notes(at+1));
    if(kind==="enum"){
      const name=row[start+1],active=env.declaration(attrs,param),fields=new Map<string,Fields>(),nested:Row=[];
      need(row[end]==="{"&&row.at(-1)==="}","enum body");
      lines.push(...attrs.map(a=>attributeComment(["#","[",...a,"]"])));
      lines.push("export type "+name+"<"+param+" extends Interner> = Variant<{");
      const body=row.slice(end+1,-1),entries=parts(body);
      let cursor=end+1;
      for(const [j,v] of [...variants(body).values()].entries()){
        cursor+=entries[j].length+1;
        lines.push(...notes(at+cursor).map(t=>"    "+t));
        need(!v.fields&&(!v.tuple||v.tuple.length>0&&v.tuple.length<=2)&&v.name!=="constructor","tuple variant");
        const types=(v.tuple??[]).map(t=>env.payload(t,param,active));
        const inner=types.map(t=>t.split("<")[0]).find(t=>locals.has(t));
        if(inner){
          need(types.length===1&&families.has(inner),"preceding nested enum");
          nested.push(JSON.stringify(v.name));
        }
        fields.set(v.name,{params:types,nested:inner});
        lines.push("    "+v.name+": ["+types.join(", ")+"],");
      }
      lines.push("}"+(nested.length?", "+nested.join(" | "):"")+">;","");
      families.set(name,{name,param,fields});
    }else{
      need(!attrs.length&&!vis,"plain enum impl");
      const c=new MethodSyntax(row.slice(end)),marker=c.accept("Eq");
      if(!marker)c.need("fmt","::","Debug");
      c.need("for");const name=c.take(),family=families.get(name);
      c.need("<",param,">");
      const set=marker?eq:debug;
      need(family&&!set.has(name),"unique enum implementation");set.add(name);
      if(marker){
        c.need("{","}");c.done();
        lines.push("type impl"+name+"<"+param+" extends Interner> = Eq<"+name+"<"+param+">>;","");
      }
      else lines.push(...format(c,{...family,param}),"");
    }
  }
  need(eq.size===locals.size&&debug.size===locals.size,"complete enum traits");
  const input=env.finish(),source=ctx.relative(ctx.scope),spec=ctx.relative(ctx.scope,"variants");
  const helper=['import { variant, type Arms, type DebugPayload } from "@rc2ts/host";',
    'import type * as source from "'+source+'";',"",...input.lines,...[...families.values()].flatMap(f=>variantFunctions(f))];
  ctx.provide(ctx.scope,"variants",helper.join("\n"));
  const imports=[...[...locals].map(n=>"match"+n),...input.names.map(n=>"type "+n)];
  return [...head,'import { fmt, write_fields as write, Variant } from "@rc2ts/host";',...input.derives,
    'import { '+imports.join(", ")+' } from "'+spec+'";',
    'export { '+[...locals].join(", ")+' } from "'+spec+'";',"",...lines,...notes(Infinity)].join("\n").trimEnd()+"\n";
}
