// Complete a constructor family whose borrowed methods classify one
// enum field, then select a scalar using a second field's unsigned width.
import {implementationItems} from "./associated-impl-syntax";
import {binding} from "./flow-bindings";
import {type Row} from "./item-syntax";
import {ReceiverGraph} from "./receiver-contract";
import {id} from "./receiver-inputs";
import {members,method,type Method} from "./receiver-types";
import {stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {type RecordIndex} from "./record-index";
import {matchRows,requireShape,type Capture} from "./record-repetitions";
import {sequenceDerives} from "./record-sequences";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function width(token:string){
  need(/^(0|[1-9][0-9]*)$/.test(token)&&Number.isSafeInteger(Number(token)),"expected exact unsigned pattern");
  return Number(token);
}

function selector(g:ReceiverGraph,key:string,f:Method){
  const m=g.factories.models.get(key)!,s=m.b.owner,p=g.base;
  const a:Capture=Object.create(null);
  requireShape(f.decl.row.slice(0,f.decl.row.indexOf("{")+1),
    "pub fn @fn<@C: @trait>(&self, @cx: &@C) -> @out {",a);
  const row=f.body!;
  requireShape(row.slice(0,9),"let @dl = @cx.@get();",a);
  requireShape(row.slice(9,14),"match self.@tag {",a);
  for(const name of Object.values(a))memberName(name);
  need(new Set([a.cx,a.dl,"self","matchInt","panic",a.out]).size===6&&
    !m.constructors.has(a.fn)&&s.prelude("panic")&&!s.macro(["panic"]),"shadowed selector");
  const bound=binding(s,a.trait,"trait"),result=binding(s,a.out,"struct");
  const provider=g.providers.get(id(bound)),c=g.classes.get(result.owner)?.get(result.name);
  need(provider&&provider.get.name===a.get&&provider.record.owner===result.owner&&c,"unsupported scalar provider");
  g.text(p,{name:a.out,args:[],binding:result});
  g.text(p,{name:a.trait,args:[],binding:bound});
  const tag=m.fields.get(a.tag)?.binding,info=tag&&g.factories.enums.tables.get(id(tag));
  need(tag&&info?.mode==="named","expected mixed tag");
  const rest=new Map(info.cases);
  const arms=matchRows(row.slice(9),4);
  need(arms?.length,"expected tag cases");
  const lines=["    "+a.fn+"<"+a.C+" extends "+a.trait+">(self: "+m.b.name+", "+a.cx+": "+a.C+"): "+a.out+" {",
    "        let "+a.dl+" = "+a.cx+"."+a.get+"();",
    "        switch (self."+a.tag+") {"];
  function scalar(r:Row){
    if(r.length===3&&r[0]===a.dl&&r[1]==="."&&provider!.fields.get(r[2])?.join("")===a.out)return r.join("");
    if(r.length===3&&r[0]===a.out&&r[1]==="::"&&c!.items.some(t=>t.code&&t.d.row[t.d.start+1]===r[2]))
      return a.out+"."+memberName(r[2]);
    throw SyntaxError("unresolved scalar lookup");
  }
  for(const {pattern,expr} of arms){
    const item=rest.get(pattern[2]);
    need(item&&pattern[0]===tag.name&&pattern[1]==="::"&&!item.tuple,"invalid tag pattern");
    rest.delete(item.name);
    if(item.fields)need(pattern.slice(3).join("")==="{..}"&&!rest.size,"expected one final record tag");
    else need(pattern.length===3,"expected unit tag");
    const head="            "+(item.fields?"default":"case "+JSON.stringify(item.name))+": return ";
    if(expr[0]!=="match"){
      if(expr.length===3){lines.push(head+scalar(expr)+";");continue;}
      const ids:Capture={dl:a.dl};
      requireShape(expr,"@dl.@method(self.@arg)",ids);
      const op=provider.methods.get(ids.method),arg=m.fields.get(ids.arg)?.binding;
      need(op?.result.join("")===a.out&&op.params.length===1&&arg?.owner===result.owner&&
        op.params[0].type.join("")===arg.name,"invalid scalar call");
      lines.push(head+expr.join("")+";");
      continue;
    }
    const paths:Capture={};
    requireShape(expr.slice(0,9),"match self.@field.@read() {",paths);
    const dimension=m.fields.get(paths.field)?.binding;
    const op=dimension&&g.classes.get(dimension.owner)?.get(dimension.name)?.methods.get(paths.read);
    need(op?.instance&&op.type==="u64"&&!op.params.length,"expected unsigned scalar accessor");
    const tests=matchRows(expr,8),fallback=tests?.pop();
    need(tests?.length&&fallback?.pattern.join("")==="_","missing numeric default");
    const panic=fallback.expr,message=stringToken(panic[3]);
    need(panic.length===5&&panic.slice(0,3).join("")==="panic!("&&panic[4]===")"&&
      message&&/^[^{}]*\{self:\?\}[^{}]*$/.test(message),"unsupported numeric default");
    p.compat.add("matchInt");
    p.compat.add("panic");
    lines.push(head+"matchInt("+expr.slice(1,8).join("")+",");
    let last=-1;
    for(const test of tests){
      const [lo,dots,eq,hi]=test.pattern;
      need(test.pattern.length===1||test.pattern.length===4&&dots===".."&&eq==="=","unsupported numeric pattern");
      const min=width(lo),max=hi?width(hi):min;
      need(min>last&&min<=max,"unordered or overlapping intervals");
      last=max;
      lines.push("                ["+lo+", "+(hi?hi+", ":"")+scalar(test.expr)+"],");
    }
    lines.push("            ) ?? panic("+JSON.stringify(message)+", self);");
  }
  need(!rest.size,"non-exhaustive tag match");
  return [...lines,"        }","    },"].join("\n");
}

export function scalarProduct(tokens:Row,index:()=>RecordIndex){
  if(!["enum","macro_rules","struct","impl","panic","match","self"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["enum","struct","macro_rules","impl"]);
  if(!plan||plan.items.map(e=>e.kind).join()!=="enum,impl,struct,macro_rules,impl,impl")return;
  const {items,groups,notes}=plan,ctx=index(),s=ctx.scope;
  const clean=tokens.filter(t=>!t.startsWith("//"));
  need(clean.length===s.source().tokens.length&&clean.every((t,i)=>s.source().tokens[i]===t),"stale factory source");
  const label=(i:number)=>typeName(items[i].d.row[items[i].d.start+1]);
  const b=binding(s,label(2),"struct"),kind=binding(s,label(0),"enum"),used=new Set<string>();
  need(b.owner===s&&kind.owner===s,"expected local product");
  for(const {d,kind} of items){
    if(kind==="enum"||kind==="struct")sequenceDerives(s,d.attrs,used);
    else need(!d.attrs.length&&!d.vis,"unexpected associated item attributes");
  }
  const g=new ReceiverGraph(ctx,b),p=g.base,key=id(b),m=g.factories.models.get(key)!;
  const read=(i:number,name:string)=>{
    const {row}=items[i].d;
    requireShape(row.slice(0,3),"impl @name {",{name});
    return [...members(row,2)];
  };
  const conversions=read(1,kind.name),create=read(4,b.name),ops=read(5,b.name);
  need(conversions.length&&ops.length===1&&g.sections.size===2&&p.items.size===2,"incomplete factory module");
  for(const d of conversions){
    const f=method(d);
    need(f&&g.conversions.has(id(kind)+"::"+f.name),"untranslated enum conversion");
  }
  const calls=new Set(m.constructors.keys());
  let uses=0;
  for(const d of create){
    const f=method(d);
    if(f)need(!f.receiver&&calls.delete(f.name),"unsupported factory method");
    else{
      need(d.row[0]===items[3].d.row[2]&&d.row[1]==="!"&&calls.delete(d.row[3]),"unused factory rule");
      uses++;
    }
  }
  const receiver=method(ops[0]);
  need(uses&&!calls.size&&receiver?.body,"expected scalar selector");
  const tail=selector(g,key,receiver);
  const order=groups.flat().map(use=>{
    const dep=s.find(use.path);
    need(dep&&dep.name===use.local&&!use.glob&&
      (used.delete(use.local)||p.imports.get(use.local)?.binding.owner===dep.owner),"unexpected product import");
    return use.local;
  });
  need(!used.size&&[...p.imports.keys()].every(name=>order.includes(name)),"incomplete product imports");
  for(const part of g.sections.values())if(part!==p){
    need(!part.imports.size,"cyclic factory provider");
    const {source,ts}=part.output();
    checkSimilarity(part.spec,source,ts);
    ctx.provide(part.scope,part.key,ts,part.spec);
  }
  const product=p.items.get(b.name)!.ts;
  need(product.endsWith("};"),"unexpected factory form");
  return [...p.header(order),"",...notes(items[2].at),p.items.get(kind.name)!.ts,"",
    ...notes(items[4].at),product.slice(0,-2).trimEnd(),
    ...notes(Infinity).map(t=>"    "+t),tail,"};",""].join("\n");
}
