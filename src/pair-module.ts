import {implementationItems} from "./associated-impl-syntax";
import type {Row} from "./item-syntax";
import {pairBlock} from "./pair-block";
import {PairValues} from "./pair-values";
import {members} from "./receiver-types";
import {indent} from "./record-code";
import {memberName,typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

// The caller supplies the Default implementation for the concrete element.
// Copy arithmetic and Ord stay on the receiver, including checked overflow.
export function pairModule(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!tokens.includes("partition_point")||!tokens.includes("Vec")||
    !tokens.includes("Sub")||!tokens.includes("Add"))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  if(!plan||plan.groups.length||plan.items.length!==2)return;
  const {notes,items:[def,impl]}=plan;
  const h=shape(def.d.row,"#[derive(Debug,Clone)] pub struct @set<@t>(pub Vec<(@t,@t)>);");
  if(!h)return;
  const row=impl.d.row,open=row.indexOf("{");
  need(shape(row.slice(0,open),`impl<@t> @set<@t> where
    @t: Copy + Ord + Default, @t: core::ops::Add<Output=@t>, @t: core::ops::Sub<Output=@t>,`,h),"pair bounds");
  const scope=get().scope;
  need(["Copy","Ord","Default","Some","Vec","drop"].every(k=>scope.prelude(k))&&
    ["Add","Sub"].every(k=>["core::ops::"+k,"core::ops::arith::"+k].includes(scope.find(["core","ops",k])?.external??"")),"pair imports");
  const set=typeName(h.set),t=typeName(h.t),bound=`${t} extends Metric<${t}>`,witness=`${t}: { default(): ${t} }`;
  need(!["Vec","Ord","Metric",set].includes(t)&&!["Vec","Ord","Metric"].includes(set),"shadowed pair type");
  const lines=['import { Metric, Ord, Pairs as Vec } from "@rc2ts/collections";',"",...notes(impl.at+open+1),
    `export class ${set}<${bound}> {`,
    `    constructor(readonly ${witness}, public _0 = Vec.new<[${t}, ${t}]>()) {}`];
  let at=impl.at+open+1;
  const seen=new Set(["constructor","_0",t]);
  for(const d of members(row,open)){
    const f=d.row,n=memberName(f[2]),brace=f.indexOf("{"),head=f.slice(0,brace);
    const writer=shape(head,`pub fn @name(&mut self,@a:${t},@b:${t})`);
    const reader=shape(head,"pub fn @name(&self,@other:&Self)->Self");
    need(!seen.has(n),"duplicate method");seen.add(n);
    lines.push("",...notes(at+brace+1).map(indent));
    if(shape(f,"pub fn @name()->Self {Self(Vec::new())}")){
      lines.push(`    static ${n}<${bound}>(${witness}) {`,`        return new ${set}(${t});`);
    }else{
      need(writer||reader,"unsupported pair method");
      const v=new PairValues(t,set,!!writer);
      const args=writer?[writer.a,writer.b].map(name=>v.bind(name,"element")+": "+t).join(", "):
        v.bind(reader!.other,"set")+": "+set+"<"+t+">";
      lines.push(`    public ${n}(${args}) {`,indent(indent(pairBlock(v,f.slice(brace+1,-1),at+brace+1,notes,!!reader))));
    }
    lines.push("    }");
    at+=f.length;
  }
  return [...lines,"}",...notes(Infinity),""].join("\n");
}
