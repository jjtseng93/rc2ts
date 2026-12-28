// A constructor may classify a positional enum by its tag and the
// discriminant of its single nested argument. Check coverage first.
import type {ReceiverGraph} from "./receiver-contract";
import {id,implementations} from "./receiver-inputs";
import {type Type,members,method,ty} from "./receiver-types";
import {valueType} from "./receiver-enum";
import {memberName} from "./record-fields";
import {metadataAttribute} from "./item-attributes";
import {matchRows} from "./record-repetitions";
import {type Row} from "./item-syntax";
import {groupEnd} from "./rust";
import type {RecordBinding} from "./record-index";

function alternatives(row:Row){
  const result:Row[]=[];
  let start=0;
  for(let i=0;i<row.length;i++){
    if(row[i]==="(")i=groupEnd(row,i)-1;
    else if(row[i]==="|"){
      result.push(row.slice(start,i));
      start=i+1;
    }
  }
  return [...result,row.slice(start)];
}
export function enumConversions(g:ReceiverGraph){
  const enums=g.factories.enums.tables,methods=new Map<string,Type>();
  for(const [name,table] of enums){
    if(table.mode!=="named")continue;
    const b=g.roots.get(name)!,p=g.section(b.owner),part=p.items.get(b.name)!;
    let projected=false;
    for(const {row,open,trait} of implementations(b)){
      if(trait.length)continue;
      const methodsText:Row=[],original:Row=[];
      for(const item of members(row,open)){
        const fn=method(item);
        if(!fn?.body||item.vis!=="pub"||fn.receiver||fn.params.length!==1||fn.result.join("")!=="Self"||
          fn.generics.length||fn.predicates.length||item.attrs.some(a=>!metadataAttribute(a)))continue;
        const arms=matchRows(fn.body,2);
        const arg=fn.params[0];
        if(!arms?.length||fn.body[1]!==arg.name||arg.type.length!==1)continue;
        const src=valueType(b,arg.type),input=src.binding,info=input&&enums.get(id(input));
        if(!input||info?.mode!=="tuple")continue;
        if([src.name,b.name,"matchTuple"].includes(arg.name))throw SyntaxError("shadowed conversion name");
        const all=new Set(info.cases.keys()),partial=new Map<string,Set<string>>();
        const body:Row=[],uses=new Set<RecordBinding>();
        for(const {pattern,expr} of arms){
          const returned=table.cases.get(expr[2]);
          if(expr.length!==3||expr[0]!==b.name||expr[1]!=="::"||!returned||returned.fields)
            throw SyntaxError("expected unit result in enum conversion");
          const patterns=alternatives(pattern);
          const test=patterns.map(r=>{
            const key=r[2],v=info.cases.get(key),test=src.name+'.'+key;
            if(!v||!all.has(key)||r[0]!==src.name||r[1]!=="::")throw SyntaxError("invalid conversion arm");
            let unique=true,code=test;
            if(v.tuple){
              if(r[3]!=="("||groupEnd(r,3)!==r.length)throw SyntaxError("expected tuple");
              const pattern=r.slice(4,-1);
              if(pattern.at(-1)===",")pattern.pop();
              if(pattern.join("")!==".."&&!(v.tuple.length===1&&pattern.join("")==="_")){
                const inner=v.tuple.length===1?valueType(input,v.tuple[0]).binding:undefined;
                const nested=inner&&enums.get(id(inner));
                if(!inner||nested?.mode!=="unit"||b.owner.find([inner.name])?.owner!==inner.owner)
                  throw SyntaxError("expected nested unit enum");
                if(patterns.length!==1||inner.name===arg.name||b.owner.find([inner.name])?.name!==inner.name)
                  throw SyntaxError("expected one positional constructor for nested cases");
                uses.add(inner);
                const remaining=partial.get(key)??new Set(nested.cases.keys());
                partial.set(key,remaining);
                const tests=alternatives(pattern).map(path=>{
                  if(path.length!==3||path[0]!==inner.name||path[1]!=="::"||!remaining.delete(path[2]))
                    throw SyntaxError("invalid nested conversion arm");
                  return inner.name+"."+memberName(path[2]);
                });
                unique=!remaining.size;
                code+=", "+tests.join(", ");
              }else if(partial.has(key))throw SyntaxError("overlapping tuple pattern");
            }else if(r.length!==3)throw SyntaxError("unexpected tuple");
            if(unique)all.delete(key);
            return code;
          });
          body.push("["+test.join(", ")+"], "+b.name+"."+returned.name+",");
        }
        if(all.size)throw SyntaxError("non-exhaustive enum conversion");
        const key=name+"::"+memberName(fn.name);
        if(methods.has(key))throw SyntaxError("conflicting enum conversion");
        methods.set(key,src);
        for(const use of uses)g.text(p,ty(use.name,[],use));
        const inputName=g.text(p,src);
        const head="    "+fn.name+"("+arg.name+": "+inputName+"): "+b.name+" {";
        p.compat.add("matchTuple");
        methodsText.push(head,"        return matchTuple("+arg.name+",",...body.map(line=>"            "+line),"        );","    },");
        original.push(item.row.join(" "));
      }
      if(original.length){
        if(projected)throw SyntaxError("split enum constructor impl");
        projected=true;
        table.unitValues=true;
        const units:Row=[];
        for(const [key,value] of table.cases)if(!value.fields&&!value.tuple){
          if(memberName(key)!==key||key==="__proto__"||methodsText.some(t=>t.startsWith("    "+key+"(")))
            throw SyntaxError("conflicting unit constructor "+key);
          units.push("    "+key+": "+JSON.stringify(key)+",");
        }
        part.rs+="\n"+row.slice(0,open+1).join(" ")+" "+original.join(" ")+" }";
        // Projections can coexist with their defining module. Freeze the
        // shared table so Bun gives it a separate, immutable dispatch shape.
        const shared=b.owner!==g.ctx.scope;
        const cases="{\n"+[...units,...methodsText].join("\n")+"\n}";
        part.ts+="\nexport const "+b.name+" = "+(shared?"Object.freeze("+cases+")":cases+" as const")+";";
      }
    }
  }
  return methods;
}
