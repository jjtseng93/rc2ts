import {IndexedRows,Iterator,ThinVec,U32,type debug_fmt} from "../src/collections";
import {mir_fn_to_generic_graph} from "../output/rustc_middle/src/mir/generic_graph";
import type {Body} from "../output/rustc_middle/src/mir/@generic_graph";

class Statement {
  constructor(readonly text:string){}
  debug(out:debug_fmt.Formatter){return out.write_str(this.text);}
}
class Kind {
  constructor(private text:string,private labels:string[]){}
  fmt_head(out:debug_fmt.Formatter){return out.write_str(this.text);}
  fmt_successor_labels(){return this.labels;}
}
class Terminator {
  constructor(readonly kind:Kind,private targets:number[]){}
  successors(){return new Iterator(this.targets);}
}
const statements=ThinVec.new<Statement>();
statements.push(new Statement("動作 🦀"));
const body:Body<void>={
  source:{def_id(){return {krate:2,index:11};}},
  basic_blocks:new IndexedRows([
    {is_cleanup:false,statements,terminator:new Terminator(new Kind("branch",["ok","unwind"]),[0,1])},
    {is_cleanup:true,statements:ThinVec.new<Statement>(),terminator:new Terminator(new Kind("ret",[]),[])},
  ],U32),
};
const graph=mir_fn_to_generic_graph({sess:{opts:{unstable_opts:{graphviz_dark_mode:true}}}},body);
console.log(graph.name,graph.nodes.length,graph.edges.length);
for(const node of graph.nodes)console.log(node.label,node.title,node.style.title_bg,node.stmts.join("; "));
for(const edge of graph.edges)console.log(edge.from,edge.to,edge.label);
