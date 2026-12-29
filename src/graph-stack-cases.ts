import {typeName} from "./record-fields";
import {bind,inside,read,type Captures} from "./choice-head";
import {matchArms,parts} from "./fragment";
import type {Row} from "./item-syntax";
import {need} from "./traversal-model";

function integer(t:Row){
  need(t.length===1&&/^(?:0|[1-9][0-9]*)$/.test(t[0])&&Number.isSafeInteger(Number(t[0])),"expected usize literal");
  return Number(t[0]);
}

function literalPair(t:Row){
  const p=read(t,"(@@x,@@y)");
  return `[${integer(p.x)},${integer(p.y)}]`;
}

// Identity, equality and literal matches are total, capture-free functions.
// Retain ordered arms (including duplicate keys) and a final wildcard.
// Only these pure forms can share one native closure implementation.
function mapFn(t:Row){
  const f=read(t,"|@v|@@@value"),v=f.v[0];
  if(f.value.length===1&&f.value[0]===v)return "mapping([])";
  const cond=bind(f.value,`if ${v}==@@n{@@yes}else{@@no}`);
  if(cond)return `mapping([[${integer(cond.n)},${integer(cond.yes)}]],${integer(cond.no)})`;
  const row=read(f.value,`match ${v}@@body`);
  const arms=matchArms(inside(row.body)),last=arms.pop();
  need(last?.pattern.join("")==="_","match fallback");
  const table=arms.map(({pattern,value})=>`[${integer(pattern)},${integer(value)}]`);
  return `mapping([${table.join(",")}],${integer(last.value)})`;
}

function annotation(t:Row,a:Captures){
  const tuple=bind(t,"let mut annotations=@name(IndexVec::new(),@@@closure)");
  if(tuple?.name[0]===a.Bounds[0]){
    read(tuple.closure,"|@v|@MinMax{min:@v,max:@v}",a);
    return {minMax:true,value:`new ${a.Bounds}(IndexVec.new(Usize), w=>new ${a.MinMax}(w,w))`};
  }
  if(tuple){
    need(tuple.name[0]===a.Maxes[0],"annotation constructor");
    return {minMax:false,value:`new ${a.Maxes}(IndexVec.new(Usize), ${mapFn(tuple.closure)})`};
  }
  const mapping=read(t,"let mut annotations=@Maxes::new(@@@closure)",a);
  return {minMax:false,value:`${a.Maxes}.new(${mapFn(mapping.closure)})`};
}

function assertion(t:Row,hasResult:boolean,minMax:boolean|undefined,limit?:string){
  const {actual,expected}=read(t,"assert_eq!(@@@actual,@@@expected)");
  const value=(arg:Row)=>{
    if(limit&&[limit,limit+"-1"].includes(arg.join("")))return arg.join("");
    return String(integer(arg));
  };
  const number=bind(actual,"sccs.scc(@@@n)");
  if(hasResult&&(number||actual.join("")==="sccs.num_sccs()")){
    const left=number?`sccs.scc(${value(number.n)})`:"sccs.num_sccs()";
    return `assert_eq(${left}, ${value(expected)});`;
  }
  const edges=bind(actual,"sccs.successors(@@n)");
  if(hasResult&&edges){
    const a=bind(expected,"&@@array")??read(expected,"&@@array as &[usize]");
    const array=parts(inside(a.array,"[")).map(integer);
    return `assert_eq(sccs.successors(${integer(edges.n)}), [${array.join(",")}]);`;
  }
  const raw=bind(actual,"annotations.0[@@@index].0");
  const data=raw??bind(actual,"annotations.0[@@@index]");
  const call=data??read(actual,"annotations.annotation(@@@index)"+(minMax?".@field":""));
  const index=bind(call.index,"sccs.scc(@@n)");
  need(minMax!==undefined&&(!index||hasResult)&&(!minMax||!data&&["min","max"].includes(call.field[0])),"annotation assertion");
  const key=index?`sccs.scc(${integer(index.n)})`:integer(call.index);
  const result=`annotations.annotation(${key})`;
  if(minMax||raw)return `assert_eq(${result}.${raw?"value":call.field}, ${integer(expected)});`;
  return `assert(${result}.eq(${integer(expected)}));`;
}

