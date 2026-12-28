// Ordered, exhaustive matches on a pair of Copy discriminants. Expand or
// patterns separately because the same binding may refer to either operand.
import {basename} from "node:path";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {enumWriter} from "./query-term-inputs";
import {typeName} from "./record-fields";
import type {RecordBinding, RecordIndex, RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function bindings(...names:Row){
  need(new Set(names).size===names.length&&names.every(n=>typeName(n)===n),"duplicate solver binding");
}

export function label(scope:RecordScope,b:RecordBinding,keys:Set<string>,value:string){
  const v=scope.variant(["ty",value]);
  need(keys.has(value)&&v?.owner===b.owner&&v.name===b.name&&v.variant===value,"unresolved variance "+value);
}

function match(c:MethodSyntax,left:string,right:string,ns:string,b:RecordBinding,keys:Set<string>,scope?:RecordScope){
  c.need("{","match","(",left,",",right,")");
  const uncovered=new Set([...keys].flatMap(a=>[...keys].map(b=>a+":"+b)));
  const arms=parts(c.group("{")).flatMap(tokens=>{
    const r=new MethodSyntax(tokens),alts:Row[]=[];
    do{alts.push(r.group("("));}while(r.accept("|"));
    r.need("=>");
    const result=r.rest();
    const name=(row:Row)=>{
      need(row.length===3&&row[0]===ns&&row[1]==="::"&&keys.has(row[2]),"invalid enum variant");
      if(scope)label(scope,b,keys,row[2]);
      return row[2];
    };
    return alts.map(pair=>{
      const columns=parts(pair);
      need(columns.length===2,"pair pattern");
      const operands=[left,right];
      let capture:string|undefined;
      const [a,d]=columns.map((t,i)=>{
        if(t.length>1)return name(t);
        if(t[0]!=="_"){
          need(!capture&&result.length===1&&t[0]===result[0]&&typeName(t[0])!==ns&&!keys.has(t[0]),
            "unmatched pair binding");
          capture=operands[i];
        }
      });
      for(const x of a?[a]:keys)for(const y of d?[d]:keys)uncovered.delete(x+":"+y);
      const value=(key?:string)=>key?ns+"."+key:"_";
      return "        ["+value(a)+", "+value(d)+", "+(capture??value(name(result)))+"],";
    });
  });
  c.need("}");c.done();
  need(!uncovered.size,"non-exhaustive enum pair");
  return ["    return match_pairs("+left+", "+right+",",...arms,"    )"];
}

export function pairTransform(ctx:RecordIndex,b:RecordBinding,method:string){
  const {owner,name}=b,{ts,keys}=enumWriter(b);
  signature(owner,"pub use "+name+"::*;");
  need(keys.size<=256,"enum exceeds byte storage");
  const [impl,...rest]=owner.source().implementations.filter(({row})=>
    shape(row.slice(0,row.indexOf("{")),"impl "+name));
  need(impl&&!rest.length,"unique inherent implementation");
  const c=new MethodSyntax(impl.row.slice(0,-1));
  c.need("impl",name,"{","pub","fn",method,"(","self",",");
  const v=typeName(c.take());
  c.need(":",name,")","->",name);
  bindings("match_pairs",name,method,v,"self",...keys);
  const writer=ctx.provide(owner,name,ts);
  const code=[
    'import {'+name+'} from "./'+basename(ctx.relative(owner,name))+'";',
    'import { match_pairs, _ } from "@rc2ts/host";',
    "export { "+name+" };",
    "export const { "+[...keys].join(", ")+" } = "+name+";","",
    "export function "+method+"(self: "+name+", "+v+": "+name+"): "+name+" {",
    ...match(c,"self",v,name,b,keys),"}",""
  ].join("\n");
  const source="pub use "+name+"::*;\n"+impl.row.join(" ");
  const report=checkSimilarity(owner.id+"::"+method+" 片段",source,code);
  return {writer,keys,report,spec:ctx.provide(owner,method,code)};
}

export function lattice(ctx:RecordIndex,b:RecordBinding,glb:Row,method:string){
  const transform=pairTransform(ctx,b,method),{keys}=transform,{name}=b;
  const g=new MethodSyntax(glb);
  g.need("fn");
  const fn=typeName(g.take());
  g.need("(");const a=typeName(g.take());
  g.need(":","ty","::",name,",");const d=typeName(g.take());
  g.need(":","ty","::",name,")","->","ty","::",name);
  bindings(fn,a,d,"ty","match_pairs");
  const lines=["function "+fn+"("+a+": ty."+name+", "+d+": ty."+name+"): ty."+name+" {",
    ...match(g,a,d,"ty",b,keys,ctx.scope),"}"];
  return {...transform,fn,lines};
}
