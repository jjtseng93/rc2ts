// A shared Rust reference has the same graph representation as its target.
// The impl dictionary records the borrowing region and the associated node
// type. Each call forwards the original iterator, including its current state.
import {implementationItems} from "./associated-impl-syntax";
import {binding} from "./flow-bindings";
import {graphEdges} from "./graph-forwarding";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {decl} from "./receiver-types";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

// Keep the same public operation names as the other graph views.
const names=new Map([["DirectedGraph","implGraph"],["StartNode","implStart"],
  ["Successors","implSucc"],["Predecessors","implPred"]]);

function reference(row:Row){
  const head="impl<'@lt,@g:@bound>@bound for &'@lt @g{";
  const count=shape(row,head+"type Node=@g::Node;fn @op(&self)->usize{(**self).@op()}}");
  const first=shape(row,head+"fn @op(&self)->Self::Node{(**self).@op()}}");
  const edge=shape(row,head+"fn @op(&self,@arg:Self::Node)->impl Iterator<Item=Self::Node>{(**self).@op(@arg)}}");
  const a=count??first??edge;
  if(!a)return;
  return {a,count:!!count,edge:!!edge};
}

function operation(owner:RecordScope,s:RecordScope,entry:NonNullable<ReturnType<typeof reference>>){
  const {a,count,edge}=entry,b=binding(s,a.bound,"trait");
  need(b.owner===owner&&sameBinding(owner.find([b.name]),b),"unverified graph bound "+b.name);
  const trait=typeName(b.name),op=typeName(a.op),name=names.get(trait)??"impl"+trait;
  const g=typeName(a.g),lt="$"+typeName(a.lt),arg=edge?typeName(a.arg):"";
  need(!["Self","Node","usize","Iterator","g",trait].includes(g)&&
    !["self","g"].includes(arg)&&!["Graph","Ref","implIterator","usize","Nodes"].includes(trait),
    "ambiguous graph reference");
  let argument="";
  if(count)need(trait==="DirectedGraph"&&op==="num_nodes","unverified associated graph type");
  else{
    const signature=edge?"fn @op(&self,@node:Self::Node)->impl Iterator<Item=Self::Node>;":"fn @op(&self)->Self::Node;";
    const member=shape(decl(b).row,"pub trait @bound:DirectedGraph{"+signature+"}",{bound:trait,op});
    need(member,"unverified graph operation "+op);
    if(edge)argument=typeName(member.node);
  }
  const face=count?"":`export interface ${trait} extends DirectedGraph {
    ${op}(${edge?argument+':this["Node"]':""}): ${edge?'Nodes<this["Node"]>':'this["Node"]'};
}
`;
  const result=count?"usize":edge?'Nodes<T["Node"]>':'T["Node"]';
  const dictionary=face+`export type ${trait}Impl<T extends ${trait}, R> = {
    ${op}(self: Ref<T, R>${edge?', '+argument+':T["Node"]':""}): ${result};
};`;
  const output=count?"g.usize":edge?'g.implIterator<{ Item: Self["Node"] }>':'Self["Node"]';
  const alias=count?'type Node = '+g+'["Node"]':"type Self = "+g;
  const code=`    ${name}<${lt}, ${g} extends g.${trait}>(): g.${trait}Impl<${g}, ${lt}> {
        ${alias}
        return { ${op}: (self${edge?', '+arg+': Self["Node"]':""}): ${output} => self.${op}(${arg}) }
    }`;
  return {name,dictionary,code};
}

export function graphReferences(tokens:Row,get:()=>RecordIndex){
  if(!tokens.includes("impl")||!tokens.includes("DirectedGraph")||!tokens.includes("super"))return;
  const plan=implementationItems(tokens,["impl"]);
  if(!plan)return;
  const imports=plan.groups.flat(),[glob]=imports;
  if(imports.length!==1||!glob.glob||glob.path.join("::")!=="super")return;
  const refs=plan.items.map(e=>reference(e.d.row));
  if(!refs.some(r=>r?.count)||refs.some(r=>!r))return;
  const ctx=get(),s=ctx.scope,owner=s.parent?.();
  need(owner&&owner.local&&owner.prelude("Iterator")&&s.prelude("Iterator")&&
    owner.primitive("usize")&&s.primitive("usize"),"unverified graph inputs");
  graphEdges(owner);
  const ops=refs.map(r=>operation(owner,s,r!));
  need(new Set(ops.map(o=>o.name)).size===ops.length,"duplicate graph forwarding");
  const api=ctx.inputs(s,`export type usize = import("@rc2ts/collections").usize;
type Nodes<T extends usize> = import("@rc2ts/collections").Nodes<T>;
export type implIterator<I extends { Item: usize }> = Nodes<I["Item"]>;
declare const borrow: unique symbol;
type Ref<T, R> = Readonly<T> & { readonly [borrow]?: (region: R) => R };
export interface DirectedGraph {
    readonly Node: usize;
    num_nodes(): usize;
}
${ops.map(o=>o.dictionary).join("\n")}
`);
  const out=['import type * as g from '+JSON.stringify(api),'','export const ref = {'];
  for(const [i,item] of plan.items.entries()){
    out.push(...plan.notes(item.at+item.d.row.length).map(t=>"    "+t),ops[i].code+",");
  }
  return out.concat("}",...plan.notes(Infinity),"").join("\n");
}