export function componentCase(body:Row,a:Captures){
  const lines:string[]=[];
  let limit:string|undefined;
  if(body[0]==="const"){
    const seq=read(body,`const @length:usize=1<<@@bits;let mut nodes=vec![];
      for i in 1..@length{nodes.push((i-1,i));}
      let graph=TestGraph::new(0,nodes.as_slice());@@@rest`);
    limit=seq.length[0];
    need(/^[A-Z][A-Z0-9_]*$/.test(limit)&&integer(seq.bits)<31,"linear graph length");
    lines.push(`const ${limit}:usize=1<<${seq.bits};`,"let nodes:[usize,usize][]=[];",
      `for(let i=1;i<${limit};i++){nodes.push([i-1,i]);}`,"let graph=TestGraph.new(0,nodes);");
    body=seq.rest;
  }else{
    const init=read(body,"let graph=TestGraph::new@@inputs;@@@rest");
    const args=parts(inside(init.inputs,"("));
    need(args.length===2&&args[1][0]==="&","graph constructor");
    const pairs=parts(inside(args[1].slice(1),"[")).map(literalPair);
    lines.push(`let graph=TestGraph.new(${integer(args[0])}, [${pairs.join(", ")}]);`);
    body=init.rest;
  }
  need(body.at(-1)===";","component statements");
  const rows=parts(body,";");
  let result=true,minMax:boolean|undefined;
  if(rows[0]?.[1]==="mut"){
    const ann=annotation(rows.shift()!,a);
    minMax=ann.minMax;
    lines.push(`let annotations = ${ann.value};`);
    const next=rows.shift()!;
    result=next[0]==="let";
    const prefix=result?"let sccs = ":"";
    read(next,prefix+"Sccs::new_with_annotation(&graph,&mut annotations)");
    const values=minMax?"null,annotations":"annotations,null";
    lines.push(`${prefix}Sccs.new_with_annotation(graph,new Adapter(${values}),Usize);`);
  }else{
    read(rows.shift()!,"let sccs:@Alias=Sccs::new(&graph)",a);
    lines.push(`let sccs: ${a.Alias} = Sccs.new(graph,Usize);`);
  }
  for(const row of rows)lines.push(assertion(row,result,minMax,limit));
  return lines;
}

// Mutable subslices are ordinary borrowed storage with a checked offset.
// All bounds here are constant, including writes in nested functions.
export function benchCase(body:Row,a:Captures){
  const lines:string[]=[],writes=new Map<string,{width:number;delta:number}>();
  while(body[0]==="fn"){
    const f=read(body,"fn @f(slice:&mut [(usize,usize)],base:usize)@@body @@@rest");
    const name=typeName(f.f[0]),assign=inside(f.body);
    need(!writes.has(name)&&!["graph","test_graph","sccs","assert_eq","b","TestGraph","Sccs","Usize"].includes(name)&&assign.at(-1)===";","graph writer");
    lines.push(`function ${name}(slice:[usize,usize][],offset:usize,base:usize){`);
    let width=0,delta=0;
    for(const part of parts(assign,";")){
      const write=read(part,"slice[@@i]=(base+@@x,base+@@y)");
      const i=integer(write.i),x=integer(write.x),y=integer(write.y);
      width=Math.max(width,i+1);
      delta=Math.max(delta,x,y);
      lines.push(`    slice.splice(offset+${i},1,[base+${x},base+${y}]);`);
    }
    writes.set(name,{width,delta});
    lines.push("}");
    body=f.rest;
  }
  const init=read(body,"let mut graph=[@@pair;@@@terms];@@@rest");
  const terms=parts(init.terms,"+").map(integer),n=terms.reduce((x,y)=>x+y,0);
  need(n>0&&n<=0xffffffff&&init.rest.at(-1)===";","pair array length");
  lines.push(`let graph:[usize,usize][]=Array.from({length:${terms.join("+")}},():[number,number]=>${literalPair(init.pair)});`);
  const rows=parts(init.rest,";");
  const check=read(rows.pop()!,"b.iter(||{let sccs:@Alias=Sccs::new(&graph);assert_eq!(sccs.num_sccs(),@@expected);})",a);
  const build=read(rows.pop()!,"let graph=TestGraph::new(@@start,&graph[..])");
  for(const row of rows){
    if(row[0]==="graph"){
      const pair=read(row,"graph[@@n]=@@pair");
      need(integer(pair.n)<n,"pair bound");
      lines.push(`graph.splice(${pair.n},1,${literalPair(pair.pair)});`);
    }else{
      const call=read(row,"@name(&mut graph[@@lo..@@hi],@@base)");
      const {name:[id]}=call,f=writes.get(id),lo=integer(call.lo),hi=integer(call.hi),base=integer(call.base);
      need(f&&lo+f.width<=hi&&hi<=n&&Number.isSafeInteger(base+f.delta),"mutable graph slice");
      lines.push(`${id}(graph,${lo},${base});`);
    }
  }
  lines.push(`let test_graph=TestGraph.new(${integer(build.start)},graph);`,"b.iter(()=>{",
    `    let sccs:${a.Alias}=Sccs.new(test_graph,Usize);`,`    assert_eq(sccs.num_sccs(),${integer(check.expected)});`,"});");
  return lines;
}
