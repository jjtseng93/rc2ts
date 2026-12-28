// Blanket graph view operations are selected by the trait header. A second
// view can delegate to the first while changing the label constructors.
import {print,read,type Captures} from "./choice-head";
import type {Row} from "./item-syntax";

export function graphView(row:Row,names:Captures,walk:boolean,wrapper:boolean){
  const trait=walk?"GraphWalk":"Labeller",record=wrapper?"@wrapper":"@graph";
  const head=`impl<'@a> ${trait}<'@a> for ${record} {
    type Node=Node;
    type Edge=&'@a Edge;`;
  if(walk){
    const a=read(row,head+`
      fn nodes(&'@a self)->Nodes<'@a,Node>{${wrapper?"self.graph.nodes()":"(0..self.node_labels.len()).collect()"}}
      fn edges(&'@a self)->Edges<'@a,&'@a Edge>{${wrapper?"self.graph.edges()":"self.edges.iter().collect()"}}
      fn source(&'@a self,@src:&&'@a Edge)->Node{@src.from}
      fn target(&'@a self,@dst:&&'@a Edge)->Node{@dst.to}
    }`,names);
    const v=wrapper?"Esc":"";
    return print(a,`export class ${v}Walk<@a> extends ${v}Labels<@a> implements GraphWalk<@a,Node,Edge> {
    nodes(): Nodes<@a,Node> { return ${wrapper?"this.graph.nodes()":"Array.from(this.self.node_labels.keys())"} }
    edges(): Edges<@a,Edge> { return ${wrapper?"this.graph.edges()":"this.self.edges.slice()"} }
    source(@src: Edge): Node { return @src.from }
    target(@dst: Edge): Node { return @dst.to }
}`);
  }
  if(wrapper){
    function adapted(type:"node"|"edge"){
      return `fn ${type}_label(&'@a self,@${type}:${type==="node"?"&Node":"&&'@a Edge"})->LabelText<'@a>{
        match self.graph.${type}_label(@${type}) {
          LabelStr(@s)|EscStr(@s)|HtmlStr(@s)=>EscStr(@s),
        }
      }`;
    }
    const a=read(row,head+`
      fn graph_id(&'@a self)->Id<'@a>{self.graph.graph_id()}
      fn node_id(&'@a self,@idx:&Node)->Id<'@a>{self.graph.node_id(@idx)}
      ${adapted("node")}
      ${adapted("edge")}
    }`,names);
    return print(a,`class EscLabels<@a> extends Labeller<@a,Node,Edge> {
    protected graph: Walk<@a>
    constructor(self: @wrapper) { super(); this.graph = new Walk(self.graph) }
    graph_id(): Id<@a> { return this.graph.graph_id() }
    node_id(@idx: Node): Id<@a> { return this.graph.node_id(@idx) }
    node_label(@node: Node): LabelText<@a> { return EscStr(this.graph.node_label(@node).s) }
    edge_label(@edge: Edge): LabelText<@a> { return EscStr(this.graph.edge_label(@edge).s) }
}`);
  }
  const a=read(row,head+`
    fn graph_id(&'@a self)->Id<'@a>{Id::new(self.name).unwrap()}
    fn node_id(&'@a self,@idx:&Node)->Id<'@a>{@id(@idx)}
    fn node_label(&'@a self,@node:&Node)->LabelText<'@a>{
      match self.node_labels[*@node]{
        Some(@str)=>LabelStr(@str.into()),
        None=>LabelStr(@id(@node).name),
      }
    }
    fn edge_label(&'@a self,@e:&&'@a Edge)->LabelText<'@a>{LabelStr(@e.label.into())}
    fn node_style(&'@a self,@n:&Node)->Style{self.node_styles[*@n]}
    fn edge_style(&'@a self,@arg:&&'@a Edge)->Style{@arg.style}
  }`,names);
  return print(a,`class Labels<@a> extends Labeller<@a,Node,Edge> {
    constructor(readonly self: @graph) { super() }
    graph_id(): Id<@a> { return Id.new(this.self.name).unwrap() }
    node_id(@idx: Node): Id<@a> { return @id(@idx) }
    node_label(@node: Node): LabelText<@a> {
        let @str = this.self.node_labels.at(@node)
        if (@str === undefined) throw Error()
        return @str !== None ? LabelStr(@str) : LabelStr(@id(@node).name)
    }
    edge_label(@e: Edge): LabelText<@a> { return LabelStr(@e.label) }
    node_style(@n: Node): Style {
        let $s = this.self.node_styles.at(@n)
        if (!($s instanceof Style)) throw Error()
        return $s
    }
    edge_style(@arg: Edge): Style { return @arg.style }
}`);
}

export function labelLists(row:Row,names:Captures){
  const a=read(row,`impl @labels<&'static str>{
    fn @convert(self)->Vec<Option<&'static str>>{
      match self{
        @empty(@len)=>vec![None;@len],
        @all(@values)=>@values.into_iter().map(Some).collect(),
        @some(@others)=>@others,
      }
    }
    fn len(&self)->usize{
      match *self{
        @empty(@l)=>@l,
        @all(ref @v)=>@v.len(),
        @some(ref @o)=>@o.len(),
      }
    }
  }`,names);
  return {convert:a.convert,code:print(a,`class ListMethods {
    @convert(self: @trivial): Array<Option<str>> {
        switch (self.tag) {
            case "@empty": return Array(self.len).fill(None)
            case "@all": return self.value.map(x => Some(x))
            case "@some": return self.value
        }
    }
    len(self: @trivial): usize {
        switch (self.tag) {
            case "@empty": return self.len
            case "@all": return self.value.length
            case "@some": return self.value.length
        }
    }
}
const impl = new ListMethods()`)};
}

export function graphConstructors(row:Row,wrapper:boolean,names:Captures){
  if(wrapper){
    const a=read(row,`impl @wrapper {
      fn new(name:&'static str,node_labels:@trivial,edges:Vec<Edge>)->@wrapper {
        @wrapper{graph:@graph::new(name,node_labels,edges,None)}
      }
    }`,names);
    return print(a,`class @wrapper extends Wrapper {
    constructor(g: @graph) { super(g) }
    static new(name: str, node_labels: @trivial, edges: Edge[]): @wrapper {
        return new @wrapper(@graph.new(name, node_labels, edges, None))
    }
}`);
  }
  const a=read(row,`impl @graph {
    fn new(name:&'static str,node_labels:@trivial,edges:Vec<Edge>,node_styles:Option<Vec<Style>>,)->@graph{
      let @count=node_labels.len();
      @graph{
        name,
        node_labels:node_labels.@convert(),
        edges,
        node_styles:match node_styles{
          Some(@nodes)=>@nodes,
          None=>vec![Style::None;@count],
        },
      }
    }
  }`,names);
  return print(a,`class @graph extends Record {
    constructor(n: str, l: Option<str>[], e: Edge[], s: Style[]) { super(n, l, s, e) }
    static new(name: str, node_labels: @trivial, edges: Edge[], node_styles: Option<Style[]>): @graph {
        let @count = impl.len(node_labels)
        return new @graph(name, impl.@convert(node_labels), edges, node_styles ?? Array.from({length: @count}, () => Style.None))
    }
}`);
}
