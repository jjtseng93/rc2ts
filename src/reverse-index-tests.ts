// Unit clients constructing a graph of one kind. Test names, numbers,
// query kinds, order, equality assertions and panic expectations are input.
import {bind,inside,print,read,type Captures} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {reverseIndex} from "./reverse-index";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

const reserved=["DepNode","DepKind","SerializedDepGraph","SerializedDepNodeIndex","LazyKindIndex","Array","Some",
  "None","assert_eq","should_panic","impl","Fingerprint","fingerprint_hash","node_to_index_opt"];
type Ty="node"|"graph"|"hash"|"slot";
type Expr={code:string;ty:Ty};

function integer(t:string,bits:number){
  need(/^[0-9][0-9_]*$/.test(t),"expected unsigned integer");
  const value=BigInt(t.replaceAll("_",""));
  need(value<1n<<BigInt(bits),"integer overflow");
  return value.toString()+(bits===64?"n":"");
}
function testBody(body:Row,a:Captures,kinds:Set<string>,names:string[]){
  const locals=new Map<string,Ty>(),out:string[]=[];
  function expr(row:Row):Expr{
    const typed=(t:Row,ty:Ty)=>{
      const e=expr(t);need(ty===e.ty,"expected "+ty);return e.code;
    };
    if(row.length===1){
      if(row[0]==="None")return {ty:"slot",code:"None"};
      const ty=locals.get(row[0]);need(ty,"missing local");return {ty,code:row[0]};
    }
    const n=bind(row,"@make(DepKind::@variant,@@lo,@@hi)",a);
    if(n){
      kinds.add(n.variant[0]);
      return {ty:"node",code:print(n,"@make(DepKind.@variant,")+integer(n.lo[0],64)+","+integer(n.hi[0],64)+")"};
    }
    const g=bind(row,"@graph(vec!@@list)",a);
    if(g){
      const nodes=parts(inside(g.list,"["),true).map(t=>typed(t,"node"));
      need(nodes.length>0,"empty graph");
      return {ty:"graph",code:print(g,"@graph([")+nodes.join(",")+"])"};
    }
    const h=bind(row,"fingerprint_hash(@x.key_fingerprint)");
    if(h)return {ty:"hash",code:"fingerprint_hash("+typed(h.x,"node")+".key_fingerprint)"};
    const value=bind(row,"Some(SerializedDepNodeIndex::from_u32(@@index))");
    if(value){
      const n=integer(value.index[0],32);
      need(Number(n)<=0x7fff_ffff,"serialized node index");
      return {ty:"slot",code:"Some(SerializedDepNodeIndex.from_u32("+n+"))"};
    }
    const i=row.lastIndexOf(".");
    if(i>0){
      const call=read(row.slice(i),".node_to_index_opt@@args");
      const x=inside(call.args,"(");
      need(x[0]==="&","borrowed key");
      return {ty:"slot",code:"node_to_index_opt("+typed(row.slice(0,i),"graph")+","+typed(x.slice(1),"node")+")"};
    }
    throw SyntaxError("unknown reverse index expression");
  }
  const c=new MethodSyntax(body);
  while(c.peek()){
    const line:Row=[];
    while(!c.accept(";"))line.push(c.take());
    if(line[0]==="let"){
      const b=read(line,"let @name=@@@value");
      const name=typeName(b.name[0]),e=expr(b.value);
      need(!names.includes(name)&&!locals.has(name),"duplicate graph binding");
      locals.set(name,e.ty);
      out.push("let "+name+"="+e.code);
    }else if(line[0]==="assert_eq"){
      const args=parts(inside(read(line,"assert_eq!@@args").args,"("),true);
      need(args.length===2,"binary assertion");
      const [l,r]=args.map(expr);
      need(l.ty===r.ty&&["hash","slot"].includes(l.ty),"expected scalar assertion");
      out.push("assert_eq("+l.code+","+r.code+")");
    }else out.push(expr(line).code);
  }
  return out.join("\n");
}

export function reverseIndexTests(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!["node_to_index_opt","fingerprint_hash","nodes_by_kind","LazyKindIndex"].every(k=>tokens.includes(k)))return;
  const {items,header,imports,footer}=sections(tokens);
  if(!bind(imports,"use super::*;")||items.length<3)return;
  const [node,graph,...tests]=items;
  const a=read(node.body,`fn @make(@kind:DepKind,@first:u64,@second:u64)->DepNode{
    DepNode{kind,key_fingerprint:Fingerprint::new(@first,@second).into()}
  }`,{kind:["kind"]});
  const b=read(graph.body,`fn @graph(@nodes:Vec<DepNode>)->SerializedDepGraph{
    let @kind=@nodes[0].kind;
    let @nodes=IndexVec::from_raw(@nodes);
    let mut @kinds=Vec::new();
    @kinds.resize_with(DepKind::NUM_VARIANTS,LazyKindIndex::default);
    @kinds[@kind.as_usize()].len=@nodes.len() as u32;
    SerializedDepGraph{
      live_node_count:@nodes.len(),
      reverse_index:LazyNodeIndex{nodes_by_kind:@nodes.indices().map(Some).collect(),kinds},
      nodes,..Default::default()
    }
  }`,{nodes:["nodes"],kinds:["kinds"]});
  const names=[...reserved,a.make[0],b.graph[0]];
  distinct([...names,a.kind[0],a.first[0],a.second[0]]);
  distinct([...names,b.nodes[0],b.kind[0],b.kinds[0]]);
  const ctx=resolver.recordIndex(),s=ctx.scope,p=s.parent?.();
  need(p&&p.child(s.id.split("::").at(-1)!)===s,"expected child test module");
  const path=ctx.relative(p);
  const out=[...header,`import {DepKind,DepNode,Fingerprint,impl,SerializedDepNodeIndex,Some,None,assert_eq,should_panic} from "${path}.api"
import {SerializedDepGraph,LazyKindIndex,fingerprint_hash,node_to_index_opt} from "${path}.index"`,"",
    ...node.docs,...node.comments,print(a,`function @make(@kind:DepKind,@first:bigint,@second:bigint):DepNode{
    return new DepNode(@kind,impl.FromFingerprint_forPackedFingerprint(Fingerprint.new(@first,@second)))
}`),...graph.docs,...graph.comments,print(b,`function @graph(@nodes:DepNode[]):SerializedDepGraph{
    let @kind=@nodes[0].kind
    let @kinds=Array.from({length:DepKind.NUM_VARIANTS},LazyKindIndex.default)
    @kinds[@kind].len=@nodes.length
    return {...new SerializedDepGraph(),
        live_node_count:@nodes.length,
        reverse_index:{nodes_by_kind:@nodes.map((_,i)=>Some(SerializedDepNodeIndex.from_u32(i))),@kinds},
        @nodes,
    }
}`)];
  const kinds=new Set<string>();
  for(const test of tests){
    const h=bind(test.body,"#[test]fn @test()@@body")??
      read(test.body,"#[test]#[should_panic(expected=@@error)]fn @test()@@body");
    const name=typeName(h.test[0]);
    names.push(name);distinct(names);
    let code=testBody(inside(h.body),{make:a.make,graph:b.graph},kinds,names);
    if(h.error){
      const message=stringToken(h.error[0]);
      need(message!==undefined,"expected panic text");
      code="should_panic(()=>{\n"+indent(code)+"\n},"+JSON.stringify(message)+")";
    }
    out.push(...test.docs,...test.comments,"export function "+name+"(){",indent(code),"}");
  }
  reverseIndex(ctx,p,kinds,!!resolver.cfg?.has("debug_assertions"));
  return [...out,...footer,""].join("\n");
}
